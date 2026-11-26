import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assessPreTripFeasibility,
  computeDailyPaceCap,
  parsePlaceDurationHours,
  orderDayPlacesByCoords,
  reviewDraftFeasibility,
  alreadyMentionsDeferred,
} from '../lib/mango/trip-feasibility.mjs';
import { compileItineraryCreation, creationRequirements, creationChangeNotes } from '../lib/mango/itinerary-creation.mjs';
import { attachIntercityLegs, normalizeLeg } from '../lib/mango/intercity.mjs';
import { replyConflicts } from '../lib/mango/reply-check.mjs';
import { conversationInstructions, wantsTripEssentialsPrompt } from '../lib/mango/agent.mjs';
import { SCHEDULE_INSTRUCTIONS } from '../lib/mango/trip-pipeline.mjs';
import { planningBrief } from '../lib/mango/planning-brief.mjs';

test('1.广州→北京 1 天 + 轻松: pre-check is infeasible with numbers and 3 options', () => {
  const pre = assessPreTripFeasibility({
    userText: '一天广州北京游，轻松一点',
  });
  assert.ok(pre);
  assert.equal(pre.status, 'infeasible');
  assert.equal(pre.origin, '广州');
  assert.equal(pre.destination, '北京');
  assert.equal(pre.dayCount, 1);
  assert.equal(pre.intensity, '轻松');
  assert.ok(pre.totalAvailableHours <= 2, `expected <= 2h available, got ${pre.totalAvailableHours}`);
  assert.equal(pre.suggestedOptions.length, 3);

});

test('2.广州→丽江 2 天 1 夜 + 轻松: pre-check is tight/feasible, and post-check caps every day within limit', () => {
  const pre = assessPreTripFeasibility({
    origin: '广州',
    destination: '丽江',
    dayCount: 2,
    intensity: '轻松',
    userText: '丽江两天一夜，轻松一点',
  });
  assert.ok(['tight', 'feasible'].includes(pre.status));
  assert.equal(pre.status, 'tight');

  const sources = new Map([['s-fly', { id: 's-fly', url: 'https://fliggy.com/1', queriedAt: '2026-11-18', excerpt: 'CZ3423 / CZ6604' }]]);
  const base = compileItineraryCreation({
    title: '丽江2天1晚',
    city: '丽江',
    cityName: '丽江',
    dayCount: 2,
    startDate: '2026-12-05',
    items: [
      { id: 'd1-a', name: '丽江三义国际机场', type: 'arrive', day: 0, period: 1, time: '14:00 落地', cityName: '丽江' },
      { id: 'd1-p1', name: '丽江古城', type: 'place', day: 0, period: 1, time: '下午逛', cityName: '丽江', planning: { visit: { typicalHours: 2 } } },
      { id: 'd1-p2', name: '黑龙潭公园', type: 'place', day: 0, period: 2, time: '傍晚逛', cityName: '丽江', planning: { visit: { typicalHours: 2 } } },
      { id: 'd1-p3', name: '束河古镇', type: 'place', day: 0, period: 2, time: '晚上逛', cityName: '丽江', planning: { visit: { typicalHours: 2.5 } } },
      { id: 'd2-p1', name: '白沙古镇', type: 'place', day: 1, period: 0, time: '上午逛', cityName: '丽江', planning: { visit: { typicalHours: 2.5 } } },
      { id: 'd2-p2', name: '玉龙雪山', type: 'place', day: 1, period: 1, time: '下午逛', cityName: '丽江', planning: { visit: { typicalHours: 6 } } },
      { id: 'd2-l', name: '丽江三义国际机场', type: 'leave', day: 1, period: 2, time: '18:00 起飞', cityName: '丽江' },
    ],
  }, creationRequirements('丽江两天的行程'));

  const withLegs = attachIntercityLegs(base.proposal, {
    origin: '广州',
    legs: [
      normalizeLeg({ direction: 'outbound', mode: 'flight', fromName: '广州白云国际机场', toName: '丽江三义国际机场', departure: '11:00', arrival: '14:00', durationMinutes: 180, sourceIds: ['s-fly'] }, sources),
      normalizeLeg({ direction: 'return', mode: 'flight', fromName: '丽江三义国际机场', toName: '广州白云国际机场', departure: '18:00', arrival: '20:50', durationMinutes: 170, sourceIds: ['s-fly'] }, sources),
    ],
    sources,
  });

  const reviewed = reviewDraftFeasibility(withLegs.proposal, base.creationSummary, {
    origin: '广州',
    brief: { origin: '广州', intensity: '轻松', dayCount: 2 },
    userText: '丽江两天一夜，轻松一点',
  });

  for (const dayReport of reviewed.creationSummary.feasibility.days) {
    assert.ok(
      dayReport.scheduledHours <= dayReport.capHours + 0.1,
      `Day ${dayReport.dayNumber} scheduledHours (${dayReport.scheduledHours}) exceeded cap (${dayReport.capHours})`,
    );
  }
  assert.ok(reviewed.proposal.extras.stash.some(i => i.name === '玉龙雪山'));
});

