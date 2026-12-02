// 新流水线（接待→补齐→备料→排程→定稿→讲述）的端到端检查：模型调用全部用假的返回，
// 按请求里带的工具和内容分辨是哪一道工序在调用。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAgent } from '../lib/mango/agent.mjs';
import { SCHEDULE_INSTRUCTIONS, finalSheet } from '../lib/mango/trip-pipeline.mjs';
import { replyConflicts } from '../lib/mango/reply-check.mjs';
import { compileItineraryCreation, creationRequirements } from '../lib/mango/itinerary-creation.mjs';

const json = value => new Response(JSON.stringify(value), { status: 200 });
const toolCall = (name, args, id = `call-${name}`) => json({ id: `r-${name}`, choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140, prompt_cache_hit_tokens: 64 } });
const textReply = content => json({ id: 'r-text', choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 80, completion_tokens: 60, total_tokens: 140 } });

function stageOf(body) {
  const tools = (body.tools || []).map(tool => tool.function.name);
  const last = String(body.messages?.at(-1)?.content || '');
  if (tools.includes('read_trip_request')) return 'intake';
  if (tools.includes('submit_itinerary')) return 'schedule';
  if (tools.length) return 'chat';
  if (last.includes('【需要修正的地方】')) return 'revise';
  if (last.includes('【核算结果】')) return 'infeasible';
  if (last.includes('【行程定稿】')) return 'narrate';
  return 'other';
}

function mockModel(t, handlers) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).includes('/chat/completions')) return new Response('unavailable', { status: 503 });
    const body = JSON.parse(init.body);
    const stage = stageOf(body);
    calls.push({ stage, body });
    const handler = handlers[stage];
    if (!handler) throw new Error(`unexpected model call: ${stage}`);
    return handler(body, calls.filter(call => call.stage === stage).length);
  };
  return calls;
}

function memoryProfile(entries) {
  let stored = { revision: 1, updatedAt: '2026-11-18T10:00:00Z', entries };
  return {
    async get() { return structuredClone(stored); },
    async update({ changes }) {
      const map = new Map(stored.entries.map(entry => [entry.key, entry]));
      for (const change of changes) map.set(change.key, { key: change.key, value: change.value, quote: change.quote, category: change.category });
      stored = { revision: stored.revision + 1, updatedAt: stored.updatedAt, entries: [...map.values()] };
      return structuredClone(stored);
    },
  };
}

const lijiangItems = [
  { name: '丽江古城', time: '10:30 从大水车进古城，沿新华街慢慢逛到四方街', type: 'place', dayNumber: 1, period: 0, cityName: '丽江', claims: [], timing: { startMinute: 630, durationMinutes: 150 } },
  { name: '古城里吃午饭', time: '在四方街附近吃一碗鸡豆凉粉配腊排骨', type: 'food', dayNumber: 1, period: 1, cityName: '丽江', claims: [] },
  { name: '白沙古镇', time: '上午坐车到白沙，看壁画和纳西老宅，慢慢走一圈', type: 'place', dayNumber: 2, period: 0, cityName: '丽江', claims: [] },
  { name: '白沙吃午饭', time: '在白沙古镇里吃纳西粑粑配酥油茶', type: 'food', dayNumber: 2, period: 1, cityName: '丽江', claims: [] },
];
const lijiangPlan = { title: '丽江两天慢游', city: '丽江', cityName: '丽江', dayCount: 2, items: lijiangItems, intercity: [], profileChanges: [] };
const goodNarration = '这两天就按慢节奏来，雪山这次先不硬塞，留给下次。\n\n第1天 · 12月5日\n上午\n· 丽江古城｜从大水车进去，沿新华街慢慢逛到四方街。\n\n第2天 · 12月6日\n上午\n· 白沙古镇｜看看壁画和纳西老宅，走一圈就好。\n\n※ 早晚大概 3℃，白天能到 17℃，带件厚外套。\n\n看着顺眼就点下方确认保存。';
const recentEvidence = [{ sources: [], facts: [{ kind: 'weather', text: '丽江最低 3℃，最高 17℃', quote: '最低 3℃，最高 17℃', sourceIds: [] }] }];
const lijiangProfile = () => memoryProfile([{ key: 'trip.origin', value: '广州', quote: '广州出发', category: 'transport' }]);
const lijiangRequest = { input: '12月5号出发，轻松一点，想打卡古城和雪山', messages: [{ role: 'user', text: '广州出发，丽江两天一夜' }], context: { proposalContractVersion: 1, recentEvidence } };
const config = { provider: 'deepseek', key: 'test-key' };

