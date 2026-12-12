import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERSONA, relationshipBlock, buildRelationship } from '../lib/mango/persona.mjs';
import { markUnattributed, remindUnverifiedReply, rankCards } from '../lib/mango/evidence.mjs';
import { compileItineraryCreation, creationReplyText, creationSummaryText, creationChangeNotes, creationRequirements } from '../lib/mango/itinerary-creation.mjs';
import { stripMetaReferencePhrasing, ensureNextStepOption } from '../lib/mango/reply-check.mjs';
import { weatherDescZh } from '../lib/mango/weather.mjs';
import { temperatureRange } from '../lib/mango/temperature.mjs';

test('负温范围不把负号和连接号挤在一起，零度和缺测有明确区别', () => {
  assert.equal(temperatureRange({ minC: -12, maxC: -6 }), '-12 到 -6℃');
  assert.equal(temperatureRange({ minC: -3, maxC: 0 }), '-3 到 0℃');
  assert.equal(temperatureRange({ minC: 0, maxC: 11 }), '0—11℃');
  assert.equal(temperatureRange({ minC: null, maxC: -5 }), '未知 到 -5℃');
});

test('只有有来源的偏好改变推荐顺序，同分保留原有顺序', () => {
  const cards = ['甲', '乙', '丙', '丁'].map((title, i) => ({ title, evidence: {
    facts: [{ status: i % 2 ? 'sourced' : 'unverified', tags: ['quiet'] }],
  } }));
  const ranked = rankCards(cards, { avoidCrowds: true });
  assert.deepEqual(ranked.map(row => row.title), ['乙', '丁', '甲', '丙']);
  assert.ok(ranked.every(row => !Object.hasOwn(row, 'index')));
  assert.ok(cards.every(row => !row.fit));
});

const backedEvidence = {
  sources: [{
    id: 'src-1',
    url: 'https://example.gov.cn/museum',
    queriedAt: '2026-11-14',
    sourceType: 'official',
    excerpt: '周二至周日9:00–17:00开放，周一闭馆，免费预约入馆。',
    factChecks: [{
      kind: 'opening_hours',
      status: 'published_rule',
      quote: '周二至周日9:00–17:00开放，周一闭馆，免费预约入馆。',
      execution: {
        scope: 'venue',
        weekly: [{ weekdays: [2, 3, 4, 5, 6, 7], quote: '周二至周日9:00–17:00开放', openingWindows: [{ startMinute: 540, endMinute: 1020 }] }],
      },
    }],
  }],
  facts: [{
    kind: 'opening_hours',
    text: '周二至周日9:00–17:00开放。',
    sourceIds: ['src-1'],
    quote: '周二至周日9:00–17:00开放，周一闭馆，免费预约入馆。',
    status: 'published_rule',
  }],
};

test('remindUnverifiedReply: allows natural paraphrasing when backed and casual experience talk', () => {
  const paraphrased = '平时周二到周日早上九点都开门，五点关，上午去舒服点，大概逛两个小时就行。';
  assert.equal(remindUnverifiedReply(paraphrased, backedEvidence), paraphrased);
});

test('remindUnverifiedReply: preserves nearby friendly reminders without duplicating tags', () => {
  const withReminder = '平时白天应该都开着。不过最新的票价和闭馆安排我这会儿没查到准信，出门前顺手瞄一眼官方消息哈。';
  assert.equal(remindUnverifiedReply(withReminder, { sources: [], facts: [] }), withReminder);
});

test('remindUnverifiedReply: adds a gentle reminder when a bare operational claim has no caveat or claim', () => {
  const bare = '这家门票60元，每天8点开门。祝你玩得开心！';
  const result = remindUnverifiedReply(bare, { sources: [], facts: [] });
  assert.ok(!result.includes('这条信息还需核实：'));
  assert.ok(!result.includes('【待核实】'));
  assert.match(result, /顺手.*看一眼/);
});

