// 新流水线（接待→补齐→备料→排程→定稿→讲述）的端到端检查：模型调用全部用假的返回，
// 按请求里带的工具和内容分辨是哪一道工序在调用。
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { runAgent } from '../lib/mango/agent.mjs';
import { SCHEDULE_INSTRUCTIONS, finalSheet, transportChoices } from '../lib/mango/trip-pipeline.mjs';
import { replyConflicts, stripMetaReferencePhrasing } from '../lib/mango/reply-check.mjs';
import { compileItineraryCreation, creationRequirements } from '../lib/mango/itinerary-creation.mjs';

// 用例里的 12 月 5 日和 12 月 12 日都是未来的周六。
beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 3, 4) }));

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
    if (handlers.search && String(url).endsWith('/responses')) return handlers.search(JSON.parse(init.body));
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
  assert.deepEqual(pack.brief.weekdays, ['周六', '周日']);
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

test('景区步行说明保留范围和来源含义，不念内部资料标签', () => {
  assert.equal(stripMetaReferencePhrasing('资料里给的整体游玩参考是约2.5–5小时。'), '整个景区逛下来约2.5–5小时。');
  assert.equal(stripMetaReferencePhrasing('资料里给出的步行距离是4公里。'), '步行距离是4公里。');
  assert.equal(stripMetaReferencePhrasing('你上传的资料里有没有行程表？'), '你上传的资料里有没有行程表？');
});