test('3.题4 (广州出发、丽江 3 天、带爸妈、怕高反、轻松、12/5 出发): pace ×0.8=4h, Day 3 cannot hold Yulong Snow Mountain + afternoon flight', () => {
  const pace = computeDailyPaceCap({
    intensity: '轻松',
    userText: '带爸妈去丽江3天，怕高反，12月5号出发，轻松一点慢慢逛',
  });
  assert.equal(pace.baseHours, 5);
  assert.equal(pace.companionMultiplier, 0.8);
  assert.equal(pace.dailyPaceCapHours, 4);

  const sources = new Map([['s-fly', { id: 's-fly', url: 'https://fliggy.com/1', queriedAt: '2026-11-18', excerpt: 'flights' }]]);
  const base = compileItineraryCreation({
    title: '带爸妈丽江3日',
    city: '丽江',
    cityName: '丽江',
    dayCount: 3,
    startDate: '2026-12-05',
    items: [
      { id: 'd1-a', name: '丽江三义国际机场', type: 'arrive', day: 0, period: 1, time: '17:00 落地', cityName: '丽江' },
      { id: 'd1-r', name: '到古城客栈安顿', type: 'rest', day: 0, period: 2, time: '傍晚休整', cityName: '丽江' },
      { id: 'd2-p1', name: '白沙古镇', type: 'place', day: 1, period: 0, time: '上午逛古镇', cityName: '丽江', planning: { visit: { typicalHours: 2.5 } } },
      { id: 'd2-p2', name: '束河古镇', type: 'place', day: 1, period: 1, time: '下午逛古镇', cityName: '丽江', planning: { visit: { typicalHours: 2 } } },
      { id: 'd3-p1', name: '玉龙雪山', type: 'place', day: 2, period: 0, time: '上午上山', cityName: '丽江', planning: { visit: { minHours: 4, typicalHours: 6, maxHours: 8 } } },
      { id: 'd3-p2', name: '黑龙潭公园', type: 'place', day: 2, period: 1, time: '下午逛公园', cityName: '丽江', planning: { visit: { typicalHours: 1.5 } } },
      { id: 'd3-l', name: '丽江三义国际机场', type: 'leave', day: 2, period: 1, time: '15:30 起飞', cityName: '丽江' },
    ],
  }, creationRequirements('丽江3天的行程'));

  const withLegs = attachIntercityLegs(base.proposal, {
    origin: '广州',
    legs: [
      normalizeLeg({ direction: 'outbound', mode: 'flight', fromName: '广州白云国际机场', toName: '丽江三义国际机场', departure: '14:00', arrival: '17:00', durationMinutes: 180, sourceIds: ['s-fly'] }, sources),
      normalizeLeg({ direction: 'return', mode: 'flight', fromName: '丽江三义国际机场', toName: '广州白云国际机场', departure: '15:30', arrival: '18:15', durationMinutes: 165, sourceIds: ['s-fly'] }, sources),
    ],
    sources,
  });

  const accessByItemId = new Map([['d3-p1', { baseName: '丽江古城四方街', driveMinutes: 62 }]]);
  const reviewed = reviewDraftFeasibility(withLegs.proposal, base.creationSummary, {
    origin: '广州',
    brief: { origin: '广州', intensity: '轻松', dayCount: 3, startDate: '2026-12-05' },
    userText: '带爸妈去丽江3天，怕高反，12月5号出发，轻松一点慢慢逛',
    accessByItemId,
  });

  const day3Places = reviewed.proposal.items.filter(i => i.day === 2 && i.type === 'place').map(i => i.name);
  assert.ok(!day3Places.includes('玉龙雪山'), 'Day 3 with 15:30 return flight must NOT retain 6h Yulong Snow Mountain');
  assert.ok(reviewed.proposal.extras.stash.some(i => i.name === '玉龙雪山'), 'Evicted Yulong Snow Mountain must be in stash');
  assert.ok(reviewed.creationSummary.deferredItems.some(i => i.name === '玉龙雪山' && i.dayNumber === 3));
});