test('remindUnverifiedReply: does not exempt operational claims because of unrelated sunscreen or weather reminders', () => {
  const empty = { sources: [], facts: [] };
  const sameSentenceSunscreen = remindUnverifiedReply('玉龙雪山门票100元，每天7点开门，注意一下防晒。', empty);
  const nextSentenceWeather = remindUnverifiedReply('玉龙雪山门票100元，每天7点开门。记得查一下天气。', empty);
  const bareOperational = remindUnverifiedReply('玉龙雪山门票100元，每天7点开门。', empty);
  const nextSentenceWeatherUnverified = remindUnverifiedReply('玉龙雪山门票100元，每天7点开门。丽江的天气这会儿没查到准信，临近出发记得再看一眼预报。', empty);

  assert.match(sameSentenceSunscreen, /出发前顺手再看一眼/);
  assert.match(nextSentenceWeather, /出发前顺手再看一眼/);
  assert.match(bareOperational, /出发前顺手再看一眼/);
  assert.match(nextSentenceWeatherUnverified, /出发前顺手再看一眼/);

  const targetedSameSentence = '玉龙雪山门票100元，每天7点开门，具体票价和开放时间出发前再查一下。';
  const explicitVerify = '玉龙雪山门票100元，每天7点开门，这会儿没查到准信，出发前核对一下。';
  assert.equal(remindUnverifiedReply(targetedSameSentence, empty), targetedSameSentence);
  assert.equal(remindUnverifiedReply(explicitVerify, empty), explicitVerify);
});

test('markUnattributed: recognizes published_rule claims and friendly reminder wording', () => {
  assert.equal(markUnattributed('周二至周日9:00–17:00开放。', backedEvidence), '周二至周日9:00–17:00开放。');
  assert.equal(markUnattributed('门票价格暂时没查到准信，去前顺手看一眼。', { sources: [], facts: [] }), '门票价格暂时没查到准信，去前顺手看一眼。');
});

test('persona and fallback itinerary copy use warm friend-like phrasing', () => {
  assert.ok(!PERSONA.includes('心智像小孩'));
  assert.ok(!PERSONA.includes('傲娇'));
  assert.match(PERSONA, /像朋友一样的旅行搭子/);

  const relation = relationshipBlock(buildRelationship({ trips: [{ cityName: '大理', title: '大理慢游', updatedAt: '2026-11-12T10:00:00Z' }], now: new Date('2026-11-14T10:00:00Z') }));
  assert.match(relation, /默契/);

  const { creationSummary } = compileItineraryCreation({
    title: '大理',
    city: '大理',
    cityName: '大理',
    dayCount: 2,
    startDate: '2026-11-21',
    items: [
      { id: 'p1', name: '洱海生态廊道', type: 'place', day: 0, period: 0, time: '上午', cityName: '大理' },
      { id: 'p2', name: '喜洲古镇', type: 'place', day: 1, period: 0, time: '上午', cityName: '大理' },
    ],
  }, creationRequirements('大理两天行程'));

  const replyText = creationReplyText(creationSummary, [{ city: '大理', status: 'ok', days: [{ date: '2026-11-21', desc: '晴', minC: 6, maxC: 18 }] }]);
  assert.ok(!replyText.includes('已生成可编辑行程草稿，确认后才会保存'));
  assert.match(replyText, /^草稿排好了：11月21日—22日，大理 2 天 1 晚，住宿还没订。/);
  assert.match(replyText, /6—18℃/);
  assert.doesNotMatch(replyText, /[（()）]/);

  const summaryText = creationSummaryText(creationSummary);
  assert.match(summaryText, /这版草稿一共 2 天、1 晚/);
});

test('remindUnverifiedReply: deduplicates auto reminders to at most once after the last operational sentence', () => {
  const empty = { sources: [], facts: [] };
  const multi = [
    '开放入馆是8:30，16:30闭馆，别下午才去。',
    '周一闭馆日天安门经端门到午门全天禁止通行。',
    '门票淡季40元，珍宝馆10元，都要预约。',
    '武英殿近期停止开放，别白跑一趟。',
    '想让我按你们的日期排一版具体走法吗？',
  ].join('');
  const result = remindUnverifiedReply(multi, empty);
  const matches = [...result.matchAll(/（[^）]*出发前[^）]*看一眼[^）]*）/g)];
  assert.equal(matches.length, 1);
  assert.match(matches[0][0], /开放.*路况.*费用/);
  assert.match(result, /别白跑一趟（最新开放、路况和费用出发前顺手再看一眼，免得跑空）。想让我按你们的日期排一版具体走法吗？$/);
  assert.equal(remindUnverifiedReply(result, empty), result);
});

