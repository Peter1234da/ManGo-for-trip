import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSpokenBrief } from '../lib/mango/planning-brief.mjs';
import { creationRequirements, compileItineraryCreation } from '../lib/mango/itinerary-creation.mjs';
import { fullLocalDays, suggestMealInGap } from '../lib/mango/meal-planning.mjs';
import { promisesMissingLunch } from '../lib/mango/reply-check.mjs';
import { extractHintsFromConversation } from '../lib/mango/trip-feasibility.mjs';

test('排程、摘要和回复对午餐的判定一致，午饭后的休息和下午茶不算午饭', () => {
  const requirements = creationRequirements('每天请安排午餐');
  assert.ok(requirements.lunch);
  for (const [name, type, minute, expected] of [
    ['杭州菜', 'food', 720, true], ['农家午饭', 'food', 780, true], ['中午吃饭', 'rest', 760, true],
    ['休息一会', 'rest', 720, false], ['午饭后坐一会', 'rest', 750, false], ['下午茶', 'food', 800, false],
    ['附近吃午饭', 'food', 950, false], ['晚餐', 'food', 720, false],
  ]) {
    const trip = { dayCount: 1, items: [{ id: 'f', day: 0, period: 1, cityName: '杭州', name, type, timing: { startMinute: minute, durationMinutes: 60 } }] };
    assert.equal(promisesMissingLunch('每天都安排了午饭。', trip), !expected, name);
    const result = compileItineraryCreation(trip, { ...requirements, lunch: false });
    assert.equal(result.creationSummary.days[0].lunch, expected, name);
    if (expected) assert.ok(compileItineraryCreation(trip, requirements));
    else assert.throws(() => compileItineraryCreation(trip, requirements), { code: 'ITINERARY_CONSTRAINT' }, name);
  }
});

test('全天只排一处时保留游览时间，晚饭不抢原有活动、留白或用户自理的餐次', () => {
  const park = { id: 'park', type: 'place', name: '乐园', cityName: '北京', day: 1, time: '把这一天留给游乐场。', timing: { startMinute: 540, durationMinutes: 600, locked: true } };
  const sample = (words, ...items) => {
    const trip = { dayCount: 3, items: structuredClone(items) };
    suggestMealInGap(trip, words);
    return trip.items;
  };
  const result = sample('乐园留足一天', park);
  assert.deepEqual(result[0], park);
  assert.equal(result[1].timing.startMinute, 1170);
  assert.equal(result[1].type, 'food');
  assert.equal(result[1].routeRole, 'context');
  assert.equal(result[1].location, undefined);
  assert.equal(sample('乐园留足一天', ...result).length, 2);
  for (const words of ['不安排吃饭', '餐饮自理', '晚上留白', '不需要晚餐', '只排景点']) assert.equal(sample(words, park).length, 1);
  assert.equal(sample('', { ...park, day: 0 }).length, 1);
  assert.equal(sample('', { ...park, day: 2 }).length, 1);
  assert.equal(sample('', { ...park, timing: { startMinute: 600, durationMinutes: 690 } }).length, 1);
  assert.equal(sample('', { ...park, timing: null }).length, 1);
  assert.equal(sample('', park, { day: 1, type: 'leave' }).length, 2);
});

test('同城整日游只排了上午时可以留出午餐，半天、固定日程和跨城往返不延长', () => {
  const local = { brief: { origin: '杭州市' }, cities: ['杭州'] };
  const morning = { type: 'place', cityName: '杭州', day: 1, name: '龙井村', time: '到村口茶园看看。', timing: { startMinute: 570, durationMinutes: 180 } };
  const sample = (words, plan = local, item = morning) => {
    const trip = { dayCount: 2, items: [structuredClone(item)] };
    suggestMealInGap(trip, words, fullLocalDays(plan, words));
    assert.deepEqual(trip.items[0], item);
    return trip.items.slice(1);
  };
  const result = sample('轻松一点');
  assert.equal(result.length, 1);
  assert.equal(result[0].timing.startMinute, 780);
  assert.equal(result[0].type, 'food');
  assert.match(result[0].time, /自己安排/);
  for (const words of ['午餐自理', '不安排吃饭', '第二天上午玩半天', '只想逛龙井村', '下午留白', '中午有事', '12:45 出发']) {
    assert.deepEqual(sample(words), [], words);
  }
  for (const override of [{ brief: { origin: '上海' } }, { cities: ['杭州', '苏州'] }, { transport: {} }, { stay: {} }]) {
    assert.deepEqual(sample('轻松一点', { ...local, ...override }), []);
  }
  assert.deepEqual(sample('', local, { ...morning, timing: { ...morning.timing, locked: true } }), []);
});