test('行程介绍不能把晚餐或已挪到下午的餐饮说成每天都排了午饭', () => {
  const lunch = day => ({ day, type: 'food', name: '附近吃午饭', timing: { startMinute: 720 } });
  const claims = '中间穿插胡同和夜景，节奏紧但每天中午都留了吃饭的地方。';
  const check = items => replyConflicts(claims, { dayCount: 2, items }, {}).some(reason => /午餐/.test(reason));
  assert.equal(check([lunch(0)]), true);
  assert.equal(check([lunch(0), { ...lunch(1), name: '吃晚饭' }]), true);
  assert.equal(check([lunch(0), { ...lunch(1), timing: { startMinute: 990 } }]), true);
  assert.equal(check([lunch(0), lunch(1)]), false);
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

test('只用实际到访城市和当天的天气，不带路过的城市和异地同日预报', () => {
  const days = [{ date: '2026-12-05', minC: 1, maxC: 10 }, { date: '2026-12-06', minC: 2, maxC: 15 }];
  const sheet = finalSheet({ dayCount: 2, startDate: '2026-12-05', items: [
    { id: 'a', name: '大理古城', type: 'place', day: 0, period: 1, cityName: '大理', time: '顺着主街逛一圈' },
    { id: 'b', name: '白沙古镇', type: 'place', day: 1, period: 1, cityName: '丽江', time: '到巷子里转转' },
  ] }, {}, { brief: {}, weather: ['大理', '丽江', '昆明'].map(city => ({ city, status: 'ok', days })) });
  assert.match(sheet, /大理 12-05.*丽江 12-06/);
  assert.doesNotMatch(sheet, /昆明|大理 12-06|丽江 12-05|看点：\s*\n/);
});

test('in the day-block layout only the stop titles are checked: a lake named inside another stop sentence is scenery, a stop title on the wrong day is still caught', () => {
  const { proposal, creationSummary } = compileItineraryCreation({ title: '大理', city: '大理', cityName: '大理', dayCount: 2, startDate: '2026-12-01', items: [
    { id: 'a', name: '才村码头', type: 'place', day: 0, period: 1, time: '下午沿湖走', cityName: '大理' },
    { id: 'b', name: '洱海', type: 'place', day: 1, period: 2, time: '傍晚看日落', cityName: '大理' },
  ] }, creationRequirements('大理两天'));
  const ok = '第1天 · 12月1日\n下午\n· 才村码头｜三点沿洱海生态廊道往北走，芦苇很出片。\n\n第2天 · 12月2日\n傍晚\n· 洱海｜挑处开阔湖岸等日落。';
  assert.deepEqual(replyConflicts(ok, proposal, creationSummary), []);
  const rested = { ...proposal, items: [...proposal.items, { id: 'c', day: 0, type: 'rest', name: '洱海', cityName: '大理' }] };
  assert.deepEqual(replyConflicts('第1天\n· 洱海｜回住处歇一会儿。', rested, creationSummary), []);
  assert.ok(replyConflicts('第1天\n· 洱海｜逛一圈再休息。', rested, creationSummary).length);
  const wrong = '第1天 · 12月1日\n下午\n· 洱海｜先去湖边。\n· 才村码头｜沿湖走。\n\n第2天 · 12月2日\n傍晚\n· 洱海｜等日落。';
  assert.ok(replyConflicts(wrong, proposal, creationSummary).some(item => item.includes('洱海')));
  // 标题以别的事开头、洱海只是景色（「窗边看洱海暮色」），不算第1天去了洱海。
  assert.deepEqual(replyConflicts('第1天 · 12月1日\n下午\n· 才村码头｜沿湖走。\n· 窗边看洱海暮色｜回房泡茶。\n\n第2天 · 12月2日\n傍晚\n· 洱海｜等日落。', proposal, creationSummary), []);
});

test('按当天的完整站名和计划时刻核对，另一站沿用原时刻不算顺延失败', () => {
  const trip = { dayCount: 2, items: [
    { id: 'a', name: '西湖', type: 'place', day: 0, timing: { startMinute: 570 } },
    { id: 'b', name: '雷峰塔', type: 'place', day: 0, timing: { startMinute: 840, durationMinutes: 90 } },
    { id: 'c', name: '西湖边家常菜', type: 'food', day: 1, timing: { startMinute: 735, durationMinutes: 75 } },
    { id: 'd', name: '茶园步道', type: 'place', day: 1, timing: { startMinute: 810, durationMinutes: 90 } },
  ] };
  const summary = { timingReview: { adjustments: [
    { itemId: 'b', name: '雷峰塔', dayNumber: 1, originalTiming: { startMinute: 810 }, timing: trip.items[1].timing },
  ] } };
  const reply = '第1天\n上午\n· 西湖｜09:30 从断桥沿着白堤走。\n下午\n· 雷峰塔｜建议14:00–15:30，登塔看湖。\n\n第2天\n下午\n· 西湖边家常菜｜12:15 找家店吃顿家常菜。\n· 茶园步道｜建议13:30–15:00，沿茶园小路散步。';
  const check = text => replyConflicts(text, trip, summary);
  assert.deepEqual(check(reply), []);
  assert.deepEqual(check(reply.replace('建议13:30–15:00', '13:30')), []);
  assert.ok(check(reply.replace('西湖边家常菜', '西湖')).some(x => x.includes('西湖')));
  assert.ok(check(reply.replace('西湖边家常菜', '西湖游览')).some(x => x.includes('西湖')));
  for (const bad of [reply.replace('14:00', '13:30'), reply.replace('14:00', '13：30'),
    reply.replace('第2天', '第1天'), reply + '\n雷峰塔还是13:30进去。', '13:30 开始游览雷峰塔。']) {
    assert.ok(check(bad).some(x => x.includes('雷峰塔')), bad);
  }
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

test('定位回复覆盖旧出发地，不会把出发地当成目的地，只缺日期时不再问模型', async t => {
  const calls = mockModel(t, {});
  for (const input of ['我从广州出发', '这次从广州出发', '出发地改成广州', '我在广州市，广州出发']) {
    const store = memoryProfile([{ key: 'trip.origin', value: '北京', quote: '北京出发', category: 'transport' }]);
    const result = await runAgent({ input, messages: [{ role: 'user', text: '云南5天，我跟我女朋友去，轻松一些，要能出片' }], context: {} }, config, undefined, { profileStore: store });
    assert.equal(result.tripBrief.origin, '广州', input);
    assert.equal(result.tripBrief.destination, '云南', input);
    assert.equal(result.tripBrief.dayCount, 5);
    assert.equal(result.form.kind, 'trip-dates');
    assert.equal(result.usage.total_tokens, 0);
  }
  assert.equal(calls.length, 0);
});

test('用户前一轮说的天数和实际游览城市都要核对，再错不能交付草稿', async t => {
  for (const wrong of [
    { ...lijiangPlan, dayCount: 1, items: lijiangItems.slice(0, 2) },
    { ...lijiangPlan, items: lijiangItems.map(item => item.type === 'place' ? { ...item, name: '丽江古城' } : item) },
    { ...lijiangPlan, items: lijiangItems.map(item => ({ ...item, cityName: '上海' })) },
  ]) {
    const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', wrong) });
    await assert.rejects(runAgent(structuredClone(lijiangRequest), config), { code: 'AGENT_INVALID_RESULT' });
    assert.deepEqual(calls.map(c => c.stage), ['schedule', 'schedule']);
  }
});

test('两种交通工具都有结果时各自保留，按偏好排序、总数仍不超过五个', () => {
  const rail = { options: Array.from({ length: 6 }, (_, i) => ({ mode: 'train', transportNo: 'G' + i })) };
  const air = { options: Array.from({ length: 3 }, (_, i) => ({ mode: 'flight', transportNo: 'MU' + i })) };
  assert.deepEqual(transportChoices(rail, air).map(i => i.transportNo), ['G0','MU0','G1','MU1','G2']);
  assert.deepEqual(transportChoices(rail, air, true).map(i => i.transportNo), ['MU0','G0','MU1','G1','MU2']);
  assert.equal(transportChoices(rail, null).length, 5);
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

test('Staycation 第二轮：说了万豪白金、选了丽思卡尔顿，会员信息进入排程，房价与套餐单独核对', async t => {
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', hotelPlan('上海', 2)),
    narrate: () => textReply('这趟就住丽思卡尔顿。'),
  });
  const stayChoice = { id: 'flyai-9', name: '上海浦东丽思卡尔顿酒店', city: '上海', lng: 121.5, lat: 31.24, priceLabel: '¥2800起', cost: 2800, photos: [], link: '', category: '豪华型', district: '陆家嘴', rating: 4.8, review: '', package: { title: '上海浦东丽思卡尔顿酒店 一晚+双早+下午茶', price: 3200, link: '' } };
  const result = await runAgent({ input: '上海，12月12日入住，住1晚，每晚3000以内，我是万豪白金', messages: [], context: { tripMode: { mode: 'stay', manual: true }, stayChoice } }, config);
  const schedule = JSON.parse(calls.find(call => call.stage === 'schedule').body.messages.at(-1).content);
  assert.equal(schedule.perks.benefits[0].tier, '尊贵白金卡会员');
  assert.ok(schedule.perks.benefits[0].perks.some(perk => /16:00 延迟退房/.test(perk.text)));
  assert.equal(schedule.perks.value, undefined);
  assert.match(result.reply, /飞猪查询时单订房每晚 ¥2800 起，还没预订。套餐「上海浦东丽思卡尔顿酒店 一晚\+双早\+下午茶」标价 ¥3200/);
  const sheet = calls.find(call => call.stage === 'narrate').body.messages.at(-1).content;
  assert.match(sheet, /会员权益（万豪旅享家 Marriott Bonvoy 官网写明的，用户是尊贵白金卡会员）/);
  assert.doesNotMatch(sheet, /3200|怎么订更划算/);
});

test('酒店微度假按用户选的两晚算起价，不把单晚套餐当成两晚的成交价', async t => {
  mockModel(t, { schedule: () => toolCall('submit_itinerary', hotelPlan('上海', 3)), narrate: () => textReply('两晚都在酒店，慢慢歇。') });
  const stayChoice = { id: 'flyai-92', name: '上海滨江酒店', city: '上海', priceLabel: '¥684起', cost: 684, photos: [],
    package: { title: '上海滨江酒店1晚含早', price: 743, link: '' } };
  const result = await runAgent({ input: '想在上海找家好酒店，就住「上海滨江酒店」，12月12日入住，3天2晚，预算每晚800以内，围绕酒店帮我排一下这趟微度假。',
    messages: [], context: { tripMode: { mode: 'stay', manual: true }, stayChoice } }, config);
  assert.equal(result.proposal?.dayCount, 3);
  assert.match(result.reply, /每晚 ¥684 起.*2 晚约 ¥1368，还没预订/);
  assert.match(result.reply, /1晚含早」标价 ¥743，先确认能用的日期、晚数和房型/);
  assert.doesNotMatch(result.reply, /套餐更划算|已预订/);
});

test('Staycation 第二轮：说了结婚纪念日，讲述拿到行前备忘和能直接发给酒店的话', async t => {
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', hotelPlan('杭州', 2)),
    narrate: () => textReply('这趟就住四季。'),
  });
  const stayChoice = { id: 'flyai-8', name: '杭州西子湖四季酒店', city: '杭州', lng: 120.14, lat: 30.24, priceLabel: '¥3000起', cost: 3000, photos: [], link: '', category: '豪华型', district: '西湖', rating: 4.9, review: '' };
  const result = await runAgent({ input: '杭州，12月12日入住，住1晚，不设上限，结婚纪念日', messages: [], context: { tripMode: { mode: 'stay', manual: true }, stayChoice } }, config);
  assert.match(result.reply, /飞猪查询时每晚 ¥3000起，还没预订/);
  const sheet = calls.find(call => call.stage === 'narrate').body.messages.at(-1).content;
  assert.match(sheet, /行前备忘（/);
  assert.match(sheet, /可以直接发给酒店的话（原样放在回复末尾，单独一段）：您好，我计划12月12日入住杭州西子湖四季酒店，住1晚。这次是结婚纪念日/);
});

test('微度假挑酒店的调用也核对预算，并在选卡后写入任务总用量', async t => {
  const hotels = Array.from({ length: 3 }, (_, i) => ({ name: '测试' + i + '酒店', shId: 100 + i,
    longitude: 120.2, latitude: 30.2, score: 4.8, star: '五星', price: '1100', brandName: '四季' }));
  const events = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body);
    if (body.command) return Response.json({ ok: true, data: { status: 0, data: { itemList: hotels } } });
    const name = body.tools?.[0]?.function.name;
    events.push(name);
    return toolCall(name, { picks: ['景观出片', '睡眠回血性价比', '馆内玩乐'].map((slot, i) => ({ id: 'flyai-' + (100 + i), slot })) });
  });
  const result = await runAgent({ input: '杭州，12月25日入住，住1晚，每晚1500以内', messages: [],
    context: { tripMode: { mode: 'stay', manual: true } } },
    { ...config, flyai: { url: 'http://127.0.0.1:9876', secret: 'test' } }, undefined,
    { beforeModel: () => events.push('check'), onMetrics: (_, usage) => events.push(usage.total_tokens) });
  assert.deepEqual(events, ['check', 'pick_hotels', 140]);
  assert.equal(result.usage.total_tokens, 140);
  assert.equal(result.metrics.modelCalls, 1);
  assert.equal(result.stayPicks.length, 3);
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

test('简单单城游每收到一张完整的卡片就开始定位，一处只查一次，完成后才按原序交卡片', async t => {
  const config = { provider: 'bailian', fastModel: 'flash', key: 'test-key' };
  const input = '从杭州出发，在杭州玩两天，日子还没定，轻松一点，想打卡经典景点，帮我排个行程。';
  const items = [
    { name: '西湖', dayNumber: 1, period: 0, type: 'place' },
    { name: '湖滨午饭', dayNumber: 1, period: 1, type: 'food' },
    { name: '龙井村', dayNumber: 2, period: 0, type: 'place' },
    { name: '村里吃饭', dayNumber: 2, period: 1, type: 'food' },
  ];
  const notes = ['先沿着白堤走走，看看湖边的柳树。', '走累了就到湖滨找间小馆子尝尝杭帮菜。', '在茶园的小路上散散步，找个地方歇歇脚。', '在村里尝尝龙井虾仁，吃完就慢慢往回走。'];
  const draft = { items: items.map((item, index) => ({ ...item, time: notes[index] })), title: '在杭州慢慢逛', cityName: '杭州', dayCount: 2, intro: '两天各玩一片，想歇脚就停下来喝杯茶。', profileChanges: [] };
  const query = [], early = [];
  const calls = mockModel(t, { schedule: body => {
    if (!body.stream) return toolCall('submit_itinerary', draft);
    const source = JSON.stringify(draft);
    const firstStop = source.indexOf('},{') + 1;
    const split = source.lastIndexOf('},{') + 1;
    const chunk = args => 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [args] } }] }) + '\n\n';
    const start = chunk({ id: 'id', index: 0, function: { name: 'submit_itinerary', arguments: source.slice(0, firstStop) } });
    const more = chunk({ index: 0, function: { arguments: source.slice(firstStop, split) } });
    const end = chunk({ index: 0, function: { arguments: source.slice(split) } }) +
      'data: {"choices":[{"finish_reason":"tool_calls","delta":{}}]}\n\ndata: {"choices":[],"usage":{"total_tokens":42}}\n\ndata: [DONE]\n';
    return new Response(new ReadableStream({ async start(c) {
      const enc = new TextEncoder();
      c.enqueue(enc.encode(start));
      await new Promise(resolve => setImmediate(resolve));
      early.push(query.slice());
      c.enqueue(enc.encode(more));
      await new Promise(resolve => setImmediate(resolve));
      early.push(query.slice());
      c.enqueue(enc.encode(end));
      c.close();
    } }), { headers: { 'Content-Type': 'text/event-stream' } });
  } });
  const runner = () => runAgent({ input, messages: [], context: { proposalContractVersion: 1 } }, config, undefined, {
    loadTripHistory: () => assert.fail('直接排新行程不读旧行程'),
    searchPlaces: async (name, city) => { query.push(city + name); return []; },
  });
  const result = await runner();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.stream, true);
  const schema = calls[0].body.tools[0].function.parameters;
  assert.equal(schema.properties.notes, undefined);
  assert.ok(schema.properties.items.items.required.includes('time'));
  assert.deepEqual(early, [['杭州西湖'], ['杭州西湖', '杭州龙井村']]);
  assert.deepEqual(query, early.at(-1));
  assert.deepEqual(result.proposal.items.map(item => item.time), notes);
  assert.equal(result.usage.total_tokens, 42);
  assert.equal(result.model, 'flash');
  assert.equal(result.provider, '百炼');
  delete draft.items[1].time;
  await assert.rejects(runner(), { code: 'AGENT_INVALID_RESULT' });
  assert.equal(calls.length, 3, '两次都漏掉用餐说明就停止，不多花一次调用或把相邻说明串错');
  assert.equal(calls.at(-1).body.model, 'flash');
});