test('4.City with zero duration/geo data falls back to 2h + 0.5h estimates, marks estimated, and never throws', () => {
  const dur = parsePlaceDurationHours({ name: '冷门无资料老街' });
  assert.equal(dur.hours, 2);
  assert.equal(dur.estimated, true);

  const base = compileItineraryCreation({
    title: '柳州两日漫步',
    city: '柳州',
    cityName: '柳州',
    dayCount: 2,
    startDate: '2026-12-10',
    items: [
      { id: 'lz-1', name: '柳侯公园', type: 'place', day: 0, period: 0, time: '上午散步', cityName: '柳州' },
      { id: 'lz-2', name: '龙潭公园', type: 'place', day: 0, period: 1, time: '下午看山水', cityName: '柳州' },
      { id: 'lz-3', name: '窑埠古镇', type: 'place', day: 1, period: 1, time: '下午闲逛', cityName: '柳州' },
    ],
  }, creationRequirements('柳州两天的行程'));

  const reviewed = reviewDraftFeasibility(base.proposal, base.creationSummary, {
    origin: '南宁',
    brief: { origin: '南宁', intensity: '轻松', dayCount: 2, startDate: '2026-12-10' },
    userText: '从南宁去柳州玩两天，轻松点',
  });

  assert.ok(reviewed.creationSummary.feasibility);
  assert.ok(reviewed.creationSummary.feasibility.estimatedItems.length > 0, 'must flag estimated durations');
  assert.ok(reviewed.creationSummary.feasibility.estimatedItems.some(s => s.includes('估算')));
  assert.equal(reviewed.creationSummary.feasibility.days[0].hasEstimates, true);
});

test('5.Coordinate loop ordering sorts multi-stop day to shortest route, and preserves order when user specified it', () => {
  // Hotel at 丽江古城 (100.233, 26.872):
  // Bad zigzag order: 白沙古镇 (far north 26.956) -> 黑龙潭 (near古城 26.888) -> 束河古镇 (middle 26.920)
  // Optimal loop from 古城: 黑龙潭 -> 束河古镇 -> 白沙古镇 (or reverse), NOT jumping north-south-middle!
  const zigzag = [
    { id: 'p-baisha', name: '白沙古镇', type: 'place', day: 0, period: 0, geo: { lng: 100.218, lat: 26.956 } },
    { id: 'p-heilong', name: '黑龙潭公园', type: 'place', day: 0, period: 1, geo: { lng: 100.233, lat: 26.888 } },
    { id: 'p-shuhe', name: '束河古镇', type: 'place', day: 0, period: 2, geo: { lng: 100.205, lat: 26.920 } },
  ];
  const baseCoord = [100.235, 26.872];
  const ordered = orderDayPlacesByCoords(zigzag, { startCoord: baseCoord, endCoord: baseCoord });
  assert.equal(ordered.reordered, true);
  // 白沙古镇 (farthest north) must be adjacent to 束河古镇 (middle), never separated by 黑龙潭!
  const names = ordered.places.map(p => p.name);
  assert.ok(Math.abs(names.indexOf('白沙古镇') - names.indexOf('束河古镇')) === 1, `expected contiguous north loop, got ${names.join(' -> ')}`);

  // When user explicitly specifies order ("先去白沙古镇再去黑龙潭公园"), reviewDraftFeasibility keeps it untouched
  const base = compileItineraryCreation({
    title: '丽江一日',
    city: '丽江',
    cityName: '丽江',
    dayCount: 1,
    startDate: '2026-12-06',
    items: zigzag,
  }, creationRequirements('丽江一天的行程'));
  const kept = reviewDraftFeasibility(base.proposal, base.creationSummary, {
    brief: { intensity: '紧凑', dayCount: 1 },
    userText: '先去白沙古镇再去黑龙潭公园，接着逛束河古镇',
  });
  assert.deepEqual(kept.proposal.items.map(i => i.name), ['白沙古镇', '黑龙潭公园', '束河古镇']);
  assert.equal(kept.creationSummary.feasibility.reorderedDays.length, 0);
});