test('complete trip request skips the intake call, schedules from the code-fetched pack, and narrates from the checked cards', async t => {
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', lijiangPlan),
    narrate: () => textReply(goodNarration),
  });
  const res = await runAgent(structuredClone(lijiangRequest), config, undefined, { profileStore: lijiangProfile() });
  assert.deepEqual(calls.map(call => call.stage), ['schedule', 'narrate'], 'no intake call when code read all five items');
  const scheduleTools = calls[0].body.tools.map(tool => tool.function.name);
  assert.ok(scheduleTools.includes('submit_itinerary') && scheduleTools.includes('search_places'), 'schedule may top up with one lookup round');
  assert.ok(!scheduleTools.includes('propose_itinerary') && !scheduleTools.includes('reply_to_user'), 'schedule hands in cards only');
  assert.equal(calls[1].body.tools, undefined, 'narration carries no tools');
  const pack = JSON.parse(calls[0].body.messages.at(-1).content);
  assert.equal(pack.brief.startDate.slice(5), '12-05');
  assert.equal(pack.brief.dayCount, 2);
  assert.equal(pack.brief.origin, '广州');
  assert.ok(pack.pack, 'the code-built pack goes to the scheduler');
  assert.ok(res.proposal, 'a draft is delivered');
  assert.equal(res.proposal.dayCount, 2);
  assert.equal(res.metrics.route, 'plan');
  assert.equal(res.metrics.replyCheck?.source, 'model', 'recent 3℃/17℃ readings are not conflicts');
  assert.deepEqual(res.metrics.replyCheck?.initialConflicts, []);
  assert.ok(res.proposal.items.every(item => !String(item.time || '').includes('【待核实】')));
  assert.ok(res.proposal.items.some(item => item.time.includes('10:30')));
  assert.ok(res.suggestions.some(chip => chip.includes('玉龙雪山')), 'the omitted 雪山 gets a chip to add it back');
  assert.ok(res.usage.cache_hit_tokens > 0, 'cache hits are recorded');
});

test('a reply that contradicts the cards is revised once, then replaced by the code-written text; a failed narration still delivers the cards', async t => {
  const wrong = goodNarration.replace('第1天 · 12月5日\n上午\n· 丽江古城', '第1天 · 12月5日\n上午\n· 白沙古镇｜先去白沙。\n· 丽江古城');
  {
    const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', lijiangPlan), narrate: () => textReply(wrong), revise: () => textReply(goodNarration) });
    const res = await runAgent(structuredClone(lijiangRequest), config, undefined, { profileStore: lijiangProfile() });
    assert.equal(res.metrics.replyCheck.source, 'model_revised');
    assert.equal(calls.filter(call => call.stage === 'revise').length, 1);
  }
  {
    const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', lijiangPlan), narrate: () => textReply(wrong), revise: () => textReply(wrong) });
    const res = await runAgent(structuredClone(lijiangRequest), config, undefined, { profileStore: lijiangProfile() });
    assert.equal(calls.filter(call => call.stage === 'revise').length, 1, 'only one revision');
    assert.equal(res.metrics.replyCheck.source, 'code');
    assert.ok(res.metrics.replyCheck.initialConflicts.length >= 1);
    assert.equal(res.metrics.replyCheck.attempts.length, 1);
    assert.match(res.reply, /※ 你提到的玉龙雪山.*这次先没放进日程/);
    assert.ok(res.suggestions.length >= 2);
  }
  {
    mockModel(t, { schedule: () => toolCall('submit_itinerary', lijiangPlan), narrate: () => new Response('{"error":{"code":"busy"}}', { status: 500 }) });
    const res = await runAgent(structuredClone(lijiangRequest), config, undefined, { profileStore: lijiangProfile() });
    assert.ok(res.proposal, 'checked cards are still delivered when narration fails');
    assert.equal(res.metrics.replyCheck.source, 'code');
    assert.ok(res.reply.length > 20);
  }
});