test('点名的景点被写成喝茶休息时仍能定位，不重复生成城市、天数和已有钟点的时段', async t => {
  const conf = { provider: 'bailian', fastModel: 'flash', key: 'test-key' };
  const items = [
    { name: '西湖', type: 'place', dayNumber: 1, startMinute: 570, durationMinutes: 120, time: '顺着白堤走到断桥边看看湖面。' },
    { name: '湖滨午饭', type: 'food', dayNumber: 1, startMinute: 720, durationMinutes: 70, time: '就近找家店尝尝杭帮菜。' },
    { name: '龙井村', type: 'rest', dayNumber: 2, startMinute: 900, durationMinutes: 90, time: '进村看看梯田再找个茶室喝茶。' },
    { name: '农家菜', type: 'food', dayNumber: 2, startMinute: 1080, durationMinutes: 60, time: '回去前先吃一顿农家菜。' },
  ];
  const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', {
    items, title: '在杭州喝茶看湖', intro: '留够坐下来喝茶的时间，玩累了就歇会儿。', profileChanges: [],
  }) });
  const visits = [];
  const run = (more = '') => runAgent({
    input: '从杭州出发，在杭州玩两天，日子还没定，轻松一点，想打卡西湖和龙井村，帮我排个行程。' + more,
    messages: [], context: { proposalContractVersion: 1 },
  }, conf, undefined, { searchPlaces: async (name, city) => {
    visits.push(name);
    return [{ id: 'id-' + name, name, city, lng: 120.13, lat: 30.25 }];
  } });
  const res = await run();
  assert.equal(calls.length, 1);
  const schema = calls[0].body.tools[0].function.parameters;
  const instructions = calls[0].body.messages[0].content;
  for (const name of ['西湖', '龙井村']) assert.ok(instructions.includes(name), '同一份点名列表交给排程和地图');
  assert.match(schema.properties.items.items.properties.name.description, /定位/);
  assert.equal(schema.properties.dayCount, undefined);
  assert.equal(schema.properties.cityName, undefined);
  assert.ok(!schema.properties.items.items.required.includes('period'));
  assert.equal(res.proposal.dayCount, 2);
  assert.equal(res.proposal.cityName, '杭州');
  assert.deepEqual(res.proposal.items.map(item => item.period), [0, 1, 1, 2]);
  assert.equal(res.proposal.items[2].type, 'place');
  assert.equal(res.proposal.items[2].location?.id, 'id-龙井村');
  assert.equal(visits.filter(name => name === '龙井村').length, 1);
  const rest = await run('在龙井村只想坐下来休息。');
  assert.equal(rest.proposal.items[2].type, 'rest');
  assert.equal(rest.proposal.items[2].location?.id, 'id-龙井村');
  items[2].type = 'food';
  items[2].time = '找家茶室坐下喝杯龙井，配些茶点，闻着茶香发发呆。';
  const tea = await run();
  assert.equal(tea.proposal.items[2].type, 'place');
  assert.equal(tea.proposal.items[2].location?.id, 'id-龙井村');
  assert.equal(tea.metrics.modelCalls, 1);
  items[2].time = '在村里的小馆子吃顿农家菜再喝杯茶。';
  const meal = await run('龙井村就去吃饭。');
  assert.equal(meal.proposal.items[2].type, 'food');
  assert.equal(meal.proposal.items[2].location?.id, 'id-龙井村');
  assert.equal(meal.proposal.items[1].location, undefined, '泛称的餐馆不能借用西湖的坐标');
});

