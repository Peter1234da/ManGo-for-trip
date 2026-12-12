import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachIntercityLegs, normalizeLeg, daytimeOptions, plannedLegs } from '../lib/mango/intercity.mjs';
import { dayLines } from '../lib/mango/agent-local.mjs';

const trip = () => ({ title: '潮州两日', city: 'chaozhou', cityName: '潮州', dayCount: 2, startDate: '2026-11-21', items: [
  { id: 'a', name: '潮汕站', type: 'arrive', day: 0, period: 0, cityName: '潮州' },
  { id: 'b', name: '开元寺', type: 'place', day: 0, period: 1, cityName: '潮州' },
  { id: 'c', name: '许驸马府', type: 'place', day: 1, period: 0, cityName: '潮州' },
  { id: 'd', name: '潮汕站', type: 'leave', day: 1, period: 1, cityName: '潮州' },
] });
const sources = new Map([['s1', { id: 's1' }]]);

test('a trip from another city starts and ends at home, with the sourced train on the canvas', () => {
  const legs = [
    normalizeLeg({ direction: 'outbound', mode: 'train', fromName: '广州南站', toName: '潮汕站', trainNo: 'g6342', departure: '08:05', arrival: '10:40', sourceIds: ['s1'] }, sources),
    normalizeLeg({ direction: 'return', mode: 'train', fromName: '潮汕站', toName: '广州南站', durationMinutes: 900, departure: '17:10', sourceIds: ['made-up'] }, sources),
  ];
  const { proposal, warnings } = attachIntercityLegs(trip(), { origin: '广州', legs, sources, now: new Date('2026-11-16T00:00:00Z') });
  const first = proposal.items[0], last = proposal.items.at(-1);
  assert.equal(first.name, '广州南站'); assert.equal(first.type, 'leave'); assert.equal(first.timing.startMinute, 485);
  assert.equal(last.name, '广州南站'); assert.equal(last.type, 'arrive'); assert.equal(last.day, 1);
  const out = proposal.extras.connections.find(leg => leg.fromId === first.id && leg.toId === 'a');
  assert.equal(out.mode, 'train'); assert.equal(out.status, 'ready'); assert.equal(out.durationMinutes, 155);
  assert.deepEqual(out.schedule, { trainNo: 'G6342', departure: '08:05', arrival: '10:40' });
  // The return leg had no real source: its mode is set, its numbers are dropped and the reply is warned.
  const back = proposal.extras.connections.find(leg => leg.fromId === 'd' && leg.toId === last.id);
  assert.equal(back.mode, 'train'); assert.notEqual(back.status, 'ready');
  assert.equal(warnings.length, 1);
});

test('without legs from the model, home still bookends the trip and nothing is invented', () => {
  const { proposal } = attachIntercityLegs(trip(), { origin: '广州市', legs: [], sources });
  assert.equal(proposal.items[0].name, '广州出发'); assert.equal(proposal.items.at(-1).name, '回到广州');
  assert.ok(proposal.extras.connections.filter(leg => leg.mode === 'train').every(leg => leg.status !== 'ready'));
});

test('a trip in the home city is left alone', () => {
  const original = trip();
  assert.equal(attachIntercityLegs(original, { origin: '潮州' }).proposal, original);
});

test('the ride is never counted as time spent at the departure station', () => {
  const draft = trip();
  draft.items.unshift({ id: 'h', name: '广州东站', type: 'leave', day: 0, period: 0, cityName: '广州', timing: { startMinute: 700, durationMinutes: 245 } });
  const legs = [normalizeLeg({ direction: 'outbound', mode: 'train', departure: '11:57', arrival: '16:02', sourceIds: ['s1'] }, sources)];
  const { proposal } = attachIntercityLegs(draft, { origin: '广州', legs, sources });
  assert.equal(proposal.items[0].timing.durationMinutes, 0);
  assert.equal(proposal.items[0].timing.startMinute, 717);
  assert.equal(proposal.items[1].timing.startMinute, 962);
});

const sample = { mode: 'flight', from: '白云机场', to: '凤仪机场', transportNo: 'MU1234',
  departure: '2026-11-21 08:00:00', arrival: '2026-11-21 10:50:00', sourceIds: ['s1'] };