test('an infeasible trip skips scheduling and explains the numbers with three adjustment chips', async t => {
  const profileStore = memoryProfile([
    { key: 'trip.origin', value: '广州', quote: '一天广州北京游', category: 'transport' },
    { key: 'trip.start_date', value: '2026-12-05', quote: '12月5日', category: 'schedule' },
    { key: 'trip.day_count', value: '1', quote: '一天广州北京游', category: 'schedule' },
    { key: 'trip.style', value: '城市打卡', quote: '北京游', category: 'interests' },
    { key: 'trip.intensity', value: '轻松', quote: '轻松一点', category: 'pace' },
  ]);
  const calls = mockModel(t, { infeasible: () => textReply('从广州飞北京单程就要约 3.5 小时，再算上进城和提前到机场，一天来回能逛的只剩 1.5 小时左右。多留两天、改紧凑，或者换个近点的地方？') });
  const res = await runAgent({ input: '一天广州北京游，轻松一点', messages: [{ role: 'user', text: '12月5日，北京游' }], context: { proposalContractVersion: 1 } }, config, undefined, { profileStore });
  assert.deepEqual(calls.map(call => call.stage), ['infeasible']);
  assert.equal(res.proposal, null);
  assert.match(res.reply, /3\.5\s*小时/);
  assert.equal(res.suggestions.length, 3);
});

test('missing items: one intake call with a single tool asks only what is missing, and never the known origin', async t => {
  const calls = mockModel(t, {
    intake: () => toolCall('read_trip_request', {
      destination: '丽江', origin: { value: '', quote: '' }, startDate: { value: '', quote: '' }, dayCount: { value: '2', quote: '两天一夜' },
      style: { value: '', quote: '' }, intensity: { value: '', quote: '' },
      reply: '丽江两天挺合适！你从哪出发？哪天走、想轻松还是紧凑？', suggestions: ['12月5号出发，轻松'], askLocation: false, profileChanges: [],
    }),
  });
  const res = await runAgent({ input: '丽江两天一夜', messages: [], context: { proposalContractVersion: 1 } }, config, undefined, { profileStore: lijiangProfile() });
  assert.deepEqual(calls.map(call => call.stage), ['intake']);
  assert.deepEqual(calls[0].body.tools.map(tool => tool.function.name), ['read_trip_request']);
  assert.deepEqual(calls[0].body.tool_choice, { type: 'function', function: { name: 'read_trip_request' } });
  assert.equal(res.proposal, null);
  assert.doesNotMatch(res.reply, /从哪(?:儿|里)?出发/, 'a reply asking the known origin is replaced');
  // 出发日期不再用文字问：回复下面出「出发日 + 玩几天」的卡，天数带上已知的 2 天。
  assert.deepEqual(res.form, { kind: 'trip-dates', startDate: null, dayCount: 2 });
  assert.doesNotMatch(res.reply, /哪天走|几号|出发日期/);
  assert.ok(!res.suggestions.some(value => /号|出发/.test(value)), 'date answers come from the card, not suggestion chips');
  assert.equal(res.askLocation, false);
});

test('卡片发来的「日子还没定，先按7天排」和「12月中旬」这类大概时间，都不再追问哪天出发', async t => {
  for (const input of ['日子还没定，先按2天排', '丽江两天一夜，12月中旬去，轻松点，人少的地方']) {
    const calls = mockModel(t, {
      intake: () => toolCall('read_trip_request', { destination: '丽江', reply: '哪天出发？', suggestions: [], askLocation: false, profileChanges: [] }),
      schedule: () => toolCall('submit_itinerary', lijiangPlan),
      narrate: () => textReply('第1天\n上午\n· 丽江古城｜慢慢逛。\n\n第2天\n上午\n· 白沙古镇｜看壁画。'),
    });
    const messages = input.startsWith('日子') ? [{ role: 'user', text: '想去丽江玩，轻松点，人少的地方' }, { role: 'agent', text: '挑一下哪天出发、玩几天。' }] : [];
    const res = await runAgent({ input, messages, context: { proposalContractVersion: 1 } }, config, undefined, { profileStore: lijiangProfile() });
    assert.ok(res.proposal, `${input} → 直接排出行程`);
    assert.equal(res.proposal.startDate ?? null, null, '没有出发日就不写日期');
    assert.ok(!res.form, '不再出日期卡');
    assert.ok(!res.metrics.toolCalls.some(call => ['search_train', 'search_flight'].includes(call.name)), '没定日子不查车票机票');
    const sheet = calls.find(call => call.stage === 'narrate').body.messages.at(-1).content;
    assert.match(sheet, input.includes('中旬') ? /时间大概在12月中旬/ : /出发日还没定/);
  }
});