test('普通行程的结构错误只用快速模型修一次，实质冲突仍需完整复核', async t => {
  const input = '从丽江出发，在丽江玩两天，日子还没定，轻松一点，想打卡两个古镇，帮我排个行程。';
  const conf = { provider: 'bailian', fastModel: 'flash', model: 'main', key: 'test-key' };
  const draft = { ...lijiangPlan, intro: '两个古镇各留一天，慢慢走不着急。' };
  const calls = mockModel(t, { schedule: (_body, count) => {
    if (count === 1) return json({ choices: [{ message: { tool_calls: [{
      id: 'bad-json', type: 'function', function: { name: 'submit_itinerary', arguments: '{"items":[{"dayNumber":1' },
    }] } }], usage: { total_tokens: 80 } });
    if (count === 3) return toolCall('submit_itinerary', { ...draft, items: draft.items.map((card, i) =>
      i === 2 ? { ...card, name: draft.items[0].name } : card) });
    return toolCall('submit_itinerary', draft);
  } });
  const run = () => runAgent({ input, messages: [], context: { proposalContractVersion: 1 } }, conf, undefined, { searchPlaces: async () => [] });
  const fixed = await run();
  assert.equal(fixed.metrics.scheduleRepair.code, 'INVALID_SCHEDULE_FORMAT');
  assert.equal(fixed.proposal.items.length, 4);
  assert.equal(fixed.usage.total_tokens, 220, '两次调用都要统计');
  assert.deepEqual(calls.map(c => c.body.model), ['flash', 'flash']);
  const replanned = await run();
  assert.equal(replanned.metrics.scheduleRepair.phase, 'destination');
  assert.equal(replanned.model, 'main');
  assert.deepEqual(replanned.metrics.modelRounds.map(call => call.model), ['flash', 'main']);
  assert.deepEqual(replanned.proposal.items.filter(i => i.type === 'place').map(i => i.name), ['丽江古城', '白沙古镇']);
  assert.deepEqual(calls.map(c => c.body.model), ['flash', 'flash', 'flash', 'main']);
});

