import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachIntercityLegs, normalizeLeg } from '../lib/mango/intercity.mjs';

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