test('6.Section 6 fixes: early flight vs wake_time warning, return airport type=leave, no work assumption prompt, and no duplicate deferred note', () => {
  // 6.3 Prompt includes rule against inventing work/schedule assumptions
  assert.match(conversationInstructions, /不耽误第二天上班/);
  assert.match(SCHEDULE_INSTRUCTIONS, /feasibility/);

  // 6.2 Return airport card mistakenly typed as 'arrive' is normalized to 'leave'
  const sources = new Map([['s1', { id: 's1', url: 'https://fliggy.com/f', queriedAt: '2026-11-18', excerpt: 'CZ6604' }]]);
  const rawTrip = {
    title: '丽江3日',
    city: '丽江',
    cityName: '丽江',
    dayCount: 3,
    startDate: '2026-12-05',
    items: [
      { id: 'out-1', name: '广州白云国际机场', type: 'leave', day: 0, period: 1, cityName: '广州' },
      { id: 'out-2', name: '丽江三义国际机场', type: 'arrive', day: 0, period: 1, cityName: '丽江' },
      { id: 'p-1', name: '丽江古城', type: 'place', day: 1, period: 0, cityName: '丽江', time: '上午逛' },
      // Model bug from abc6d3a6: return departure airport marked as 'arrive' with 135m duration
      { id: 'ret-1', name: '丽江三义国际机场', type: 'arrive', day: 2, period: 0, cityName: '丽江', time: '8:30 从古城出发，10:45 起飞', timing: { startMinute: 510, durationMinutes: 135, locked: false } },
      { id: 'ret-2', name: '广州白云国际机场', type: 'arrive', day: 2, period: 1, cityName: '广州', time: '13:05 落地广州' },
    ],
  };
  const { proposal: withLegs } = attachIntercityLegs(rawTrip, {
    origin: '广州',
    legs: [
      normalizeLeg({ direction: 'outbound', mode: 'flight', fromName: '广州白云国际机场', toName: '丽江三义国际机场', departure: '14:00', arrival: '17:00', durationMinutes: 180, sourceIds: ['s1'] }, sources),
      normalizeLeg({ direction: 'return', mode: 'flight', fromName: '丽江三义国际机场', toName: '广州白云国际机场', departure: '10:45', arrival: '13:05', durationMinutes: 140, sourceIds: ['s1'] }, sources),
    ],
    sources,
  });
  const returnAirportCard = withLegs.items.find(i => i.id === 'ret-1');
  assert.equal(returnAirportCard.type, 'leave', 'return departure airport card must be normalized to leave');
  assert.equal(returnAirportCard.timing.durationMinutes, 0);

  // 6.1 User with schedule.wake_time ("不爱早起，早上起不来") + 10:45 return flight -> earlyDepartureWarning + conflict if reply promises "三天都十点以后出门"
  const baseSummary = {
    dayCount: 3,
    startDate: '2026-12-05',
    nightsBetweenDays: 2,
    nightsByCity: { 丽江: 2 },
    unknownNights: 0,
    days: [{ dayNumber: 1, cities: [] }, { dayNumber: 2, cities: ['丽江'] }, { dayNumber: 3, cities: [] }],
    addedSlots: [],
    deferredItems: [{ itemId: 'p-blue', dayNumber: 2, name: '蓝月谷' }],
    timingReview: { adjustments: [], conflicts: [] },
    unlocatedPlaces: [],
  };
  const reviewed = reviewDraftFeasibility(withLegs, baseSummary, {
    origin: '广州',
    brief: { origin: '广州', intensity: '轻松', dayCount: 3, startDate: '2026-12-05' },
    travelerProfile: {
      entries: [{ key: 'schedule.wake_time', category: 'schedule', value: '不爱早起，早上起不来', quote: '早上也起不来' }],
    },
    userText: '12月5号出发，轻松一点慢慢逛',
  });
  assert.equal(reviewed.creationSummary.feasibility.earlyDepartureWarnings.length, 1);
  assert.match(reviewed.creationSummary.feasibility.earlyDepartureWarnings[0].message, /10:45.*08:15.*10:00.*建议改选下午或傍晚/);

  const contradictoryReply = '记得你早上起不来，所以这三天都从十点以后出门。第2天逛丽江古城，蓝月谷我放到备选区了。第3天10:45那班飞机回广州，八点半从古城出发。';
  const conflicts = replyConflicts(contradictoryReply, reviewed.proposal, reviewed.creationSummary, []);
  assert.ok(conflicts.some(c => c.includes('10:45') && c.includes('十点后出门')), `expected early flight contradiction to be flagged, got: ${JSON.stringify(conflicts)}`);

  const honestReply = '知道你早上起不来，前两天都安排在十点以后再出门；蓝月谷我放到备选区了。不过第3天目前查到的10:45早班机八点多就得早起动身，不想早起的话建议改选下午的航班。';
  assert.deepEqual(replyConflicts(honestReply, reviewed.proposal, reviewed.creationSummary, []), []);

  // 6.4 Model reply already mentioned 蓝月谷 in 备选区 -> creationChangeNotes does NOT duplicate it!
  assert.equal(alreadyMentionsDeferred(honestReply, '蓝月谷'), true);
  const appendedNotes = creationChangeNotes(reviewed.creationSummary, [], [], honestReply);
  assert.doesNotMatch(appendedNotes, /蓝月谷.*备选/, 'must not duplicate deferred explanation when model already mentioned it');

  // Deferred item explained in one sentence + referenced in non-bullet prose does not false-positive,
  // while listing it as a scheduled stop bullet still conflicts.
  const multiSentenceDeferred = '第2天\n上午\n· 丽江古城｜慢慢逛老街，要是状态好下午再去蓝月谷那边瞅一眼。\n蓝月谷我先移入备选区，不排进当天硬赶。';
  assert.deepEqual(replyConflicts(multiSentenceDeferred, reviewed.proposal, reviewed.creationSummary, []), []);
  const bulletDeferred = '第2天\n下午\n· 蓝月谷｜水色很漂亮。\n蓝月谷我也放到备选区了。';
  assert.ok(replyConflicts(bulletDeferred, reviewed.proposal, reviewed.creationSummary, []).some(c => c.includes('蓝月谷')));

  // Weather forecast horizon dates (e.g. "目前天气预报只到11月29日") are not treated as out-of-range trip day markers
  const weatherCutoffReply = '第2天逛丽江古城，蓝月谷放到备选区。目前天气预报只看到11月29日，12月5日出发前几天再看一眼。';
  assert.deepEqual(replyConflicts(weatherCutoffReply, reviewed.proposal, reviewed.creationSummary, []), []);

  // Visitor center + sub-spots inside a macro scenic area do not double-count the 6h park duration or evict the sole real spot
  assert.equal(parsePlaceDurationHours({ name: '玉龙雪山新游客服务中心', planning: { visit: { typicalHours: 6 } } }).hours, 0.5);
  assert.equal(
    parsePlaceDurationHours({
      name: '玉龙雪山国家级风景名胜区蓝月谷',
      evidence: { facts: [{ text: '丽江市玉龙雪山景区 · 建议停留（编辑建议）：建议留一日。' }] },
    }).hours,
    2,
  );
});