test('团团不能把一趟的同行人换个名字存为长期习惯，同行人仍在这次的原话中', async t => {
  const profileStore = memoryProfile([
    { key: 'interests.parents_trip', category: 'interests', value: '常带爸妈出行', quote: '带爸妈去北京玩3天' },
  ]);
  const input = '从杭州出发，在杭州玩两天，日子还没定，轻松一点，想打卡经典景点，和朋友去，我平时不吃辣，帮我排个行程。';
  const draft = { ...hotelPlan('杭州', 2), profileChanges: [
    { action: 'set', key: 'interests.friends', value: '和朋友去', category: 'interests', quote: '和朋友去' },
    { action: 'set', key: 'food.spice', value: '不吃辣', category: 'food', quote: '我平时不吃辣' },
  ] };
  const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', draft), narrate: () => textReply('杭州这两天咱们慢慢逛。') });
  await runAgent({ input, messages: [], context: {} }, config, undefined, { profileStore });
  const request = JSON.parse(calls.find(call => call.stage === 'schedule').body.messages.at(-1).content);
  assert.match(request.userWords, /和朋友去/);
  assert.doesNotMatch(JSON.stringify(request), /爸妈/);
  assert.doesNotMatch(calls.find(call => call.stage === 'narrate').body.messages.at(-1).content, /爸妈/);
  const keys = (await profileStore.get()).entries.map(e => e.key);
  assert.ok(!keys.includes('interests.friends'));
  assert.ok(keys.includes('food.spice'));
  assert.ok(keys.includes('interests.parents_trip'));
});