test('questions stay in the chat loop with the small tool set, and the chat can hand a planning request to the pipeline', async t => {
  {
    const calls = mockModel(t, { chat: () => toolCall('reply_to_user', { reply: '石林大石林走一圈两小时左右，半天够了。要不要我接着排成完整行程？', claims: [], suggestions: ['好，帮我排成完整行程'] }) });
    const res = await runAgent({ input: '昆明石林半天够吗，要走多少路', messages: [], context: { proposalContractVersion: 1 } }, config, undefined, { profileStore: lijiangProfile() });
    assert.equal(res.metrics.route, 'chat');
    const tools = calls[0].body.tools.map(tool => tool.function.name);
    assert.ok(tools.includes('start_trip_planning') && tools.includes('lookup_place_facts'));
    for (const name of ['propose_itinerary', 'propose_changes', 'search_knowledge_places', 'read_knowledge_source', 'remember_travel_sources', 'research_destination', 'search_material_library']) assert.ok(!tools.includes(name), `${name} is not offered in chat`);
    assert.doesNotMatch(res.reply, /哪天出发|待几天/);
  }
  {
    const calls = mockModel(t, {
      chat: () => toolCall('start_trip_planning', {}),
      intake: () => toolCall('read_trip_request', { destination: '厦门', origin: { value: '', quote: '' }, startDate: { value: '', quote: '' }, dayCount: { value: '', quote: '' }, style: { value: '', quote: '' }, intensity: { value: '', quote: '' }, reply: '好呀，厦门我来排～哪天出发、玩几天、想轻松还是紧凑？', suggestions: [], askLocation: false, profileChanges: [] }),
    });
    const res = await runAgent({ input: '你觉得厦门怎么样，要不直接帮我弄一份', messages: [], context: { proposalContractVersion: 1 } }, config, undefined, { profileStore: lijiangProfile() });
    assert.deepEqual(calls.map(call => call.stage), ['chat', 'intake']);
    assert.match(res.reply, /厦门/);
  }
});

test('schedule rules and the narrator sheet keep the conclusions only', () => {
  assert.match(SCHEDULE_INSTRUCTIONS, /feasibility/);
  assert.match(SCHEDULE_INSTRUCTIONS, /不爱早起/);
  const sheet = finalSheet({ dayCount: 1, startDate: '2026-12-05', items: [{ id: 'a', name: '丽江古城', type: 'place', day: 0, period: 0, time: '从大水车进', timing: { startMinute: 600 } }], extras: {} }, {}, {
    brief: { origin: '广州', startDate: '2026-12-05', intensity: '轻松', style: '慢游' },
    weather: [{ status: 'ok', city: '丽江', days: [{ date: '2026-11-25', minC: 3, maxC: 17 }] }],
  });
  assert.match(sheet, /第1天 · 12月5日（周六）/);
  assert.match(sheet, /上午 10:00 · 丽江古城/);
  assert.match(sheet, /三天预报之外.*不要说成出行那几天的天气/, 'a forecast that misses the trip days is labelled as reference only');
});

test('in the day-block layout only the stop titles are checked: a lake named inside another stop sentence is scenery, a stop title on the wrong day is still caught', () => {
  const { proposal, creationSummary } = compileItineraryCreation({ title: '大理', city: '大理', cityName: '大理', dayCount: 2, startDate: '2026-12-01', items: [
    { id: 'a', name: '才村码头', type: 'place', day: 0, period: 1, time: '下午沿湖走', cityName: '大理' },
    { id: 'b', name: '洱海', type: 'place', day: 1, period: 2, time: '傍晚看日落', cityName: '大理' },
  ] }, creationRequirements('大理两天'));
  const ok = '第1天 · 12月1日\n下午\n· 才村码头｜三点沿洱海生态廊道往北走，芦苇很出片。\n\n第2天 · 12月2日\n傍晚\n· 洱海｜挑处开阔湖岸等日落。';
  assert.deepEqual(replyConflicts(ok, proposal, creationSummary), []);
  const wrong = '第1天 · 12月1日\n下午\n· 洱海｜先去湖边。\n· 才村码头｜沿湖走。\n\n第2天 · 12月2日\n傍晚\n· 洱海｜等日落。';
  assert.ok(replyConflicts(wrong, proposal, creationSummary).some(item => item.includes('洱海')));
  // 标题以别的事开头、洱海只是景色（「窗边看洱海暮色」），不算第1天去了洱海。
  assert.deepEqual(replyConflicts('第1天 · 12月1日\n下午\n· 才村码头｜沿湖走。\n· 窗边看洱海暮色｜回房泡茶。\n\n第2天 · 12月2日\n傍晚\n· 洱海｜等日落。', proposal, creationSummary), []);
});