test('同城整日游已有晚饭时仍可利用午间空档，不挤压已有安排、不重复补餐', () => {
  const morning = { type: 'place', name: '西湖', day: 1, cityName: '杭州', timing: { startMinute: 570, durationMinutes: 120 } };
  const dinner = { type: 'food', name: '吃杭帮菜', day: 1, cityName: '杭州', timing: { startMinute: 1020, durationMinutes: 60 } };
  const sample = (visit, meal, local = true) => {
    const trip = { dayCount: 3, items: structuredClone([visit, meal]) };
    suggestMealInGap(trip, '', local);
    suggestMealInGap(trip, '', local);
    assert.deepEqual(trip.items.slice(0, 2), [visit, meal]);
    return trip.items.slice(2);
  };
  assert.deepEqual(sample(morning, dinner).map(i => i.timing), [{ startMinute: 720, durationMinutes: 60 }]);
  assert.deepEqual(sample(morning, dinner, false), []);
  assert.deepEqual(sample(morning, { ...dinner, timing: { startMinute: 870, durationMinutes: 60 } }), []);
  assert.deepEqual(sample({ ...morning, timing: { startMinute: 570, durationMinutes: 420 } }, dinner), []);
});

test('新建的整日同城行程在两处游览之间留出一小时午饭，只补足所缺的空档', () => {
  const morning = { day: 0, cityName: '杭州', type: 'place', name: '西湖', timing: { startMinute: 570, durationMinutes: 180 } };
  const afternoon = { ...morning, name: '龙井村', timing: { startMinute: 810, durationMinutes: 120 } };
  const food = { ...morning, name: '回城吃杭帮菜', type: 'food', timing: { startMinute: 960, durationMinutes: 75 } };
  const sample = (cards, words = '两天，轻松一点') => {
    const trip = { dayCount: 1, items: structuredClone(cards) };
    const full = fullLocalDays({ brief: { origin: '杭州' }, cities: ['杭州'] }, words);
    suggestMealInGap(trip, words, full);
    const scheduled = structuredClone(trip.items);
    suggestMealInGap(trip, words, full);
    assert.deepEqual(trip.items, scheduled);
    return scheduled;
  };
  for (const startMinute of [780, 810, 840, 855, 900]) {
    const after = { ...afternoon, timing: { ...afternoon.timing, startMinute } };
    const [first, second, lunch] = sample([morning, after]);
    assert.deepEqual(first, morning);
    assert.equal(second.timing.startMinute, Math.max(870, startMinute));
    assert.equal(second.timing.durationMinutes, 120);
    assert.equal(lunch.type, 'food');
    assert.deepEqual(lunch.timing, { startMinute: 780, durationMinutes: 60 });
    assert.equal(lunch.routeRole, 'context');
  }
  const result = sample([morning, afternoon, food]);
  assert.deepEqual(result.map(item => item.timing.startMinute), [570, 870, 1020, 780]);
  assert.deepEqual(result.map(item => item.timing.durationMinutes), [180, 120, 75, 60]);
  const dinner = { ...food, timing: { startMinute: 1110, durationMinutes: 90 } };
  assert.deepEqual(sample([morning, afternoon, dinner])[2], dinner);
  for (const words of ['午餐我自理', '下午有预约', '下午两点半去喝茶', '下午一点半入村', '下午 13:30 开始', '看日落', '午后回家', '只排景点', '今天只有半天']) {
    assert.deepEqual(sample([morning, afternoon], words), [morning, afternoon], words);
  }
  for (const extra of [{ timing: { ...afternoon.timing, locked: true } }, { time: '下午一点半开始入场' }, { time: '演出开场前到达' },
    { type: 'rest' }, { cityName: '苏州' }, { timing: { startMinute: 810, durationMinutes: 300 } }]) {
    const cards = [morning, { ...afternoon, ...extra }];
    assert.deepEqual(sample(cards), cards);
  }
  const walk = { ...afternoon, type: 'rest', name: '沿湖漫步', time: '午饭后沿着湖边散步消食。' };
  const stroll = sample([morning, walk]);
  assert.equal(stroll[1].timing.startMinute, 870);
  assert.equal(stroll[1].timing.durationMinutes, 120);
  assert.equal(stroll[1].type, 'rest');
  assert.equal(stroll[2].timing.startMinute, 780);
  assert.deepEqual(sample([morning, walk], '下午留出时间休息'), [morning, walk]);
  const nap = { ...walk, time: '先午休，再去湖边散步。' };
  assert.deepEqual(sample([morning, nap]), [morning, nap]);
  const tooLate = { ...food, timing: { startMinute: 960, durationMinutes: 240 } };
  const packed = [morning, afternoon, tooLate];
  assert.deepEqual(sample(packed), packed, '后面活动放不下，不能只移动前面的景点');
});