test('普通行程和时间紧张的跨城行程按同城菜名配图，猜错的插画编号不影响生成草稿', async t => {
  const items = structuredClone(lijiangItems);
  items[1].name = '来一碗鸡豆凉粉';
  items[1].foodAssetId = 'food-dali-main';
  items[3].name = '大理酸辣鱼';
  items[3].foodAssetId = 'food-dali-main';
  const calls = mockModel(t, {
    schedule: () => toolCall('submit_itinerary', { ...lijiangPlan, items, intro: '两天分着逛，饿了就坐下来吃点东西。' }),
    narrate: () => textReply(goodNarration),
  });
  const result = await runAgent({ input: '从丽江出发，在丽江玩两天，日子还没定，轻松一点，想打卡两个古镇，帮我排个行程。', messages: [], context: {} },
    { ...config, fastModel: 'flash' });
  const [local, other] = result.proposal.items.filter(item => item.type === 'food');
  assert.equal(local.foodAssetId, 'food-lijiang-snack');
  assert.equal(other.foodAssetId, undefined);
  assert.equal(calls.filter(call => call.stage === 'schedule').length, 1);
  const tight = await runAgent({ ...lijiangRequest, input: '12月5号出发，轻松一点，想打卡两个古镇' }, { ...config, fastModel: 'flash' });
  assert.deepEqual(tight.proposal.items.filter(item => item.type === 'food').map(item => item.foodAssetId), ['food-lijiang-snack', undefined]);
  const schedules = calls.filter(call => call.stage === 'schedule');
  assert.equal(schedules.length, 2);
  assert.equal(schedules[0].body.tools.length, 1);
  assert.ok(schedules[1].body.tools.length > 1);
  for (const { body } of schedules) {
    assert.equal(body.tools[0].function.parameters.properties.items.items.properties.foodAssetId, undefined);
    assert.doesNotMatch(body.messages.at(-1).content, /foodAssetId/);
  }
});