test('an origin said for this trip replaces the remembered one', async t => {
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', { ...lijiangPlan, items: lijiangItems }),
    narrate: () => textReply(goodNarration),
  });
  const profileStore = lijiangProfile();
  const res = await runAgent({ input: '上海出发，12月5号，轻松，想打卡古城', messages: [{ role: 'user', text: '丽江两天一夜' }], context: { proposalContractVersion: 1, recentEvidence } }, config, undefined, { profileStore });
  const pack = JSON.parse(calls.find(call => call.stage === 'schedule').body.messages.at(-1).content);
  assert.equal(pack.brief.origin, '上海');
  assert.equal(res.tripBrief.origin, '上海');
  assert.equal((await profileStore.get()).entries.find(entry => entry.key === 'trip.origin').value, '上海');
});

test('a retry of the same message resumes after the schedule step; a finished trip or a new message schedules afresh', async t => {
  const request = { ...structuredClone(lijiangRequest), messageId: 'resume-test-message-1' };
  {
    const stop = new AbortController();
    mockModel(t, { schedule: () => toolCall('submit_itinerary', lijiangPlan), narrate: () => { stop.abort(); return new Response('{}', { status: 500 }); } });
    await assert.rejects(runAgent(structuredClone(request), config, stop.signal, { profileStore: lijiangProfile() }), /取消/);
  }
  {
    const calls = mockModel(t, { narrate: () => textReply(goodNarration) });
    const res = await runAgent(structuredClone(request), config, undefined, { profileStore: lijiangProfile() });
    assert.deepEqual(calls.map(call => call.stage), ['narrate'], 'the retry picks up the saved cards instead of scheduling again');
    assert.deepEqual(res.metrics.schedule, { reused: true });
    assert.equal(res.proposal.dayCount, 2);
    assert.ok(res.proposal.items.some(item => item.time.includes('10:30')));
  }
  for (const next of [request, { ...request, messageId: 'resume-test-message-2' }]) {
    const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', lijiangPlan), narrate: () => textReply(goodNarration) });
    await runAgent(structuredClone(next), config, undefined, { profileStore: lijiangProfile() });
    assert.deepEqual(calls.map(call => call.stage), ['schedule', 'narrate']);
  }
});

function hotelPlan(city, dayCount) {
  const items = [{ dayNumber: 1, period: 1, cityName: city, type: 'place', name: '湖畔酒店', time: '下午到酒店办理入住，在房间休息', claims: [] }];
  for (let dayNumber = 2; dayNumber <= dayCount; dayNumber++) {
    items.push({ dayNumber, period: 0, cityName: city, type: 'food', name: '酒店早餐', time: '早上睡到自然醒，在酒店慢慢吃早餐', claims: [] });
  }
  return { title: city + '酒店微度假', city, cityName: city, dayCount, items, intercity: [], profileChanges: [] };
}

test('闲聊和问答只回传白名单字段，不纠偏；缺失或非法模式整体回到自动探索', async t => {
  mockModel(t, { chat: () => toolCall('reply_to_user', { reply: '西湖边可以散步。', claims: [] }) });
  for (const requested of [undefined, null, 'stay', { mode: 'stay' }, { mode: 'stay', manual: 'true' }, { mode: 'other', manual: true }, { mode: 'stay', manual: true, switched: true, extra: 'discard' }]) {
    const res = await runAgent({ input: '故宫、长城、颐和园怎么走', messages: [], context: { tripMode: requested } }, config);
    assert.equal(res.metrics.route, 'chat');
    const valid = requested?.mode === 'stay' && requested.manual === true;
    assert.deepEqual(res.tripMode, { mode: valid ? 'stay' : 'explore', manual: valid, switched: false });
    assert.ok(res.reply.startsWith('西湖边可以散步。'));
  }
});

test('手选微度假遇到北京特种兵要求，追问带固定纠偏提示，下一轮沿用探索', async t => {
  const input = '帮我做份北京 4 天特种兵攻略，故宫长城环球影城都要去';
  const calls = mockModel(t, {
    intake: () => toolCall('read_trip_request', { destination: '北京', mode: 'stay', reply: '哪天出发？' }),
  });
  const res = await runAgent({ input, messages: [], context: { tripMode: { mode: 'stay', manual: true } } }, config);
  assert.deepEqual(res.tripMode, { mode: 'explore', manual: true, switched: true });
  assert.ok(res.reply.startsWith('看你这次想逛的地方挺多，先按「探索旅行」帮你排了；想纯放松，回首页切到 Staycation 就行。\n\n'));
  const next = await runAgent({ input: '从上海出发', messages: [{ role: 'user', text: input }, { role: 'agent', text: res.reply }], context: { tripMode: res.tripMode } }, config);
  assert.deepEqual(next.tripMode, { mode: 'explore', manual: true, switched: false });
  assert.doesNotMatch(next.reply, /回首页切到/);
  assert.deepEqual(calls.map(call => call.stage), ['intake', 'intake']);
});

