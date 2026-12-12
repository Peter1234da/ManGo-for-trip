import { randomUUID } from 'node:crypto';
import { createTripEditor } from '../../packages/travel-kit/src/editor.mjs';
import { normalizeSource } from './evidence.mjs';

/**
 * The trip from home and back: 出发地 → 目的地 on day 1, and 目的地 → 出发地 on the last day.
 *
 * The planning brief always knows where the traveller sets off from, so a draft never starts at the destination
 * station as if they had teleported there. The model looks up the train or flight and passes what it
 * found as `intercity`; this code places the two ends on the canvas and writes the leg. Times, train numbers and
 * durations are only written when they come with a source the model actually read this turn. Without one the leg
 * still shows (列车 · 班次待确认) instead of a guess. Nothing here is a booking.
 */

const LONG_MODES = new Set(['train', 'flight', 'bus', 'car', 'ferry']);
const city = value => String(value || '').trim().replace(/(市|地区|自治州)$/, '');
const sameCity = (a, b) => Boolean(city(a)) && city(a) === city(b);
const clock = value => {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const label = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const cleanText = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

function datedClock(value, date) {
  const match = /^(\d{4}-\d\d-\d\d)[ T](\d{1,2}:\d\d)(?::\d\d)?(?:\+08:00)?$/.exec(String(value || '').trim());
  return match && match[1] === date ? clock(match[2]) : null;
}

// A connection on this canvas lives on one day. Never turn a night flight
// into a same-day arrival, or a transfer into a non-stop journey.
export function daytimeOptions(options, date, direction, earliest = 0) {
  const ranked = [];
  for (const option of options || []) {
    const dep = datedClock(option.departure, date), arr = datedClock(option.arrival, date);
    if (dep === null || arr === null || arr - dep < 10 || !option.from || !option.to ||
        !option.sourceIds?.length || option.segments?.length > 1 || !option.transportNo ||
        /[/／]/.test(option.transportNo) || /^(?:0|无票|售罄)$/.test(String(option.availability))) continue;
    const target = direction === 'return' ? 17 * 60 : Math.max(9 * 60, earliest);
    const score = Math.abs(dep - target) + (arr - dep) * 0.45 +
      (direction === 'outbound' && dep < earliest ? 1440 : 0);
    ranked.push({ option, score });
  }
  return ranked.sort((a, b) => a.score - b.score).map(row => row.option);
}

function groundCity(items, last) {
  const visits = items.filter(item => ['place', 'food', 'rest'].includes(item.type) && city(item.cityName));
  return visits.at(last ? -1 : 0)?.cityName;
}

// The planner may select an option. The receipt itself always comes from
// the query for the correct direction, city and date, never model text.
export function plannedLegs(proposal, selected, transport, sources) {
  if (!transport) return [];
  return ['outbound', 'return'].map(direction => {
    const back = direction === 'return';
    const target = back ? transport.lastCity : transport.firstCity;
    const visit = groundCity(proposal.items, back);
    const request = Array.isArray(selected) && selected.find(value => value?.direction === direction);
    const candidates = transport[direction] || [];
    const mode = LONG_MODES.has(request?.mode) ? request.mode : candidates[0]?.mode || transport.preferredMode || 'train';
    const pending = { direction, mode, pending: true };
    if (visit && !sameCity(visit, target)) return pending;
    const date = back ? transport.returnDate : proposal.startDate;
    const number = cleanText(request?.trainNo, 24).toUpperCase();
    const ids = Array.isArray(request?.sourceIds) ? request.sourceIds : [];
    const matches = candidates.filter(entry => entry.mode === mode &&
      (!number || String(entry.transportNo).toUpperCase() === number) &&
      (!ids.length || entry.sourceIds.some(id => ids.includes(id))));
    if (request && (number || ids.length) && matches.length !== 1) return pending;
    const choice = matches[0];
    if (!choice || !choice.sourceIds.some(id => sources.has(id))) return pending;
    const dep = datedClock(choice.departure, date), arr = datedClock(choice.arrival, date);
    if (dep === null || arr === null || arr <= dep) return pending;
    return normalizeLeg({ direction, mode, fromName: choice.from, toName: choice.to, trainNo: choice.transportNo,
      sourceIds: choice.sourceIds, departure: label(dep), arrival: label(arr) }, sources);
  });
}

/** Validate one leg the model reported. Numbers survive only with a source that exists in this turn. */
export function normalizeLeg(input, sources) {
  if (!input || typeof input !== 'object') return null;
  const direction = input.direction === 'return' ? 'return' : input.direction === 'outbound' ? 'outbound' : null;
  if (!direction) return null;
  const mode = LONG_MODES.has(input.mode) ? input.mode : 'train';
  const sourceIds = (Array.isArray(input.sourceIds) ? input.sourceIds : []).map(id => String(id)).filter(id => sources?.has?.(id)).slice(0, 4);
  const leg = { direction, mode, fromName: cleanText(input.fromName, 60), toName: cleanText(input.toName, 60) };
  if (!sourceIds.length) return leg;
  const departure = clock(input.departure), arrival = clock(input.arrival);
  if (departure !== null && arrival !== null && arrival <= departure) return { ...leg, pending: true };
  let duration = Number.isInteger(input.durationMinutes) && input.durationMinutes >= 10 && input.durationMinutes <= 1440 ? input.durationMinutes : null;
  if (duration === null && departure !== null && arrival !== null && arrival > departure) duration = arrival - departure;
  const number = String(input.trainNo || '').trim().toUpperCase();
  const numberPattern = mode === 'flight' ? /^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\d{1,4}$/ : /^[A-Z]{0,2}\d{1,5}$/;
  const trainNo = numberPattern.test(number) ? number : '';
  return { ...leg, sourceIds, duration, departure, arrival, trainNo };
}

function endpoint({ name, cityName, day, period, minute, type }) {
  return { id: `item-${randomUUID()}`, name, type, day, period, cityName,
    time: minute === null || minute === undefined ? (type === 'leave' ? '出发' : '到达') : `${label(minute)} ${type === 'leave' ? '出发' : '到达'}`,
    ...(minute === null || minute === undefined ? {} : { timing: { startMinute: minute, locked: false } }) };
}
const periodOf = minute => minute === null || minute === undefined ? null : minute < 720 ? 0 : minute < 1080 ? 1 : 2;

/**
 * Returns the proposal with the home-side endpoints and the two long legs in place, plus warnings for the reply.
 * `proposal` is the full document (items + extras) after applyProposalChange.
 */
export function attachIntercityLegs(proposal, { origin, legs = [], sources, now = new Date() } = {}) {
  if (!proposal?.items?.length) return { proposal, warnings: [] };
  if (!city(origin) || sameCity(origin, proposal.cityName) || sameCity(origin, proposal.city)) {
    // Even without a separate origin brief, ensure a two-hub cross-city return at the end of the last day marks departure as leave.
    const lastDayOnly = Math.max(...proposal.items.map(item => item.day));
    if (lastDayOnly > 0) {
      const dayTail = proposal.items.filter(item => item.day === lastDayOnly);
      const b = dayTail.at(-2), e = dayTail.at(-1);
      if (b && e && ['leave', 'arrive'].includes(b.type) && ['leave', 'arrive'].includes(e.type) && !sameCity(b.cityName, e.cityName)) {
        const fixed = structuredClone(proposal);
        const fb = fixed.items.find(i => i.id === b.id), fe = fixed.items.find(i => i.id === e.id);
        if (fb) { fb.type = 'leave'; if (fb.timing) fb.timing.durationMinutes = 0; }
        if (fe) fe.type = 'arrive';
        return { proposal: fixed, warnings: [] };
      }
    }
    return { proposal, warnings: [] };
  }
  const trip = structuredClone(proposal), extras = trip.extras || {};
  delete trip.extras;
  const items = trip.items, lastDay = Math.max(...items.map(item => item.day));
  const spec = direction => legs.find(leg => leg?.direction === direction) || { direction, mode: 'train' };
  const outbound = spec('outbound'), back = spec('return');
  const atHome = day => items.find(item => item.day === day && sameCity(item.cityName, origin) && ['leave', 'arrive'].includes(item.type));

  // Day 1 begins at home.
  let start = atHome(0);
  if (!start) {
    const first = items.findIndex(item => item.day === 0);
    const firstPeriod = items[first]?.period ?? 0;
    start = endpoint({ name: outbound.fromName || `${city(origin)}出发`, cityName: city(origin), day: 0, type: 'leave',
      period: Math.min(firstPeriod, periodOf(outbound.departure) ?? firstPeriod), minute: outbound.departure ?? null });
    items.splice(Math.max(0, first), 0, start);
  } else {
    start.type = 'leave';
  }
  // The last day ends back at home, after everything else that day.
  let end = items.findLast(item => item.day === lastDay && item !== start && sameCity(item.cityName, origin) && ['leave', 'arrive'].includes(item.type));
  if (!end) {
    const tail = items.findLastIndex(item => item.day === lastDay);
    const lastPeriod = items[tail]?.period ?? 2;
    end = endpoint({ name: back.toName || `回到${city(origin)}`, cityName: city(origin), day: lastDay, type: 'arrive',
      period: Math.max(lastPeriod, periodOf(back.arrival) ?? lastPeriod), minute: back.arrival ?? null });
    items.splice(tail + 1, 0, end);
  } else {
    end.type = 'arrive';
  }
  // Fill in missing station cards before joining the legs. Never assign a
  // flight time to the first sight or the final lunch.
  const isHub = item => ['arrive', 'leave'].includes(item?.type);
  let after = items[items.indexOf(start) + 1];
  if (outbound.arrival != null && outbound.toName && (!isHub(after) || after === end || after.day !== 0)) {
    const arrive = endpoint({ name: outbound.toName, cityName: groundCity(items, false) || trip.cityName, day: 0,
      type: 'arrive', period: periodOf(outbound.arrival), minute: outbound.arrival });
    items.splice(items.indexOf(start) + 1, 0, arrive);
    after = arrive;
  }
  let before = items[items.indexOf(end) - 1];
  if (back.departure != null && back.fromName && (!isHub(before) || before === start || before === after || before.day !== lastDay)) {
    const leave = endpoint({ name: back.fromName, cityName: groundCity(items, true) || trip.cityName, day: lastDay,
      type: 'leave', period: periodOf(back.departure), minute: back.departure });
    items.splice(items.indexOf(end), 0, leave);
    before = leave;
  }
  if (after && after.day === start.day && after !== end && ['leave', 'arrive'].includes(after.type)) {
    after.type = 'arrive';
  }
  if (before && before.day === end.day && before !== start && ['leave', 'arrive'].includes(before.type)) {
    before.type = 'leave';
  }
  const pairs = [
    after && after.day === start.day ? { from: start, to: after, leg: outbound } : null,
    before && before.day === end.day && before !== start ? { from: before, to: end, leg: back } : null,
  ].filter(Boolean);

  // The ride itself lives on the leg. A station card holds no time of its own: the model sometimes writes the whole
  // train ride as the departure station's stay, and the canvas would then count it twice (广州东站 11:57 + 4h05 stay
  // + 4h05 ride → 厦门站 at 20:07 instead of 16:02).
  for (const { from, to, leg } of pairs) {
    for (const [item, name, minute, action] of [[from, leg.fromName, leg.departure, '出发'], [to, leg.toName, leg.arrival, '到达']]) {
      if (!isHub(item) || item.timing?.locked) continue;
      if (leg.pending) {
        item.time = '班次和时间还没定，出发前再核对一下。';
        delete item.timing;
        continue;
      }
      if (minute == null) continue;
      if (name && item.name !== name) {
        item.name = name;
        delete item.location;
        delete item.placeId;
      }
      item.period = periodOf(minute);
      item.time = label(minute) + ' ' + action;
      item.timing = { startMinute: minute, durationMinutes: 0, locked: false };
    }
    if (from.type === 'leave' && !from.timing?.locked && leg.departure == null) {
      from.timing = { ...(from.timing || {}), durationMinutes: 0 };
    }
  }
  const editor = createTripEditor(trip, { stash: extras.stash || [], connections: extras.connections || [] });
  const warnings = [], queriedAt = now.toISOString();
  for (const { from, to, leg } of pairs) {
    editor.dispatch({ type: 'setTransport', fromId: from.id, toId: to.id, mode: leg.mode });
    const connection = editor.snapshot().connections.find(item => item.fromId === from.id && item.toId === to.id);
    if (connection && leg.duration) {
      const schedule = { ...(leg.trainNo ? { trainNo: leg.trainNo } : {}), ...(leg.departure !== null && leg.departure !== undefined ? { departure: label(leg.departure) } : {}), ...(leg.arrival !== null && leg.arrival !== undefined ? { arrival: label(leg.arrival) } : {}) };
      // Keep the actual citation beside the receipt, even when the model's prose does not cite this leg.
      // The editor preserves it on save and removes it with the schedule when the leg becomes stale.
      const references = (leg.sourceIds || []).map(id => normalizeSource(sources?.get?.(id))).filter(Boolean);
      editor.dispatch({ type: 'resolveTransport', fromId: from.id, toId: to.id, signature: connection.signature,
        result: { durationMinutes: leg.duration, source: references.some(source => source.provider === 'flyai') ? 'flyai' : 'web',
          queriedAt: references[0]?.queriedAt || queriedAt, sourceIds: leg.sourceIds, sources: references,
          candidate: true, ...(Object.keys(schedule).length ? { schedule } : {}) } });
    } else warnings.push({ code: 'INTERCITY_UNVERIFIED', message: `${from.name} → ${to.name} 的${leg.mode === 'flight' ? '航班' : '车次'}还没查到可靠班次，出发前请在 12306 或航司查票。` });
  }
  const snapshot = editor.snapshot();
  return { proposal: { ...structuredClone(snapshot.trip), extras: { ...structuredClone(extras), stash: structuredClone(snapshot.stash), connections: structuredClone(snapshot.connections) } }, warnings };
}