test('查不到酒店设施时不承诺泳池或浴缸，不把其他酒店的会员待遇带到这家', async t => {
  const stayChoice = { name: '杭州湖畔酒店', city: '杭州', photos: [] };
  const profileStore = memoryProfile([{ key: 'loyalty.marriott', category: 'loyalty', value: '尊贵白金卡会员', quote: '我是万豪白金' }]);
  const plan = hotelPlan('杭州', 2);
  plan.items[0].name = stayChoice.name;
  plan.items.push(
    { dayNumber: 1, period: 2, type: 'rest', name: '泳池放空', time: '下楼去酒店泳池泡一会儿。' },
    { dayNumber: 1, period: 2, type: 'rest', name: '泡澡', time: '回房间用浴缸泡个热水澡。' },
    { dayNumber: 2, period: 0, type: 'rest', name: '会员延迟退房', time: '可以凭白金卡延迟退房。' },
  );
  const calls = mockModel(t, { schedule: () => toolCall('submit_itinerary', plan) });
  const result = await runAgent({ input: '在杭州，12月12日入住，住1晚，每晚1500以内，想泡澡看夜景，就住「杭州湖畔酒店」', messages: [],
    context: { tripMode: { mode: 'stay', manual: true }, stayChoice } }, { ...config, fastModel: 'test-fast' }, undefined, { profileStore });
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].body.messages.at(-1).content, /尊贵白金|loyalty\.marriott/);
  assert.match(result.reply, /泳池.{0,10}问问/);
  assert.match(result.reply, /问清楚.{0,16}有没有浴缸/);
  assert.doesNotMatch(result.reply, /白金卡|会员|泳池放空|用浴缸泡/);
  assert.doesNotMatch(JSON.stringify(result.proposal.items), /白金卡|泳池放空/);
});

function publicResults(rows) {
  return json({ output: [
    { type: 'web_search_call', action: { sources: rows.map(({ url }) => ({ url })) } },
    { type: 'message', content: [{ text: JSON.stringify(rows) }] },
  ], usage: { input_tokens: 32, output_tokens: 28, total_tokens: 60 } });
}