test('手选微度假没有关键词也从杭州本地出发，补上入住日期后默认住一晚', async t => {
  const input = '周末不知道干嘛，在杭州';
  const profileStore = lijiangProfile();
  const calls = mockModel(t, {
    intake: () => toolCall('read_trip_request', { mode: 'explore', reply: '哪天入住？' }),
    schedule: () => toolCall('submit_itinerary', hotelPlan('杭州', 2)),
    narrate: () => textReply('第一天下午入住，第二天早餐后退房。'),
  });
  const res = await runAgent({ input, messages: [], context: { tripMode: { mode: 'stay', manual: true } } }, config, undefined, { profileStore });
  assert.deepEqual(res.tripMode, { mode: 'stay', manual: true, switched: false });
  assert.equal(res.tripBrief.origin, '杭州');
  assert.equal(res.tripBrief.dayCount, 2);
  const known = JSON.parse(calls[0].body.messages.at(-1).content);
  assert.deepEqual(known.missing, ['出发日期', '每晚预算'], 'Staycation also asks the nightly budget before planning');
  assert.equal(res.form?.kind, 'stay-dates', 'the date is asked with the calendar card, not in words');
  const next = await runAgent({ input: '12月12日入住，住1晚，每晚1500以内，就住「湖畔酒店」', messages: [{ role: 'user', text: input }, { role: 'agent', text: res.reply }], context: { tripMode: res.tripMode, stayChoice: { id: 'flyai-1', name: '湖畔酒店', city: '杭州', lng: 120.15, lat: 30.25, priceLabel: '¥1200起', cost: 1200, photos: [] } } }, config, undefined, { profileStore });
  assert.deepEqual(next.tripMode, res.tripMode);
  assert.equal(next.proposal.dayCount, 2);
  const scheduled = JSON.parse(calls.find(call => call.stage === 'schedule').body.messages.at(-1).content);
  assert.equal(scheduled.pack.scenario, 'staycation');
  assert.ok(!next.metrics.toolCalls.some(call => call.name === 'search_hotels'), 'the hotel picked on the card is not searched again');
  assert.equal(calls.filter(call => call.stage === 'intake').length, 1);
});

test('自动态只在原有读需求调用中取模型提示，追问按最终缺项生成', async t => {
  const calls = mockModel(t, {
    intake: () => toolCall('read_trip_request', { mode: 'stay', destination: '杭州', reply: '从哪出发，想待几天？', askLocation: true }),
  });
  const fastConfig = { ...config, provider: 'bailian', fastModel: 'qwen3.8-flash' };
  const res = await runAgent({ input: '帮我安排杭州的周末', messages: [], context: {} }, fastConfig);
  assert.equal(calls[0].body.model, 'qwen3.8-flash');
  assert.equal(calls[0].body.enable_thinking, false);
  assert.deepEqual(calls.map(call => call.stage), ['intake']);
  const schema = calls[0].body.tools[0].function.parameters;
  assert.deepEqual(schema.properties.mode.enum, ['explore', 'stay', 'unclear']);
  assert.ok(!schema.required.includes('mode'));
  assert.deepEqual(res.tripMode, { mode: 'stay', manual: false, switched: false });
  assert.equal(res.tripBrief.origin, '杭州');
  assert.equal(res.tripBrief.dayCount, 2);
  assert.doesNotMatch(res.reply, /从哪出发|待几天/);
  assert.equal(res.askLocation, false);
});

test('手选探索遇到私汤酒店要求，成稿带切换到微度假的固定首句', async t => {
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', hotelPlan('丽江', 2)),
    narrate: () => textReply('这两天就在酒店住一晚。'),
  });
  const res = await runAgent({ input: '12月5日入住，每晚1500以内，帮我在丽江找个带私汤的酒店睡到周日', messages: [], context: { tripMode: { mode: 'explore', manual: true }, stayChoice: { id: 'flyai-1', name: '湖畔酒店', city: '丽江', lng: 120.15, lat: 30.25, priceLabel: '¥1200起', cost: 1200, photos: [] } } }, config);
  assert.deepEqual(res.tripMode, { mode: 'stay', manual: true, switched: true });
  assert.ok(res.reply.startsWith('看你这次主要想找个好地方歇着，先按「Staycation」帮你排了；想多逛几个地方，回首页切到探索旅行就行。\n\n'));
  assert.equal(res.proposal.dayCount, 2);
  assert.equal(calls[0].stage, 'schedule');
});

