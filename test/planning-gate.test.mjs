// The five trip essentials must be known before a new itinerary is drafted,
// and the model's reply is kept only when it agrees with the final cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planningBrief, briefProblems, normalizeBriefValue, conversationUserText } from '../lib/mango/planning-brief.mjs';
import { replyConflicts } from '../lib/mango/reply-check.mjs';
import { compileItineraryCreation, creationRequirements } from '../lib/mango/itinerary-creation.mjs';

const entry = (key, value, quote) => ({ key, value, quote, category: 'other' });
const full = [
  entry('trip.origin', '昆明', '我从昆明出发'),
  entry('trip.start_date', '2026-11-21', '下周六出发'),
  entry('trip.day_count', '2', '两天'),
  entry('trip.style', '自然风光', '喜欢自然风光'),
  entry('trip.intensity', '轻松', '轻松一点'),
];
const chat = '云南玩两天\n下周六出发\n喜欢自然风光，轻松一点\n我从昆明出发';

test('brief: an empty profile misses all five essentials', () => {
  const brief = planningBrief({ entries: [] }, '给我生成一个云南两天行程', '2026-11-12');
  assert.deepEqual(brief.missing, ['出发地', '出发日期', '天数', '旅行风格', '旅行强度']);
  assert.deepEqual(briefProblems(brief, { dayCount: 2 }), ['还缺少出发地、出发日期、天数、旅行风格、旅行强度']);
});

test('brief: complete when all five are saved and the per-trip ones were said in this chat', () => {
  const brief = planningBrief({ entries: full }, chat, '2026-11-12');
  assert.deepEqual(brief.missing, []);
  assert.equal(brief.dayCount, 2);
  assert.deepEqual(briefProblems(brief, { dayCount: 2, startDate: '2026-11-21' }), []);
  assert.equal(briefProblems(brief, { dayCount: 3 }).length, 1);
});

test('brief: origin carries over; date, days, style and intensity from an older chat must be asked again', () => {
  const brief = planningBrief({ entries: full }, '再帮我排一趟大理', '2026-11-12');
  assert.deepEqual(brief.missing, ['出发日期', '天数', '旅行风格', '旅行强度']);
  assert.equal(brief.origin, '昆明');
  assert.equal(brief.style, null);
  assert.equal(brief.intensity, null);
});

test('brief: a past start date is asked again', () => {
  const brief = planningBrief({ entries: full }, chat, '2026-12-01');
  assert.deepEqual(brief.missing, ['出发日期']);
});

test('brief values are normalized or rejected', () => {
  assert.equal(normalizeBriefValue('trip.origin', '昆明市').value, '昆明');
  assert.equal(normalizeBriefValue('trip.day_count', '2').value, '2');
  assert.ok(normalizeBriefValue('trip.day_count', '两天').error);
  assert.ok(normalizeBriefValue('trip.start_date', '2026-02-30').error);
  assert.ok(normalizeBriefValue('trip.intensity', '特种兵').error);
});

test('conversation text includes earlier user messages but not the assistant', () => {
  const text = conversationUserText([{ role: 'user', content: '我从昆明出发' }, { role: 'assistant', content: '两天' }], '轻松一点');
  assert.ok(text.includes('我从昆明出发') && text.includes('轻松一点') && !text.includes('两天'));
});

const place = (name, day, extra = {}) => ({ id: `p-${name}`, name, type: 'place', day, period: 0, time: '上午', cityName: '大理', ...extra });
function draft(items, input = '大理两天的行程') {
  return compileItineraryCreation({ title: '大理', city: '大理', cityName: '大理', dayCount: 2, startDate: '2026-11-21', items }, creationRequirements(input));
}

test('reply check: a reply that matches the cards has no conflicts', () => {
  const { proposal, creationSummary } = draft([place('洱海生态廊道', 0), place('喜洲古镇', 1)]);
  const reply = '两天一晚都在大理，节奏放轻松。第1天沿洱海生态廊道慢慢走，第2天去喜洲古镇。11月21日出发。';
  assert.deepEqual(replyConflicts(reply, proposal, creationSummary), []);
});

