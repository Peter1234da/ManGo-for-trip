import { routeCategory } from './editor.mjs';
/** Adapter for the existing same-origin /api/route endpoint. No API key in the UI. */
export function createAmapRouteResolver({ fetchImpl = globalThis.fetch, endpoint = '/api/route' } = {}) {
  return async function resolve(connection, trip, { signal } = {}) {
    const mode = { walk: 'walking', car: 'driving', taxi: 'driving' }[connection.mode];
    const fromItem = trip.items.find(item => item.id === connection.fromId), toItem = trip.items.find(item => item.id === connection.toId);
    if (!mode || !fromItem || !toItem || routeCategory(fromItem, toItem, connection.mode) !== 'road') return null;
    const from = trip.items.find(item => item.id === connection.fromId)?.location;
    const to = trip.items.find(item => item.id === connection.toId)?.location;
    const located = place => place?.source === 'amap' && place.crs === 'GCJ-02' &&
      Number.isFinite(place.lng) && Number.isFinite(place.lat);
    if (!located(from) || !located(to)) return null;
    const response = await fetchImpl(endpoint, { method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, from: [from.lng, from.lat], to: [to.lng, to.lat], fromId: from.id, toId: to.id }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '交通查询未完成。');
    if (!Number.isFinite(data.duration) || data.duration < 0) return null;
    return { durationMinutes: data.duration / 60, distanceMeters: data.distance,
      source: data.source, queriedAt: data.calculatedAt,
      coordinates: data.coordinates, crs: data.crs };
  };
}

/** Call after a drop or mode change. Unsupported/unlocated legs remain unknown. */
export async function refreshTransport(editor, resolver, { signal } = {}) {
  const original = editor.snapshot();
  const pending = original.connections.filter(leg => leg.status !== 'ready' && leg.mode !== 'unknown' && leg.kind === 'travel' && !['context', 'same_place'].includes(leg.category));
  const report = { updated: [], skipped: [], failed: [] };
  // Sequential calls respect the existing AMap server's shared rate limiter.
  for (const leg of pending) {
    if (signal?.aborted) break;
    const now = editor.snapshot();
    if (!now.connections.some(current => current.id === leg.id && current.signature === leg.signature)) {
      report.skipped.push(leg.id); continue;
    }
    try {
      const result = await resolver(leg, now.trip, { signal });
      if (signal?.aborted) break;
      if (!result) { report.skipped.push(leg.id); continue; }
      const before = editor.snapshot();
      editor.dispatch({ type: 'resolveTransport', fromId: leg.fromId, toId: leg.toId, signature: leg.signature, result });
      (editor.snapshot() === before ? report.skipped : report.updated).push(leg.id);
    } catch (error) {
      if (signal?.aborted) break;
      report.failed.push({ id: leg.id, message: error.message || '交通查询未完成。' });
    }
  }
  return report;
}

const TRIP_KEYS = new Set(['title', 'city', 'cityName', 'dayCount', 'items', 'evidence']);
const ITEM_KEYS = new Set(['id', 'name', 'time', 'evidence', 'type', 'day', 'period', 'cityName', 'assetId', 'placeQuery', 'routeRole', 'location']);
const select = (record, keys, include) => Object.fromEntries(Object.entries(record).filter(([key]) => keys.has(key) === include));

/**
 * Legacy /api/trips discards new fields. Persist BOTH outputs transactionally in
 * a future server integration; sending `trip` alone is intentionally insufficient.
 */
export function splitLegacySave(payload) {
  return structuredClone({
    token: payload.token,
    trip: { ...select(payload.trip, TRIP_KEYS, true), items: payload.trip.items.map(item => select(item, ITEM_KEYS, true)) },
    extras: { ...payload.extras, tripFields: select(payload.trip, TRIP_KEYS, false),
      itemFields: Object.fromEntries(payload.trip.items.map(item => [item.id, select(item, ITEM_KEYS, false)])) },
  });
}

/** Rejoin a trip and its extras from the same successful save revision. */
export function mergeLegacySave({ trip, extras, revision }) {
  if (extras?.schemaVersion !== 1) throw new Error('缺少与行程一起保存的扩展数据。');
  return structuredClone({ revision,
    trip: { ...extras.tripFields, ...trip, items: trip.items.map(item => ({ ...extras.itemFields?.[item.id], ...item })) },
    extras: { schemaVersion: 1, stash: extras.stash || [], connections: extras.connections || [] },
  });
}

/** Serializes writes and acknowledges only the exact payload that persisted. */
export function createSaveAction(editor, persist, { revision = 0 } = {}) {
  let queue = Promise.resolve();
  let savedRevision = revision;
  return function save() {
    const payload = editor.prepareSave();
    const operation = queue.then(async () => {
      const receipt = await persist(payload, { expectedRevision: savedRevision });
      editor.acknowledgeSave(payload.token, receipt);
      savedRevision = receipt.revision;
      return { trip: payload.trip, extras: payload.extras, revision: receipt.revision };
    });
    queue = operation.catch(() => {});
    return operation;
  };
}