test('8.G2b-FIX #1 & #2: Q&A and infeasible requests are not routed into filling the 5 essentials, and the brief infers stated dayCount/date', () => {
  // #1a Pure Q&A prompts do not get the missing-essentials system prompt
  assert.equal(wantsTripEssentialsPrompt({ input: '昆明石林半天够吗，要走多少路', newTripText: '昆明石林半天够吗，要走多少路' }), false);
  assert.equal(wantsTripEssentialsPrompt({ input: '带老人去故宫怎么走', newTripText: '带老人去故宫怎么走' }), false);
  assert.equal(wantsTripEssentialsPrompt({ input: '11月去香格里拉，普达措值得去吗，要准备什么', newTripText: '11月去香格里拉，普达措值得去吗，要准备什么' }), false);
  assert.equal(wantsTripEssentialsPrompt({ input: '一天广州北京游，轻松一点', newTripText: '一天广州北京游，轻松一点', feasibilityStatus: 'infeasible' }), false);
  // Explicit trip planning prompts DO get the essentials prompt
  assert.equal(wantsTripEssentialsPrompt({ input: '丽江玩两天怎么安排', newTripText: '丽江玩两天怎么安排' }), true);
  assert.equal(wantsTripEssentialsPrompt({ input: '丽江两天一夜', newTripText: '丽江两天一夜' }), true);

  const storedProfile = { entries: [{ key: 'trip.origin', value: '广州', quote: '广州出发', category: 'transport' }] };
  const inferred = planningBrief(storedProfile, '丽江玩两天怎么安排\n12月5号出发，就我一个人，冲着雪山和古城打卡，适中节奏', '2026-11-18', { inferFromText: true });
  assert.equal(inferred.dayCount, 2);
  assert.equal(inferred.startDate, '2026-12-05');
  assert.ok(!inferred.missing.includes('天数'));
  assert.ok(!inferred.missing.includes('出发日期'));
});