test('reply check: wrong length, wrong day, out-of-range date and booking claims are caught', () => {
  const { proposal, creationSummary } = draft([place('洱海生态廊道', 0), place('喜洲古镇', 1)]);
  const reply = '这份3天的行程第1天去喜洲古镇，第3天休息，11月25日返回，酒店已经订好。';
  const conflicts = replyConflicts(reply, proposal, creationSummary);
  assert.ok(conflicts.some(c => c.includes('3天')));
  assert.ok(conflicts.some(c => c.includes('喜洲古镇')));
  assert.ok(conflicts.some(c => c.includes('第3天')));
  assert.ok(conflicts.some(c => c.includes('11月25日')));
  assert.ok(conflicts.some(c => c.includes('订好')));
});

test('reply check: places moved to the stash and pushed-back times are caught', () => {
  const items = [
    place('洱海生态廊道', 0, { timing: { startMinute: 540, durationMinutes: 120 } }),
    place('崇圣寺三塔', 0, { timing: { startMinute: 600, durationMinutes: 60 } }),
    place('喜洲古镇', 1),
  ];
  const { proposal, creationSummary } = draft(items);
  assert.equal(creationSummary.timingReview.adjustments.length, 1);
  const conflicts = replyConflicts('第1天9:00去洱海生态廊道，10:00去崇圣寺三塔。', proposal, creationSummary);
  assert.ok(conflicts.some(c => c.includes('崇圣寺三塔') && c.includes('10:00')));

  const capped = draft([place('洱海生态廊道', 0), place('崇圣寺三塔', 0), place('喜洲古镇', 1)], '大理两天的行程，每天最多1个景点');
  assert.ok(replyConflicts('第1天去洱海生态廊道和崇圣寺三塔。', capped.proposal, capped.creationSummary).some(c => c.includes('备选')));
  assert.deepEqual(replyConflicts('第1天去洱海生态廊道，崇圣寺三塔放到备选。', capped.proposal, capped.creationSummary), []);
});

test('reply check: temperatures must come from the fetched forecast', () => {
  const { proposal, creationSummary } = draft([place('洱海生态廊道', 0), place('喜洲古镇', 1)]);
  const weather = [{ city: '大理', status: 'ok', days: [{ date: '2026-11-21', minC: 6, maxC: 18 }] }];
  assert.deepEqual(replyConflicts('第1天预报6—18℃，早晚带件外套。', proposal, creationSummary, weather), []);
  assert.equal(replyConflicts('第1天大概25度。', proposal, creationSummary, weather).length, 1);
});

test('new trip: only words said after the last draft count', async () => {
  const { userTextSinceLastDraft } = await import('../lib/mango/planning-brief.mjs');
  const messages = [
    { role: 'user', text: '下周六出发，两天' },
    { role: 'agent', text: '草稿好了', draftProposed: true },
    { role: 'user', text: '再排一趟丽江' },
  ];
  const text = userTextSinceLastDraft(messages, '轻松点');
  assert.ok(!text.includes('两天') && text.includes('再排一趟丽江') && text.includes('轻松点'));
  const brief = planningBrief({ entries: full }, text, '2026-11-12');
  assert.deepEqual(brief.missing, ['出发日期', '天数', '旅行风格', '旅行强度']);
  assert.equal(brief.origin, '昆明');
});

