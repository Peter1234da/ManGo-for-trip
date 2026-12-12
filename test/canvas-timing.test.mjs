import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTripTiming, buildCanvasModel, buildPosterModel, formatMinute } from '../packages/travel-kit/src/canvas.mjs';
import { dayLines } from '../lib/mango/agent-local.mjs';

function fixture() {
  const trip = { dayCount: 2, title: '杭州两天', items: [
    { id: 'a', day: 1, type: 'place', name: '西湖', period: 0, timing: { startMinute: 570, durationMinutes: 120 } },
    { id: 'b', day: 1, type: 'place', name: '龙井村', period: 0, timing: { startMinute: 570, durationMinutes: 30 } },
  ] };
  const connections = [{ id: 'a-b', kind: 'travel', fromId: 'a', toId: 'b', status: 'ready', mode: 'taxi', durationMinutes: 25.75 }];
  return { trip, connections };
}

test('跨天拖动后，行程时间、画布、求助团团和可选的海报时刻保持一致', () => {
  const { trip, connections } = fixture();
  const snapshot = { trip, connections };
  const saved = { trip, extras: { connections }, revision: 1 };
  const before = structuredClone(saved);
  const times = buildTripTiming(snapshot).byId;
  assert.equal(formatMinute(times.get('b').startMinute), '11:56');
  assert.deepEqual(times.get('b'), buildCanvasModel(snapshot).nodes[1].timing);
  assert.match(dayLines(trip, 1, times), /龙井村｜暂时排在11:56/);
  assert.equal(buildPosterModel(saved).days[1].stops[1].startMinute, undefined);
  assert.equal(buildPosterModel(saved, { includeExactTimes: true }).days[1].stops[1].startMinute, 716);
  assert.deepEqual(saved, before);
});

test('过期路程不用于推算，锁定时刻保留并提示冲突，跨日时间明确标注', () => {
  const snapshot = fixture();
  snapshot.connections[0].status = 'stale';
  assert.equal(buildTripTiming(snapshot).byId.get('b').startMinute, 570);
  snapshot.connections[0].status = 'ready';
  snapshot.trip.items[1].timing.locked = true;
  const { byId, warnings } = buildTripTiming(snapshot);
  assert.equal(byId.get('b').startMinute, 570);
  assert.ok(warnings.some(w => w.itemId === 'b' && w.code === 'locked_time_conflict'));
  assert.equal(formatMinute(1439.8), '次日 00:00');
});