test('9.G2b-FIX #3 & #4: same place appearing twice on the same day (题4 shape) is merged and never deferred, and deferred short-name/alias dedup works', () => {
  // #3 Exact 题4 (2a8a2bb8) Day 2 shape: morning 丽江古城 + lunch/nap + evening 丽江古城
  const base = compileItineraryCreation({
    title: '丽江陪爸妈3日',
    city: '丽江',
    cityName: '丽江',
    dayCount: 3,
    startDate: '2026-12-05',
    items: [
      { id: 'd1-r', name: '古城客栈休息', type: 'rest', day: 0, period: 2, time: '早点休息', cityName: '丽江' },
      {
        id: 'd2-p1', name: '丽江古城', type: 'place', day: 1, period: 0,
        time: '10:30 从南门进慢慢走', cityName: '丽江',
        location: { id: 'B0378008PR', name: '丽江古城', lng: 100.233, lat: 26.872 },
        planning: { visit: { minHours: 2, typicalHours: 3, maxHours: 4 } },
      },
      { id: 'd2-f', name: '忠义市场吃小吃', type: 'food', day: 1, period: 1, time: '中午吃鸡豆凉粉', cityName: '丽江' },
      { id: 'd2-nap', name: '回客栈午休', type: 'rest', day: 1, period: 1, time: '下午睡一觉', cityName: '丽江' },
      {
        id: 'd2-p2', name: '丽江古城', type: 'place', day: 1, period: 2,
        time: '傍晚4点再出来看华灯初上', cityName: '丽江',
        location: { id: 'B0378008PR', name: '丽江古城', lng: 100.233, lat: 26.872 },
        planning: { visit: { minHours: 2, typicalHours: 3, maxHours: 4 } },
      },
      { id: 'd3-p1', name: '蓝月谷', type: 'place', day: 2, period: 0, time: '上午走平缓栈道', cityName: '丽江', location: { id: 'B0378157WA', name: '蓝月谷', lng: 100.26, lat: 27.12 } },
    ],
  }, creationRequirements('丽江3天的行程'));

  const reviewed = reviewDraftFeasibility(base.proposal, base.creationSummary, {
    origin: '广州',
    brief: { origin: '广州', intensity: '轻松', dayCount: 3, startDate: '2026-12-05' },
    userText: '带爸妈去丽江3天，怕高反，12月5号出发，轻松一点',
  });

  const day2Places = reviewed.proposal.items.filter(i => i.day === 1 && i.type === 'place');
  assert.equal(day2Places.length, 2, 'both morning and evening 丽江古城 entries stay on Day 2');
  assert.equal(reviewed.creationSummary.feasibility.days[1].visitHours, 3, 'same-day repeat of 丽江古城 is counted once (3h), not 6h');
  assert.equal(reviewed.creationSummary.deferredItems.length, 0, '丽江古城 must NOT be in deferredItems');
  assert.equal(reviewed.proposal.extras?.stash?.length || 0, 0, '丽江古城 must NOT be in stash');
  const notes = creationChangeNotes(reviewed.creationSummary, [], [], '第2天上午和傍晚分两段逛丽江古城。', reviewed.proposal);
  assert.doesNotMatch(notes, /丽江古城.*备选/);

  // #4 Exact 题1 (0460f656) short-name & alias deduplication for deferred items
  const t1Proposal = {
    title: '丽江两日',
    city: '丽江',
    cityName: '丽江',
    dayCount: 2,
    startDate: '2026-12-05',
    items: [
      { id: 't1-d1', name: '丽江古城', type: 'place', day: 0, period: 1, cityName: '丽江', time: '下午逛古城' },
      { id: 't1-d2', name: '冰川公园', type: 'place', day: 1, period: 0, cityName: '丽江', time: '上午上索道' },
    ],
  };
  const fullNameItem = { itemId: 'st-1', dayNumber: 2, name: '玉龙雪山国家级风景名胜区蓝月谷', aliases: ['白水河'] };
  const modelSaidShort = '第2天上午去冰川公园。蓝月谷和白沙古镇我放到备选区了，这版时间紧。';
  assert.equal(alreadyMentionsDeferred(modelSaidShort, fullNameItem), true, 'short name 蓝月谷 must match full name 玉龙雪山国家级风景名胜区蓝月谷');
  assert.equal(alreadyMentionsDeferred('白水河我先移入备选区了。', fullNameItem), true, 'alias 白水河 must match');

  const summaryWithFullDeferred = {
    dayCount: 2,
    startDate: '2026-12-05',
    nightsBetweenDays: 1,
    nightsByCity: { 丽江: 1 },
    unknownNights: 0,
    days: [{ dayNumber: 1, cities: ['丽江'] }, { dayNumber: 2, cities: ['丽江'] }],
    addedSlots: [],
    deferredItems: [fullNameItem],
    timingReview: { adjustments: [], conflicts: [] },
    unlocatedPlaces: [],
  };
  const dedupedNotes = creationChangeNotes(summaryWithFullDeferred, [], [], modelSaidShort, t1Proposal);
  assert.doesNotMatch(dedupedNotes, /蓝月谷/, 'must not append duplicate 蓝月谷 deferred note when model already mentioned short name');
  assert.deepEqual(replyConflicts(modelSaidShort, t1Proposal, summaryWithFullDeferred, []), []);

  // Conversely, if model lists short name 蓝月谷 as a scheduled stop bullet without deferred explanation, replyConflicts catches it
  const scheduledShortReply = '第2天 · 12月6日\n下午\n· 蓝月谷｜沿湖边走一圈。';
  assert.ok(replyConflicts(scheduledShortReply, t1Proposal, summaryWithFullDeferred, []).some(c => c.includes('蓝月谷')));
});