test('选酒店后只给排程本店设施，交付同名酒店出处，不能让模型把别家写进入住卡', async t => {
  const name = '杭州湖畔酒店';
  const stayChoice = { id: 'flyai-hotel', name, city: '杭州', priceLabel: '¥1200起', cost: 1200, photos: ['https://example.org/test.webp'] };
  const sources = [
    { title: '杭州湖畔酒店官网', url: 'https://example.org/hotel', snippet: '杭州湖畔酒店的设施与服务包含餐饮和室内泳池。' },
    { title: '杭州城中酒店官网', url: 'https://example.org/other', snippet: '杭州城中酒店的设施与服务包含餐饮和桑拿。' },
  ];
  const calls = mockModel(t, {
    search: () => publicResults(sources),
    schedule: (_body, count) => {
      const draft = hotelPlan('杭州', 2);
      draft.items[0].name = count === 1 ? '杭州城中酒店' : '入住' + name;
      return toolCall('submit_itinerary', draft);
    },
    narrate: () => textReply('第一天下午入住，第二天早餐后退房。'),
  });
  const result = await runAgent({ input: '在杭州，12月12日入住，住1晚，每晚1500以内，就住「杭州湖畔酒店」', messages: [],
    context: { tripMode: { mode: 'stay', manual: true }, stayChoice } }, { ...config, fastModel: 'test-fast', web: { key: 'test-hotel' } });
  const schedules = calls.filter(call => call.stage === 'schedule');
  assert.equal(schedules.length, 2);
  const { pack } = JSON.parse(schedules[0].body.messages.at(-1).content);
  assert.equal(pack.hotels.length, 1);
  assert.equal(pack.hotels[0].photo, undefined);
  assert.deepEqual(pack.hotelFacts, [{ title: sources[0].title, excerpt: sources[0].snippet }]);
  assert.equal(result.proposal.items[0].name, name);
  assert.deepEqual(result.evidence.sources.map(row => row.url), [sources[0].url]);
  assert.equal(result.usage.total_tokens, 60 + 2 * 140);
  assert.equal(result.metrics.replyCheck.source, 'cards');
  assert.match(result.reply, /飞猪查询时每晚 ¥1200起，还没预订/);
});

test('按口味排行程只生成一次，食物资料有出处，询问营业时间仍保留查证步骤', async t => {
  const source = { title: '杭州本地人推荐的美食老字号小吃', url: 'https://example.org/food', snippet: '杭州的当地美食有片儿川、龙井虾仁，老字号里能尝到。' };
  const draft = { items: [
    { name: '西湖', dayNumber: 1, period: 0, type: 'place', time: '先沿着白堤走走，看看湖边的柳树。' },
    { name: '片儿川', dayNumber: 1, period: 1, type: 'food', time: '走累了就找间小馆子吃碗片儿川。' },
    { name: '龙井村', dayNumber: 2, period: 0, type: 'place', time: '在茶园的小路上散散步，找个地方歇歇脚。' },
    { name: '村里吃饭', dayNumber: 2, period: 1, type: 'food', time: '尝尝龙井虾仁，吃完就慢慢往回走。' },
  ], title: '在杭州慢慢逛', cityName: '杭州', dayCount: 2, intro: '两天各玩一片，留够吃饭的时间。', profileChanges: [] };
  const calls = mockModel(t, {
    search: () => publicResults([source]),
    schedule: () => toolCall('submit_itinerary', draft),
    narrate: () => textReply('这两天可以慢慢逛。'),
  });
  const run = extra => runAgent({ input: '从杭州出发，在杭州玩两天，日子还没定，轻松一点，想吃美食和小吃，帮我排个行程。' + extra, messages: [],
    context: { proposalContractVersion: 1 } }, { ...config, fastModel: 'test-fast', web: { key: 'test-food' } });
  const meal = await run('');
  assert.deepEqual(calls.map(call => call.stage), ['schedule']);
  const body = calls[0].body;
  assert.equal(body.tools[0].function.parameters.properties.intercity, undefined);
  assert.equal(JSON.parse(body.messages.at(-1).content).pack.foodGuides[0].excerpt, source.snippet);
  assert.equal(meal.evidence.sources[0].url, source.url);
  assert.equal(meal.model, 'test-fast');
  assert.equal(meal.provider, 'DeepSeek');
  await run('核对营业时间。');
  assert.ok(calls.filter(call => call.stage === 'schedule').at(-1).body.tools.some(tool => tool.function.name === 'search_web'));
});