test('reply check: preserves model day-by-day explanations across closing paragraphs, origin references, and multi-day transitions', () => {
  const lijiang = compileItineraryCreation({
    title: '丽江', city: '丽江', cityName: '丽江', dayCount: 2, startDate: '2026-11-20',
    items: [
      { id: 'lj-1', name: '丽江古城', type: 'place', day: 0, period: 1, time: '下午慢走四方街', cityName: '丽江' },
      { id: 'lj-2', name: '玉龙雪山', type: 'place', day: 1, period: 0, time: '上午主景区与蓝月谷', cityName: '丽江' },
    ],
  }, creationRequirements('丽江两天的行程'));
  const lijiangReply = [
    '这版先把海拔低的排在前面适应，第二天再上山。',
    '第1天：下午进丽江古城，顺着四方街和水系慢慢逛，石板路走累了随时找茶馆坐。',
    '第2天：早上从丽江古城出发去玉龙雪山，海拔比前一天在丽江古城高不少，顺道逛蓝月谷；要是怕高反也可以换成玉女湖。',
    '住处建议留在丽江古城外围安静客栈，上下车不用拖箱子走石板路。觉得顺眼点下面确认保存就行。',
  ].join('\n\n');
  assert.deepEqual(replyConflicts(lijiangReply, lijiang.proposal, lijiang.creationSummary), []);

  const chengdu = compileItineraryCreation({
    title: '成都', city: '成都', cityName: '成都', dayCount: 3, startDate: '2026-11-20',
    items: [
      { id: 'cd-0', name: '抵达成都休息', type: 'rest', day: 0, period: 2, time: '傍晚安顿', cityName: '成都' },
      { id: 'cd-1', name: '成都大熊猫繁育研究基地', type: 'place', day: 1, period: 0, time: '上午看熊猫', cityName: '成都' },
      { id: 'cd-2', name: '人民公园', type: 'place', day: 1, period: 1, time: '下午喝盖碗茶', cityName: '成都' },
      { id: 'cd-3', name: '成都博物馆', type: 'place', day: 2, period: 0, time: '上午看展', cityName: '成都' },
    ],
  }, creationRequirements('成都三天的行程'));
  const chengduReply = '第一天下午刚到成都先回酒店歇口气，不硬塞景点；后面两天再慢慢逛成都大熊猫繁育研究基地、人民公园和成都博物馆。\n\n第二天上午去成都大熊猫繁育研究基地，下午去人民公园喝茶；最后一天上午逛成都博物馆，室内有座位不累。';
  assert.deepEqual(replyConflicts(chengduReply, chengdu.proposal, chengdu.creationSummary), []);
});

test('日历卡发来的话由代码直接读出；日子没定、大概时间都算说清了', async () => {
  const { extractSpokenBrief, roughTripDate } = await import('../lib/mango/planning-brief.mjs');
  const picked = extractSpokenBrief('12月12日出发，玩7天', '2026-12-02');
  assert.equal(picked.startDate, '2026-12-12');
  assert.equal(picked.dayCount, 7);
  assert.equal(extractSpokenBrief('日子还没定，先按7天排', '2026-12-02').dayCount, 7);
  assert.deepEqual(roughTripDate('日子还没定，先按7天排'), { roughDate: null });
  assert.deepEqual(roughTripDate('先不定日期，一共走7天或以上吧'), { roughDate: null });
  assert.deepEqual(roughTripDate('12月中旬吧。不要太早起'), { roughDate: '12月中旬' });
  assert.deepEqual(roughTripDate('元旦前后去厦门'), { roughDate: '元旦前后' });
  assert.deepEqual(roughTripDate('下个月去成都'), { roughDate: '下个月' });
  assert.equal(roughTripDate('去大理玩5天，走走停停'), null);
});

test('没定出发日的行程不贴眼下几天的天气预报', async () => {
  const { creationChangeNotes } = await import('../lib/mango/itinerary-creation.mjs');
  const weather = [{ city: '成都', status: 'ok', days: [{ date: '2026-12-02', desc: 'Haze', minC: 11, maxC: 20 }] }];
  const summary = { startDate: null, dayCount: 5, unlocatedPlaces: [], deferredItems: [], addedSlots: [], timingReview: { adjustments: [], conflicts: [] } };
  assert.doesNotMatch(String(creationChangeNotes(summary, weather, [], '第1天', null) || ''), /天气预报/);
});