test('FIX2-A: which places stay on a tight day does not depend on their order, and a day is never emptied while one place fits', () => {
  const place = (id, name, hours, period, extra = {}) => ({
    id, name, type: 'place', day: 1, period, cityName: '丽江',
    ...(hours ? { planning: { visit: { typicalHours: hours, minHours: hours - 1, maxHours: hours + 1 } } } : {}),
    ...extra,
  });
  const run = (order, userText) => {
    const pool = {
      gucheng: place('p-gc', '丽江古城', 3, 0),
      lanyue: place('p-ly', '玉龙雪山国家级风景名胜区蓝月谷', null, 1),
      xueshan: place('p-xs', '玉龙雪山', 6, 1),
    };
    const proposal = {
      cityName: '丽江', city: '丽江', startDate: '2026-12-05', dayCount: 2,
      items: [
        { id: 'l1', type: 'leave', day: 0, period: 2, name: '广州白云国际机场', cityName: '广州', time: '21:45 起飞' },
        { id: 'a1', type: 'arrive', day: 0, period: 2, name: '丽江三义国际机场', cityName: '丽江', time: '次日 00:30 落地' },
        ...order.map(key => pool[key]),
        { id: 'l2', type: 'leave', day: 1, period: 2, name: '丽江三义国际机场', cityName: '丽江', time: '19:40 起飞', timing: { startMinute: 19 * 60 + 40 } },
        { id: 'a2', type: 'arrive', day: 1, period: 2, name: '白云国际机场', cityName: '广州', time: '22:15 到达' },
      ],
      extras: { schemaVersion: 1, stash: [] },
    };
    const summary = { deferredItems: [], days: [], unlocatedPlaces: [], checkedRequirements: { maxPlacesPerDay: null, restDays: [] }, timingReview: { adjustments: [], conflicts: [] }, addedSlots: [] };
    const out = reviewDraftFeasibility(proposal, summary, { origin: '广州', brief: { intensity: '适中', origin: '广州' }, userText });
    return out.proposal.items.filter(i => i.day === 1 && i.type === 'place').map(i => i.name).sort();
  };
  const text = '丽江玩两天，12月5号出发，就我一个人，冲着雪山和古城打卡，适中节奏';
  const a = run(['gucheng', 'lanyue', 'xueshan'], text);
  const b = run(['xueshan', 'lanyue', 'gucheng'], text);
  assert.deepEqual(a, b, 'same places stay whatever the order');
  assert.ok(a.includes('丽江古城'), 'the 3h old town fits the return day and is asked for');
  assert.ok(a.length >= 1, 'the day keeps at least one place');
});

test('FIX2-B/E: pace and style said again in this chat count for this trip even when the saved entry quotes an earlier chat', () => {
  const profile = { revision: 5, entries: [
    { key: 'trip.origin', category: 'transport', value: '广州', quote: '我从广州出发' },
    { key: 'trip.intensity', category: 'pace', value: '轻松', quote: '12月5号出发，轻松一点，想打卡古城和雪山' },
    { key: 'trip.style', category: 'interests', value: '经典打卡：丽江古城、玉龙雪山', quote: '偏经典打卡，两个都要排上' },
  ] };
  const chat = '带爸妈去丽江3天，怕高反\n12月5号出发，3天含来回，轻松一点，想上雪山看看';
  const strict = planningBrief(profile, chat, '2026-11-18');
  assert.ok(strict.missing.includes('旅行强度'), 'without inference the old-chat entry is hidden');
  const brief = planningBrief(profile, chat, '2026-11-18', { inferFromText: true });
  assert.equal(brief.intensity, '轻松');
  assert.ok(!brief.missing.includes('旅行强度'));
  assert.equal(brief.dayCount, 3);
  assert.equal(brief.startDate, '2026-12-05');

  const styled = planningBrief(profile, '丽江两天一夜\n12月5号出发，轻松一点，想打卡古城和雪山', '2026-11-18', { inferFromText: true });
  assert.equal(styled.style, '经典打卡');
  assert.deepEqual(styled.missing, []);

  const later = planningBrief({ revision: 0, entries: [] }, '轻松一点\n算了还是紧凑点吧', '2026-11-18', { inferFromText: true });
  assert.equal(later.intensity, '紧凑', 'the latest statement wins');
  const qa = planningBrief({ revision: 0, entries: [] }, '昆明石林半天够吗，要走多少路', '2026-11-18', { inferFromText: true });
  assert.equal(qa.intensity, null);
  assert.equal(qa.style, null);
});

test('FIX2-F: naming an area moved to the stash is not a contradiction while a part of it stays; "古城夜游" is the same place as 古城', async () => {
  const { sameScheduledPlace, placeWithinArea } = await import('../lib/mango/trip-feasibility.mjs');
  assert.ok(sameScheduledPlace({ name: '丽江古城夜游' }, { name: '丽江古城' }));
  assert.ok(!sameScheduledPlace({ name: '丽江古城东门停车场' }, { name: '丽江古城' }));
  assert.ok(placeWithinArea({ name: '玉龙雪山国家级风景名胜区蓝月谷' }, { name: '玉龙雪山' }, '丽江'));
  assert.ok(placeWithinArea({ name: '蓝月谷' }, { name: '玉龙雪山' }, '丽江'));
  assert.ok(!placeWithinArea({ name: '蓝月谷' }, { name: '冰川公园' }, '丽江'));

  const trip = {
    cityName: '丽江', startDate: '2026-12-05', dayCount: 2,
    items: [
      { id: 'g', type: 'place', day: 0, period: 2, name: '丽江古城', cityName: '丽江' },
      { id: 'l', type: 'place', day: 1, period: 0, name: '玉龙雪山国家级风景名胜区蓝月谷', cityName: '丽江' },
    ],
  };
  const summary = { dayCount: 2, startDate: '2026-12-05', deferredItems: [{ itemId: 'x', dayNumber: 2, name: '玉龙雪山' }], days: [], addedSlots: [], unlocatedPlaces: [], timingReview: { adjustments: [], conflicts: [] } };
  const reply = '第1天 · 12月5日\n傍晚\n· 丽江古城｜傍晚进城慢慢走。\n\n第2天 · 12月6日\n上午\n· 蓝月谷｜进玉龙雪山景区后坐车到蓝月谷，沿湖走一段。';
  const conflicts = replyConflicts(reply, trip, summary, []);
  assert.ok(!conflicts.some(c => c.includes('玉龙雪山')), conflicts.join('；'));
});