test('N1 rules: translates English weather, strips meta-reference phrasing, appends change+forecast notes, and ensures next-step option', () => {
  assert.equal(weatherDescZh('Smoky haze'), '霾');
  assert.equal(weatherDescZh('Patchy light drizzle'), '零星小雨');
  assert.equal(weatherDescZh('Freezing fog'), '冻雾');
  assert.equal(weatherDescZh('Unmapped custom phrase'), '');

  assert.equal(
    stripMetaReferencePhrasing('参考资料显示，石林主要看大小石林，资料里给初访的建议就是留三到四小时。记得带好身份证资料。'),
    '石林主要看大小石林，给初访的建议就是留三到四小时。记得带好身份证资料。'
  );

  const { creationSummary } = compileItineraryCreation({
    title: '成都', city: '成都', cityName: '成都', dayCount: 2, startDate: '2026-11-20',
    items: [
      { id: 'c1', name: '成都大熊猫繁育研究基地', type: 'place', day: 0, period: 0, time: '上午', timing: { startMinute: 540, durationMinutes: 180 }, cityName: '成都' },
      { id: 'c2', name: '人民公园', type: 'place', day: 0, period: 0, time: '上午', timing: { startMinute: 660, durationMinutes: 90 }, cityName: '成都' },
      { id: 'c3', name: '成都博物馆', type: 'place', day: 1, period: 0, time: '上午', cityName: '成都' },
    ],
  }, creationRequirements('成都两天的行程'));
  const modelBody = '先把室外看熊猫排在第一天上午，第二天转室内展馆更轻松。\n\n第1天：早起去成都大熊猫繁育研究基地看月亮产房，下午去人民公园喝盖碗茶。\n\n第2天：上午逛成都博物馆，展厅有休息座椅。';
  const notes = creationChangeNotes(creationSummary, [{ city: '成都', status: 'ok', days: [{ date: '2026-11-20', desc: 'Smoky haze', minC: 14, maxC: 18 }] }], [], modelBody);
  assert.match(notes, /顺延/);
  assert.match(notes, /11-20 霾 14—18℃/);
  const cold = creationChangeNotes(creationSummary, [{ city: '成都', status: 'ok', days: [{ date: '2026-11-20', desc: 'Freezing fog', minC: -9, maxC: -3 }] }], [], modelBody);
  assert.match(cold, /11-20 冻雾 -9 到 -3℃/);
  assert.ok(!/Smoky haze/i.test(notes));

  const outOfRangeNotes = creationChangeNotes(creationSummary, [{ city: '成都', status: 'ok', days: [{ date: '2026-11-15', desc: 'Smoky haze', minC: 14, maxC: 18 }] }], [], modelBody);
  assert.match(outOfRangeNotes, /出发日还没进天气预报范围/);
  assert.doesNotMatch(outOfRangeNotes, /11-15/);

  const next = ensureNextStepOption('午门进、神武门出，走中轴线最省力。', [], '带老人去故宫怎么走');
  assert.match(next.reply, /要不要我接着.*排成完整行程？$/);
  assert.equal(next.suggestions[0], '好，帮我接着排成完整行程');

  const closing = ensureNextStepOption('没问题，先好好休息。', [], '先这样，谢谢');
  assert.equal(closing.reply, '没问题，先好好休息。');
  assert.deepEqual(closing.suggestions, []);
});

test('行前备忘里叫用户自己去问、去看价目的句子不补「票价出发前看一眼」；同一句里真报了价的照样提醒', () => {
  const tip = '※ 迷你吧的零食先看价目牌，或者问一句是不是免费的；浴袍、毛巾这些别带走，会照价扣款。';
  assert.equal(remindUnverifiedReply(tip, { facts: [], sources: [] }), tip);
  assert.match(remindUnverifiedReply('门票 80 元，到了可以问一句有没有学生票。', { facts: [], sources: [] }), /（/);
});