const returnFlight = { ...sample, from: '三义机场', to: '白云机场', transportNo: 'MU1235',
  departure: '2026-11-22 17:30:00', arrival: '2026-11-22 19:50:00', sourceIds: ['s2'] };
const receipts = new Map([['s1', { id: 's1' }], ['s2', { id: 's2' }]]);
const flights = { outbound: [sample], return: [returnFlight], firstCity: '大理', lastCity: '丽江', returnDate: '2026-11-22' };
const route = { ...trip(), cityName: '云南', city: 'yunnan', items: [
  { id: 'a', name: '才村码头', type: 'place', day: 0, period: 1, cityName: '大理', time: '沿湖慢慢散步。' },
  { id: 'b', name: '白沙古镇', type: 'place', day: 1, period: 0, cityName: '丽江', time: '到古镇里找家小店坐一会儿。' },
] };

test('跨夜、错日期、中转、无来源和无票班次不会挤掉当日可用班次', () => {
  const later = { ...sample, departure: '2026-11-21 10:20', arrival: '2026-11-21 13:10' };
  const overnight = { ...sample, departure: '2026-11-21 21:55', arrival: '2026-11-22 00:15' };
  assert.deepEqual(daytimeOptions([overnight, returnFlight, { ...sample, segments: [{}, {}] },
    { ...sample, availability: '0' }, { ...sample, sourceIds: [] }, sample, later], '2026-11-21', 'outbound', 600), [later, sample]);
  const leg = normalizeLeg({ direction: 'return', departure: '21:55', arrival: '00:15',
    durationMinutes: 140, sourceIds: ['s1'] }, receipts);
  assert.ok(leg.pending);
  assert.equal(leg.arrival, undefined);
});

test('班次只认实际查询结果，补足出发和到达站，不用景点卡代替机场', () => {
  const picked = [{ direction: 'outbound', mode: 'flight', trainNo: 'MU1234', sourceIds: ['s1'],
    fromName: '错机场', departure: '04:12', arrival: '05:12', durationMinutes: 60 }];
  const legs = plannedLegs(route, picked, flights, receipts);
  const { proposal, warnings } = attachIntercityLegs(route, { origin: '广州', legs, sources: receipts });
  assert.deepEqual(warnings, []);
  assert.deepEqual(proposal.items.map(item => item.name), ['白云机场', '凤仪机场', '才村码头', '白沙古镇', '三义机场', '白云机场']);
  assert.equal(route.items.length, 2);
  assert.deepEqual(proposal.items.map(item => item.timing?.startMinute), [480, 650, undefined, undefined, 1050, 1190]);
  assert.deepEqual(proposal.items.map(item => item.period), [0, 0, 1, 0, 1, 2]);
  assert.equal(legs[0].duration, 170);
  assert.match(dayLines(proposal, 0), /白云机场 → 凤仪机场.*MU1234.*08:00.*10:50.*还没订票/);
  assert.doesNotMatch(dayLines(proposal, 1), /04:12|MU1234|凤仪/);
  assert.match(dayLines(proposal, 1), /三义机场 → 白云机场.*MU1235.*17:30.*19:50/);
});

test('不同城市、来源、班号或日期的机票不能当作已核实的返程', () => {
  const select = { direction: 'return', mode: 'flight', trainNo: 'MU1235', sourceIds: ['s2'] };
  for (const [pick, itinerary] of [
    [select, { ...flights, lastCity: '大理' }], [select, { ...flights, returnDate: '2026-11-23' }],
    [{ ...select, sourceIds: ['s1'] }, flights], [{ ...select, trainNo: 'CA1111' }, flights],
  ]) {
    const legs = plannedLegs(route, [pick], itinerary, receipts);
    assert.equal(legs[1].pending, true);
    const { proposal, warnings } = attachIntercityLegs(route, { origin: '广州', legs, sources: receipts });
    assert.equal(warnings.length, 1);
    assert.ok(!proposal.extras.connections.some(leg => leg.schedule?.trainNo === 'MU1235'));
  }
});