test('FIX2-G: an evening in the old town after a 17:35 landing stays, at its shortest sensible stay, instead of going to the stash', () => {
  const proposal = {
    cityName: '丽江', city: '丽江', startDate: '2026-12-05', dayCount: 2,
    items: [
      { id: 'l1', type: 'leave', day: 0, period: 1, name: '广州白云国际机场', cityName: '广州', time: '下午 14:35 起飞' },
      { id: 'a1', type: 'arrive', day: 0, period: 1, name: '丽江三义国际机场', cityName: '丽江', time: '下午 17:35 落地', timing: { startMinute: 17 * 60 + 35 } },
      { id: 'g', type: 'place', day: 0, period: 2, name: '丽江古城', cityName: '丽江', planning: { visit: { typicalHours: 3, minHours: 2, maxHours: 4 } } },
      { id: 'l', type: 'place', day: 1, period: 1, name: '蓝月谷', cityName: '丽江' },
      { id: 'l2', type: 'leave', day: 1, period: 2, name: '丽江三义国际机场', cityName: '丽江', time: '19:40 起飞', timing: { startMinute: 19 * 60 + 40 } },
      { id: 'a2', type: 'arrive', day: 1, period: 2, name: '广州白云国际机场', cityName: '广州', time: '22:15 落地' },
    ],
    extras: { schemaVersion: 1, stash: [] },
  };
  const summary = { deferredItems: [], days: [], unlocatedPlaces: [], checkedRequirements: { maxPlacesPerDay: null, restDays: [] }, timingReview: { adjustments: [], conflicts: [] }, addedSlots: [] };
  const out = reviewDraftFeasibility(proposal, summary, { origin: '广州', brief: { intensity: '适中', origin: '广州' }, userText: '丽江玩两天，12月5号出发，一个人，打卡雪山和古城，适中节奏' });
  assert.ok(out.proposal.items.some(i => i.id === 'g' && i.day === 0), 'old town kept on day 1');
  assert.ok(!out.creationSummary.deferredItems.some(d => d.name === '丽江古城'));
});

test('FIX2-F2: listing a stashed area as its own stop is still a contradiction even while a part of it stays', () => {
  const trip = {
    cityName: '丽江', startDate: '2026-12-05', dayCount: 2,
    items: [{ id: 'l', type: 'place', day: 1, period: 1, name: '玉龙雪山国家级风景名胜区蓝月谷', cityName: '丽江' }],
  };
  const summary = { dayCount: 2, startDate: '2026-12-05', deferredItems: [{ itemId: 'x', dayNumber: 2, name: '玉龙雪山' }], days: [], addedSlots: [], unlocatedPlaces: [], timingReview: { adjustments: [], conflicts: [] } };
  const reply = '第2天 · 12月6日\n上午\n· 玉龙雪山｜八点半出发，坐大索道上冰川公园。\n下午\n· 蓝月谷｜沿湖走一段。';
  assert.ok(replyConflicts(reply, trip, summary, []).some(c => c.includes('玉龙雪山')));
});

test('FIX2-H: a stashed stop listed with a note in brackets is still caught, and notes go before a "点确认就存上" closing line', async () => {
  const { insertCreationChangeNotes } = await import('../lib/mango/itinerary-creation.mjs');
  const trip = { cityName: '丽江', startDate: '2026-12-05', dayCount: 2, items: [{ id: 'y', type: 'place', day: 1, period: 1, name: '云杉坪', cityName: '丽江' }] };
  const summary = { dayCount: 2, startDate: '2026-12-05', deferredItems: [{ itemId: 'x', dayNumber: 2, name: '玉龙雪山' }], days: [], addedSlots: [], unlocatedPlaces: [], timingReview: { adjustments: [], conflicts: [] } };
  const reply = '第2天 · 12月6日\n上午\n· 玉龙雪山（甘海子换乘）｜九点半出发。\n下午\n· 云杉坪｜坐索道上草甸。';
  assert.ok(replyConflicts(reply, trip, summary, []).some(c => c.includes('玉龙雪山')));
  const merged = insertCreationChangeNotes('第1天 · 12月5日\n· 丽江古城｜慢慢走。\n\n这一版先铺在下面，看着顺眼点确认就存上。', '※ 出发日还没进天气预报范围，临近出发再看一眼。');
  assert.match(merged, /※ 出发日[^\n]*\n\n这一版先铺在下面，看着顺眼点确认就存上。$/);
});
