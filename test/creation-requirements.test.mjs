import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSpokenBrief } from '../lib/mango/planning-brief.mjs';
import { creationRequirements, suggestMealInGap } from '../lib/mango/itinerary-creation.mjs';
import { extractHintsFromConversation } from '../lib/mango/trip-feasibility.mjs';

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