test('自动微度假从本轮和之前的用户原话读上海与两晚，后续补日期仍走酒店排程', async t => {
  const input = '周末不想出上海，预算 1500，想找个能泡澡看夜景的酒店歇两晚';
  const requestMode = { mode: 'explore', manual: false };
  const calls = mockModel(t, {
    intake: () => toolCall('read_trip_request', { destination: '上海', mode: 'stay', reply: '哪天入住？' }),
    schedule: () => toolCall('submit_itinerary', hotelPlan('上海', 3)),
    narrate: () => textReply('这三天就留在上海。'),
  });
  const res = await runAgent({ input, messages: [], context: { tripMode: requestMode } }, config);
  assert.deepEqual(res.tripMode, { mode: 'stay', manual: false, switched: false });
  assert.equal(res.tripBrief.dayCount, 3);
  const next = await runAgent({ input: '12月12日入住，每晚800以内', messages: [{ role: 'user', text: input }, { role: 'agent', text: res.reply }], context: { tripMode: res.tripMode, stayChoice: { id: 'flyai-1', name: '湖畔酒店', city: '上海', lng: 120.15, lat: 30.25, priceLabel: '¥1200起', cost: 1200, photos: [] } } }, config);
  assert.deepEqual(next.tripMode, res.tripMode);
  const pack = JSON.parse(calls.find(call => call.stage === 'schedule').body.messages.at(-1).content);
  assert.equal(pack.brief.dayCount, 3);
  assert.equal(pack.brief.origin, '上海');
  assert.equal(pack.pack.scenario, 'staycation');
});

test('上一轮自动判成 Staycation，这轮只补日期，模型猜成探索也接着按 Staycation 问', async t => {
  mockModel(t, { intake: () => toolCall('read_trip_request', { destination: '上海', mode: 'explore', reply: '每晚预算多少？' }) });
  const first = '周末不想出上海，想找个能泡澡看夜景的酒店歇两晚';
  const next = await runAgent({ input: '12月5日周六入住', messages: [{ role: 'user', text: first }, { role: 'agent', text: '挑一下哪天入住、住几晚。' }], context: { tripMode: { mode: 'stay', manual: false } } }, config);
  assert.deepEqual(next.tripMode, { mode: 'stay', manual: false, switched: false });
});

test('Staycation 第二轮：说了万豪白金、选了丽思卡尔顿，排程和讲述都拿到官网写明的权益和套餐比价', async t => {
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', hotelPlan('上海', 2)),
    narrate: () => textReply('这趟就住丽思卡尔顿。'),
  });
  const stayChoice = { id: 'flyai-9', name: '上海浦东丽思卡尔顿酒店', city: '上海', lng: 121.5, lat: 31.24, priceLabel: '¥2800起', cost: 2800, photos: [], link: '', category: '豪华型', district: '陆家嘴', rating: 4.8, review: '', package: { title: '丽思卡尔顿 一晚+双早+下午茶', price: 3200, link: '' } };
  await runAgent({ input: '上海，12月12日入住，住1晚，每晚3000以内，我是万豪白金', messages: [], context: { tripMode: { mode: 'stay', manual: true }, stayChoice } }, config);
  const schedule = JSON.parse(calls.find(call => call.stage === 'schedule').body.messages.at(-1).content);
  assert.equal(schedule.perks.benefits[0].tier, '尊贵白金卡会员');
  assert.ok(schedule.perks.benefits[0].perks.some(perk => /16:00 延迟退房/.test(perk.text)));
  assert.deepEqual(schedule.perks.value, { packageTitle: '丽思卡尔顿 一晚+双早+下午茶', packagePrice: 3200, roomPerNight: 2800, nights: 1, roomTotal: 2800 });
  const sheet = calls.find(call => call.stage === 'narrate').body.messages.at(-1).content;
  assert.match(sheet, /会员权益（万豪旅享家 Marriott Bonvoy 官网写明的，用户是尊贵白金卡会员）/);
  assert.match(sheet, /怎么订更划算/);
});

