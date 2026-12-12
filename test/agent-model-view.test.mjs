import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAgent } from '../lib/mango/agent.mjs';
import { chatNeeds, chatState } from '../lib/mango/agent-model-view.mjs';

test('出发城市与目的地之间一个飞字也要查询航班，景点追问不重复携带票务与改行程工具', () => {
  const history = [{ role: 'user', content: '广州飞丽江，周末出发' },
    { role: 'assistant', content: '第1天\n· 白沙古镇｜出机场后先逛古镇，返程可以坐飞机。' }];
  const context = { draft: { dayCount: 2 } };
  assert.ok(chatNeeds('广州飞丽江，12月5号', {}, []).needsTransit);
  assert.ok(chatNeeds('那这班还有票吗？', context, history).needsTransit);
  const need = chatNeeds('这个地方需要预约吗？', context, history);
  assert.ok(need.needsExecution && need.factual && !need.needsTransit && !need.change);
  assert.ok(chatNeeds('能不能把它换到第二天？', context, history).change);
  for (const text of ['明天去武汉要准备什么？', '去黄山徒步带些什么？', '老人上雪山需要注意什么？', '暑假去北京准备什么？']) {
    assert.equal(chatNeeds(text, {}, []).simpleAdvice, false);
  }
});

test('模型收到的是选中的卡片和必要的上下文，原始资料和其他行程不会被丢弃', () => {
  const item = { id: 'a', day: 0, period: 1, type: 'place', name: '西湖', time: '午后散步',
    evidence: { facts: [{ kind: 'features', text: '可沿湖散步', sourceIds: ['s'] }], sources: [{ id: 's', excerpt: '可沿湖散步' }] } };
  const draft = { title: '杭州', items: [item, { ...item, day: 1, name: '苏堤', id: 'b' }] };
  const context = { draft, trip: { ...draft, title: '原版' }, connections: [{ fromId: 'a', toId: 'b' }],
    scheduleChecks: { incompleteItemIds: ['a'] }, recentEvidence: [], candidateCards: [], travelerProfile: { entries: [] } };
  const original = structuredClone(context);
  const scope = { itemIds: ['a'], days: [] };
  const read = chatState(context, scope, '这站停多久？');
  assert.equal(read.trip, null);
  assert.equal(read.draft.items[0].id, 'a');
  assert.equal(read.draft.items[1].id, undefined);
  assert.equal(read.draft.items[0].evidence, undefined);
  const compare = chatState(context, scope, '和原版相比，依据是什么？');
  assert.equal(compare.trip.title, '原版');
  assert.equal(compare.draft.items[0].evidence.facts[0].text, '可沿湖散步');
  assert.deepEqual(context, original);
});

test('一般准备问题不报猜测的天气与预约规则，明确咨询票务仍保留实时工具', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    calls.push(JSON.parse(init.body));
    const args = { reply: '杭州这会儿是冬天。\n\n这些景点都要在公众号上实名预约。\n\n建议带一双穿惯的鞋，沿着湖边走得久也舒服些。', claims: [], suggestions: [] };
    return Response.json({ choices: [{ message: { tool_calls: [{ id: 'r', type: 'function',
      function: { name: 'reply_to_user', arguments: JSON.stringify(args) } }] } }], usage: { total_tokens: 50 } });
  });
  let loads = 0;
  const send = input => runAgent({ input, messages: [], context: {} }, { provider: 'bailian', key: 'fake', fastModel: 'quick' }, undefined, {
    loadTripHistory: async () => ++loads === 1 ? { trips: [{ cityName: '杭州', title: '旧游记' }], tripCount: 34 } : null,
  });
  const result = await send('去杭州玩，需要提前准备什么？');
  assert.doesNotMatch(result.reply, /冬天|实名预约/);
  assert.match(result.reply, /穿惯的鞋/);
  assert.deepEqual(calls[0].tools.map(tool => tool.function.name), ['reply_to_user']);
  assert.equal(calls[0].model, 'quick');
  assert.equal(loads, 1);
  assert.match(JSON.stringify(calls[0].messages), /保存过 34 趟行程.*旧游记/);
  await send('雷峰塔需要预约吗？');
  assert.doesNotMatch(JSON.stringify(calls.at(-1).messages), /这是你们第一次一起排行程|旧游记/);
  const tools = calls.at(-1).tools.map(tool => tool.function.name);
  assert.ok(tools.includes('search_web') && tools.includes('read_source') && tools.includes('lookup_place_facts'));
});