test('有往返的两日游只在两个已知活动之间留午餐，不推迟景点、不挤占交通或用户留白', () => {
  const sample = (day, start, words = '两天轻松一点') => {
    const places = [
      { type: 'place', day, name: '苏堤', cityName: '杭州', time: '沿堤散步', timing: { startMinute: 570, durationMinutes: 120 } },
      { type: 'place', day, name: '雷峰塔', cityName: '杭州', time: '登塔看湖', timing: { startMinute: start, durationMinutes: 90, locked: true } },
    ];
    const trip = { dayCount: 2, items: structuredClone(places) };
    suggestMealInGap(trip, words);
    suggestMealInGap(trip, words);
    assert.deepEqual(trip.items.slice(0, 2), places);
    return trip.items.slice(2);
  };
  for (const day of [0, 1]) {
    const [meal, ...extra] = sample(day, 840);
    assert.deepEqual(extra, []);
    assert.equal(meal.type, 'food');
    assert.equal(meal.day, day);
    assert.equal(meal.routeRole, 'context');
    assert.deepEqual(meal.timing, { startMinute: 720, durationMinutes: 60 });
    assert.deepEqual(sample(day, 780), []);
    for (const words of ['午饭自理', '不要排午饭', '午餐我自己定', '只看景点', '中午留白']) assert.deepEqual(sample(day, 840, words), []);
  }
});

test('留在咖啡馆休息的时段保持不变，已有餐食、跨城和未知时长不挤入午饭', () => {
  const walk = { type: 'place', day: 1, period: 0, cityName: '大理', name: '喜洲古镇', time: '走到四方街吃个粑粑当早点。', timing: { startMinute: 570, durationMinutes: 100 } };
  const rest = { type: 'rest', day: 1, period: 1, cityName: '大理', name: '稻田边歇脚', time: '在咖啡馆坐下来看看田野。', timing: { startMinute: 840, durationMinutes: 90 } };
  const sample = (...items) => {
    const trip = { dayCount: 4, items: structuredClone(items) };
    suggestMealInGap(trip, '轻松一点，想拍照。');
    return trip.items;
  };
  const next = sample(walk, rest);
  assert.deepEqual(next.slice(0, 2), [walk, rest]);
  assert.equal(next[2].type, 'food');
  assert.equal(next[2].timing.startMinute, 720);
  assert.equal(sample(walk, { ...rest, type: 'food' }).length, 2);
  assert.equal(sample(walk, { ...rest, cityName: '丽江' }).length, 2);
  assert.equal(sample(walk, { ...rest, timing: {} }).length, 2);
  const later = sample({ ...walk, timing: { startMinute: 900, durationMinutes: 100 } }, { ...rest, timing: { startMinute: 1050, durationMinutes: 60 } });
  assert.equal(later[2].timing.startMinute, 1140);
});

test('出发地也是目的地时兼容空格、反复提到的城市和明确排除的城市', () => {
  const destination = text => extractHintsFromConversation(text, { origin: '北京' }).destination;
  for (const text of ['帮我做份北京 4 天特种兵攻略，故宫长城环球影城都要去。北京出发，下周一开始，玩四天，节奏紧凑，想打卡经典。',
    '北京出发，在北京玩 4 天', '北京 4 天攻略', '去北京', '北京四日游']) assert.equal(destination(text), '北京', text);
  for (const text of ['我从北京出发，有四天假期', '出发地改成北京', '从北京出发，暂时不去北京']) assert.equal(destination(text), null, text);
  assert.equal(destination('我从北京出发，不去上海，这次去杭州'), '杭州');
});


test('a whole sentence is never taken as a city', () => {
  assert.deepEqual(creationRequirements('从广州出发去泉州玩两天，12月5号到6号，两个人').cityDays, []);
  assert.deepEqual(creationRequirements('我想轻松地玩两天').cityDays, []);
});

test('a split across cities pins days to the named cities', () => {
  const req = creationRequirements('先在厦门玩两天，然后去泉州待一天');
  assert.deepEqual(req.cityDays, [{ city: '厦门', days: 2 }, { city: '泉州', days: 1 }]);
  assert.equal(req.dayCount, 3);
});

test('多轮重复天数不累加，单句话里的多城分段才相加，改日期不丢失分段', () => {
  assert.deepEqual(creationRequirements('丽江两天\n丽江两天').cityDays, []);
  assert.deepEqual(creationRequirements('云南5天\n日子还没定，先按2天排').cityDays, []);
  assert.equal(extractSpokenBrief('从广州出发，厦门两天，泉州一天\n下周六开始').dayCount, 3);
  assert.equal(extractSpokenBrief('厦门两天，泉州一天\n改成四天').dayCount, 4);
  assert.deepEqual(creationRequirements('厦门两天，泉州一天\n改成四天', 4).cityDays, []);
  assert.equal(extractSpokenBrief('杭州两天，苏州一天，杭州一天').dayCount, 4);
});