test('Staycation 第二轮：说了结婚纪念日，讲述拿到行前备忘和能直接发给酒店的话', async t => {
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', hotelPlan('杭州', 2)),
    narrate: () => textReply('这趟就住四季。'),
  });
  const stayChoice = { id: 'flyai-8', name: '杭州西子湖四季酒店', city: '杭州', lng: 120.14, lat: 30.24, priceLabel: '¥3000起', cost: 3000, photos: [], link: '', category: '豪华型', district: '西湖', rating: 4.9, review: '' };
  await runAgent({ input: '杭州，12月12日入住，住1晚，不设上限，结婚纪念日', messages: [], context: { tripMode: { mode: 'stay', manual: true }, stayChoice } }, config);
  const sheet = calls.find(call => call.stage === 'narrate').body.messages.at(-1).content;
  assert.match(sheet, /行前备忘（/);
  assert.match(sheet, /可以直接发给酒店的话（原样放在回复末尾，单独一段）：您好，我预订了12月12日入住杭州西子湖四季酒店，住1晚。这次是结婚纪念日/);
});

test('Staycation 第一轮飞猪没连上：回一句过会儿再试，不报错', async t => {
  mockModel(t, {});
  const res = await runAgent({ input: '杭州，12月5日入住，住1晚，每晚1500以内', messages: [], context: { tripMode: { mode: 'stay', manual: true } } }, config);
  assert.match(res.reply, /飞猪这会儿没查到杭州的酒店/);
  assert.equal(res.stayPicks, undefined);
});

test('Staycation 第二轮：没说过会员、选的四季，不提会员', async t => {
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', hotelPlan('杭州', 2)),
    narrate: () => textReply('这趟就住四季。'),
  });
  const stayChoice = { id: 'flyai-8', name: '杭州西子湖四季酒店', city: '杭州', lng: 120.14, lat: 30.24, priceLabel: '¥3000起', cost: 3000, photos: [], link: '', category: '豪华型', district: '西湖', rating: 4.9, review: '' };
  await runAgent({ input: '杭州，12月12日入住，住1晚，不设上限', messages: [], context: { tripMode: { mode: 'stay', manual: true }, stayChoice } }, config);
  const schedule = JSON.parse(calls.find(call => call.stage === 'schedule').body.messages.at(-1).content);
  assert.equal(schedule.perks, undefined);
});

test('手选探索只说普通酒店，行程走普通备料', async t => {
  const request = structuredClone(lijiangRequest);
  request.input += '，酒店我自己订';
  request.context.tripMode = { mode: 'explore', manual: true };
  const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', lijiangPlan), narrate: () => textReply(goodNarration) });
  const res = await runAgent(request, config, undefined, { profileStore: lijiangProfile() });
  assert.deepEqual(res.tripMode, { mode: 'explore', manual: true, switched: false });
  const pack = JSON.parse(calls[0].body.messages.at(-1).content);
  assert.notEqual(pack.pack.scenario, 'staycation');
  assert.ok(!res.metrics.toolCalls.some(call => call.name === 'search_hotels'));
});

test('探索旅行里点名了酒店：只当住处，排程拿到这家和「每晚回这里」的规则，仍是探索', async t => {
  const request = structuredClone(lijiangRequest);
  request.input += '，住「丽江金茂璞修雪山酒店」';
  request.context.tripMode = { mode: 'explore', manual: true };
  const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', lijiangPlan), narrate: () => textReply(goodNarration) });
  const res = await runAgent(request, config, undefined, { profileStore: lijiangProfile() });
  assert.deepEqual(res.tripMode, { mode: 'explore', manual: true, switched: false });
  const schedule = calls.find(call => call.stage === 'schedule').body.messages;
  assert.equal(JSON.parse(schedule.at(-1).content).pack.lodging.name, '丽江金茂璞修雪山酒店');
  assert.match(schedule[0].content, /用户点名住 pack\.lodging/);
  assert.match(calls.find(call => call.stage === 'narrate').body.messages.at(-1).content, /这趟住：丽江金茂璞修雪山酒店/);
});

test('tool arguments with an empty or bare value (qwen3.8-flash wrote `"origin": ,` and `"origin": 杭州`) still parse, keeping what was read', async () => {
  const { parseToolArguments } = await import('../lib/mango/trip-pipeline.mjs');
  const raw = '{"destination": "杭州", "origin": , "startDate": {"value": "2026-12-05", "quote": "这周六入住"}, "suggestions": ["a"], "askLocation": false}';
  const args = parseToolArguments(raw);
  assert.equal(args.origin, null);
  assert.equal(args.startDate.value, '2026-12-05');
  assert.equal(parseToolArguments('{"a": 1, "b": }').b, null);
  assert.equal(parseToolArguments('{"destination": "杭州", "origin": 杭州, "startDate": {"value": "2026-12-05", "quote": "这周六入住"}}').origin, '杭州', 'a bare word gets its quotes back');
  assert.equal(parseToolArguments('not json'), null);
});