test('单一景点的用时、步行只带原文一次，引用保留，不能把小时写成公里', async t => {
  const { readVisitQuestion, visitAnswer } = await import('../lib/mango/agent-visit.mjs');
  const place = { id: 'test', name: '松林景区', city: '测试城' };
  const result = { status: 'ok', method: 'local-static-profile-name', provider: 'local', sources: [], facts: [],
    results: [{ matchType: 'name', matchedName: '松林景区', place }] };
  for (const [field, kind, quote] of [['walkingIntensity', 'transport', '走完主要环线约4–6公里，有台阶。'],
    ['planningVisit', 'best_time', '景区内游玩约2–5小时（典型3.5小时）。']]) {
    const id = 'ksp-test-' + field;
    result.sources.push({ id, field, placeId: place.id, title: place.name, sourceType: 'other', knowledgeCategory: 'static_profile',
      url: 'https://example.org/park', excerpt: quote, isCurrent: true, queriedAt: new Date().toISOString(), classification: 'editorial' });
    result.facts.push({ field, kind, text: quote, quote, sourceIds: [id], subject: { type: 'venue' }, placeId: place.id, status: 'sourced' });
  }
  const input = '测试城松林景区半天够吗，要走多少路';
  const knowledgeService = { async lookupScenicProfiles() { return result; } };
  const kit = { knowledgeService, context: {}, history: [], data: { input },
    checkDeadline() {}, onProgress() {}, collect() {}, recordTool() {} };
  const read = query => readVisitQuestion({ ...kit, data: { input: query } }, chatNeeds(query, {}, []));
  const visit = await read(input);
  assert.equal(visit.facts.length, 2);
  const failure = message => new Error(message);
  assert.throws(() => visitAnswer(visit, { reply: '全程走3.5公里。' }, failure), /单位/);
  assert.throws(() => visitAnswer(visit, { reply: '全程走2至6公里。' }, failure), /单位/);
  const reply = '半天可以留给主环线，通常逛3.5小时，走下来大概4到6公里，碰上台阶就歇会儿。';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    calls.push(JSON.parse(init.body));
    return Response.json({ choices: [{ message: { tool_calls: [{ id: 'r', type: 'function',
      function: { name: 'reply_to_user', arguments: JSON.stringify({ reply }) } }] } }], usage: { total_tokens: 65 } });
  });
  const answer = await runAgent({ input, messages: [], context: {} }, { provider: 'bailian', key: 'fake', fastModel: 'quick' },
    undefined, { knowledgeService, loadTripHistory: () => assert.fail('单景点有出处问答不读历史行程') });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'quick');
  assert.deepEqual(calls[0].tools.map(tool => tool.function.name), ['reply_to_user']);
  assert.doesNotMatch(JSON.stringify(calls[0].messages), /travelerProfile|trip\.origin/);
  assert.deepEqual(answer.evidence.facts.map(f => f.status), ['sourced', 'sourced']);
  assert.deepEqual(answer.evidence.sources.map(s => s.id), result.sources.map(s => s.id));
  for (const text of ['松林景区需要预约吗，要走多少路', '松林景区和石林半天够吗', '北京松林景区要走多少路',
    '松林景区旁的公园要走多少路', '松林景区带爸妈去要走多少路', '松林景区半天够吗，帮我改行程']) {
    assert.equal(await read(text), null, text);
  }
  result.missingProfiles = [{ id: 'other' }];
  assert.equal(await read(input), null);
  result.missingProfiles = [];
  result.sources.pop();
  assert.equal(await read(input), null);
  assert.equal((await read('松林景区要走多少路')).facts.length, 1);
});
