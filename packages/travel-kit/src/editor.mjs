/**
 * A DOM-free editor for the legacy ManGo trip document.
 * Every operation produces a draft. Only a successful external save may call
 * acknowledgeSave; this module never writes to storage or calls a network API.
 */
export const TRANSPORT_MODES = Object.freeze([
  'unknown', 'walk', 'bicycle', 'car', 'taxi', 'bus', 'metro', 'train', 'flight', 'ferry',
]);

const ITEM_TYPES = new Set(['arrive', 'place', 'rest', 'leave', 'wake', 'food']);
const copy = value => structuredClone(value);
const fingerprint = value => JSON.stringify(value, (_key, entry) =>
  entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]))
    : entry);

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

function assertTarget(trip, day, period) {
  assert(Number.isInteger(day) && day >= 0 && day < trip.dayCount, '目标日期超出行程范围。');
  assert(Number.isInteger(period) && period >= 0 && period <= 2, '目标时段需要为 0、1 或 2。');
}

function assertItem(item) {
  assert(item && typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(item.id), '活动需要有效且稳定的编号。');
  assert(typeof item.name === 'string' && item.name.trim(), '活动需要名称。');
  assert(ITEM_TYPES.has(item.type), '活动类型不正确。');
}

function order(items) {
  return items.sort((a, b) => a.day - b.day || a.period - b.period);
}

/** Length-safe identity: IDs containing underscores cannot collide. */
export function connectionId(fromId, toId) {
  return JSON.stringify([fromId, toId]);
}

/** Natural-language `time` is deliberately not treated as a departure time. */
export function connectionSignature(trip, from, to, mode = 'unknown') {
  const endpoint = item => ({
    id: item.id, day: item.day, period: item.period,
    date: item.date ?? null,
    // `timing` is the shared canvas contract; top-level fields are legacy input.
    startMinute: item.timing?.startMinute ?? item.startMinute ?? null,
    durationMinutes: item.timing?.durationMinutes ?? item.durationMinutes ?? null,
    location: item.location ? {
      id: item.location.id ?? null,
      lng: item.location.lng ?? null,
      lat: item.location.lat ?? null,
      source: item.location.source ?? null,
      crs: item.location.crs ?? null,
    } : null,
  });
  return fingerprint({
    startDate: trip.startDate ?? trip.departureDate ?? trip.date ?? null,
    from: endpoint(from), to: endpoint(to), mode,
  });
}

function validResult(result) {
  return result && Number.isFinite(result.durationMinutes) && result.durationMinutes >= 0 &&
    typeof result.source === 'string' && result.source.trim() &&
    typeof result.queriedAt === 'string' && Number.isFinite(Date.parse(result.queriedAt));
}

/** Keep only the actual adjacent pairs; changed endpoints invalidate estimates. */
export function routeCategory(from, to, mode = 'unknown') {
  const located = item => item.location?.source === 'amap' && item.location.crs === 'GCJ-02' && Number.isFinite(item.location.lng) && Number.isFinite(item.location.lat);
  if (from.day !== to.day) return 'overnight';
  if ([from, to].some(item => item.routeRole === 'context' && !item.placeQuery && !located(item))) return 'context';
  if (located(from) && located(to) && from.location.id && from.location.id === to.location.id) return 'same_place';
  if (['train', 'flight', 'ferry'].includes(mode)) return 'scheduled';
  return 'road';
}
function connect(trip, previous) {
  const old = new Map(previous.map(leg => [connectionId(leg.fromId, leg.toId), leg]));
  const pairs = trip.items.slice(1).map((to, index) => [trip.items[index], to]);
  const keys = new Set(pairs.map(([from, to]) => connectionId(from.id, to.id)));
  let anchor = null;
  for (const item of trip.items) {
    if (anchor && anchor.day !== item.day) anchor = null;
    if (item.routeRole === 'context' && !item.placeQuery && !item.location) continue;
    if (anchor && !keys.has(connectionId(anchor.id, item.id))) pairs.push([anchor, item]);
    anchor = item;
  }
  return pairs.map(([from, to]) => {
    const id = connectionId(from.id, to.id);
    const existing = old.get(id);
    const mode = TRANSPORT_MODES.includes(existing?.mode) ? existing.mode : 'unknown';
    const signature = connectionSignature(trip, from, to, mode);
    const identity = { id, fromId: from.id, toId: to.id, kind: from.day === to.day ? 'travel' : 'overnight', mode, signature, category: routeCategory(from, to, mode) };
    if (existing?.signature === signature && existing.status === 'ready' && mode !== 'unknown' && validResult(existing)) {
      return { ...copy(existing), ...identity };
    }
    const stale = mode !== 'unknown' && (existing?.status === 'stale' || existing?.status === 'ready');
    // Do not copy old distance, duration, provider or receipt after invalidation.
    return { ...identity, durationMinutes: null, status: stale ? 'stale' : 'missing' };
  });
}

function placeItem(trip, item, target) {
  assertTarget(trip, target.day, target.period);
  const placed = { ...item, day: target.day, period: target.period };
  if (target.beforeId != null) {
    const at = trip.items.findIndex(candidate => candidate.id === target.beforeId);
    const anchor = trip.items[at];
    assert(anchor && anchor.day === target.day && anchor.period === target.period, '插入位置需要是目标日期、时段中的活动。');
    trip.items.splice(at, 0, placed);
  } else {
    let last = -1;
    trip.items.forEach((candidate, index) => {
      if (candidate.day === target.day && candidate.period === target.period) last = index;
    });
    trip.items.splice(last < 0 ? trip.items.length : last + 1, 0, placed);
  }
  order(trip.items);
}

function take(items, id) {
  const at = items.findIndex(item => item.id === id);
  assert(at >= 0, `找不到活动：${id}`);
  return items.splice(at, 1)[0];
}

function initialContent(trip, stash, connections) {
  assert(trip && Number.isInteger(trip.dayCount) && trip.dayCount >= 1 && trip.dayCount <= 21, '行程天数需要为 1 至 21。');
  assert(Array.isArray(trip.items) && Array.isArray(stash) && Array.isArray(connections), '活动、暂存区和交通连接需要为数组。');
  const value = copy({ trip, stash, connections });
  const ids = new Set();
  for (const item of [...value.trip.items, ...value.stash]) {
    assertItem(item);
    assert(!ids.has(item.id), `活动编号重复：${item.id}`);
    ids.add(item.id);
  }
  value.trip.items.forEach(item => assertTarget(value.trip, item.day, item.period));
  order(value.trip.items);
  value.connections = connect(value.trip, value.connections);
  return freeze(value);
}

/**
 * Commands return the stable current snapshot; obsolete route responses are
 * no-ops. Route responses do not consume an undo step intended for user edits.
 */
export function createTripEditor(trip, { stash = [], connections = [], baseline, history } = {}) {
  let content = initialContent(trip, stash, connections);
  const restore = entry => {
    assert(entry && typeof entry === 'object', '编辑历史格式不正确。');
    return initialContent(entry.trip, entry.stash, entry.connections);
  };
  let savedContent = baseline === null ? null : baseline === undefined ? content : restore(baseline);
  let savedFingerprint = savedContent ? fingerprint(savedContent) : null;
  if (history !== undefined) assert(history?.schemaVersion === 1 &&
    Array.isArray(history.past) && Array.isArray(history.future) && Array.isArray(history.checkpointPast), '编辑历史格式不正确。');
  const past = (history?.past || []).map(restore).slice(-50);
  const future = (history?.future || []).map(restore).slice(-50);
  let checkpointPast = (history?.checkpointPast || []).map(restore).slice(-3);
  // A restored unsaved draft is one change from its saved baseline, even when
  // it predates operation-history persistence.
  if (history === undefined && savedContent && fingerprint(content) !== savedFingerprint) past.push(savedContent);
  let version = 0, editSequence = 0;
  const pastSteps = past.map(() => 0);
  let saveSequence = 0;
  let acknowledgedSequence = 0;
  let acknowledgedRevision = Number.isInteger(trip.revision) ? trip.revision : -1;
  const listeners = new Set(), pendingSaves = new Map();
  const editorId = globalThis.crypto.randomUUID();
  let currentSnapshot;

  function refresh(notify = true) {
    currentSnapshot = freeze({
      ...content, version,
      dirty: fingerprint(content) !== savedFingerprint,
      canUndo: past.length > 0, canRedo: future.length > 0,
    });
    if (notify) for (const listener of listeners) listener(currentSnapshot);
    return currentSnapshot;
  }

  function commit(next, { history = true } = {}) {
    if (fingerprint(next) === fingerprint(content)) return currentSnapshot;
    if (history) {
      past.push(content); pastSteps.push(++editSequence);
      if (past.length > 50) { past.shift(); pastSteps.shift(); }
      future.length = 0;
    }
    content = freeze(next);
    version++;
    return refresh();
  }

  function dispatch(command) {
    assert(command && typeof command.type === 'string', '请提供编辑操作。');
    if (command.type === 'resolveTransport') {
      const id = connectionId(command.fromId, command.toId);
      const at = content.connections.findIndex(leg => leg.id === id);
      const leg = content.connections[at];
      if (!leg || leg.signature !== command.signature || leg.mode === 'unknown') return currentSnapshot;
      assert(validResult(command.result), '交通结果需要有效耗时、来源和查询时间。');
      // Two refreshes may overlap without changing the pair or mode. Do not let
      // a delayed older receipt replace a more recent estimate for that pair.
      if (leg.status === 'ready' && Date.parse(leg.queriedAt) > Date.parse(command.result.queriedAt)) return currentSnapshot;
      const next = copy(content);
      const { id: legId, fromId, toId, kind, mode, signature, category } = leg;
      next.connections[at] = { ...copy(command.result),
        id: legId, fromId, toId, kind, mode, signature, category, status: 'ready' };
      return commit(next, { history: false });
    }
    const next = copy(content);
    switch (command.type) {
      case 'move': {
        const item = next.trip.items.find(candidate => candidate.id === command.itemId);
        assert(item, `找不到活动：${command.itemId}`);
        assertTarget(next.trip, command.day, command.period);
        if (command.beforeId === command.itemId && item.day === command.day && item.period === command.period) return currentSnapshot;
        placeItem(next.trip, take(next.trip.items, command.itemId), command);
        break;
      }
      case 'insert': {
        assertItem(command.item);
        assert(![...next.trip.items, ...next.stash].some(item => item.id === command.item.id), `活动编号重复：${command.item.id}`);
        placeItem(next.trip, copy(command.item), command);
        break;
      }
      case 'stash':
        next.stash.push(take(next.trip.items, command.itemId));
        break;
      case 'restore':
        placeItem(next.trip, take(next.stash, command.itemId), command);
        break;
      case 'update': {
        assert(command.patch && typeof command.patch === 'object' && !Array.isArray(command.patch), '请提供需要更新的活动字段。');
        assert(!['id', 'day', 'period'].some(key => Object.hasOwn(command.patch, key)), '编号不能修改；调整日期和时段请使用 move。');
        const at = next.trip.items.findIndex(item => item.id === command.itemId);
        assert(at >= 0, `找不到活动：${command.itemId}`);
        next.trip.items[at] = { ...next.trip.items[at], ...copy(command.patch) };
        assertItem(next.trip.items[at]);
        break;
      }
      case 'setTransport': {
        assert(TRANSPORT_MODES.includes(command.mode), '交通方式不正确。');
        const leg = next.connections.find(candidate => candidate.id === connectionId(command.fromId, command.toId));
        assert(leg, '仅能修改当前相邻活动之间的交通。');
        if (leg.mode === command.mode) return currentSnapshot;
        leg.mode = command.mode;
        break;
      }
      default:
        throw new TypeError(`未知的编辑操作：${command.type}`);
    }
    next.connections = connect(next.trip, next.connections);
    return commit(next);
  }

  function undo() {
    if (!past.length) return currentSnapshot;
    future.push(content);
    content = past.pop(); pastSteps.pop();
    version++;
    return refresh();
  }

  function redo() {
    if (!future.length) return currentSnapshot;
    past.push(content); pastSteps.push(++editSequence);
    content = future.pop();
    version++;
    return refresh();
  }

  function prepareSave() {
    const sequence = ++saveSequence;
    const token = `${editorId}:${sequence}`;
    pendingSaves.set(token, { sequence, content, editSequence });
    return freeze({ token, trip: copy(content.trip), extras: {
      schemaVersion: 1, stash: copy(content.stash), connections: copy(content.connections),
    } });
  }

  function acknowledgeSave(token, receipt) {
    const prepared = pendingSaves.get(token);
    assert(prepared, '保存凭据不属于此编辑器，或已经确认过。');
    assert(receipt && Number.isInteger(receipt.revision) && receipt.revision >= 0, '请在实际保存成功后提供保存版本。');
    pendingSaves.delete(token);
    // A later save may finish before an earlier response reaches the client.
    if (prepared.sequence < acknowledgedSequence || receipt.revision < acknowledgedRevision) return currentSnapshot;
    acknowledgedSequence = prepared.sequence;
    acknowledgedRevision = receipt.revision;
    const savedNext = receipt.trip
      ? initialContent(receipt.trip, receipt.extras?.stash || [], receipt.extras?.connections || [])
      : prepared.content;
    const changedDuringSave = fingerprint(content) !== fingerprint(prepared.content);
    // One completed editing round becomes one saved-version undo step. The
    // checkpoint is also what discard restores; abandoned edits never return.
    if (savedContent && fingerprint(savedContent) !== fingerprint(prepared.content)) checkpointPast = [...checkpointPast, savedContent].slice(-3);
    savedContent = savedNext;
    savedFingerprint = fingerprint(savedContent);
    // Sequence tags survive the 50-step cap and distinguish a new edit made
    // from an undone value from a pre-request entry with the same contents.
    const subsequent = past.flatMap((entry, index) => pastSteps[index] > prepared.editSequence
      ? [{ content: entry === prepared.content ? savedNext : entry, step: pastSteps[index] }] : []);
    const nextPast = [...checkpointPast.map(entry => ({ content: entry, step: 0 })), ...(changedDuringSave ? subsequent : [])].slice(-50);
    past.splice(0, past.length, ...nextPast.map(entry => entry.content));
    pastSteps.splice(0, pastSteps.length, ...nextPast.map(entry => entry.step));
    for (let index = 0; index < future.length; index++) if (future[index] === prepared.content) future[index] = savedNext;
    if (!changedDuringSave) { content = savedNext; future.length = 0; }
    version++;
    return refresh();
  }

  function replace(trip, { stash = [], connections = [] } = {}) {
    return commit(initialContent(trip, stash, connections));
  }

  function exportHistory() {
    return freeze(copy({ schemaVersion: 1, past, future, checkpointPast }));
  }

  function discard() {
    assert(savedContent, '这份行程尚无已保存版本。');
    content = savedContent;
    past.splice(0, past.length, ...checkpointPast);
    pastSteps.splice(0, pastSteps.length, ...checkpointPast.map(() => 0));
    future.length = 0;
    version++;
    return refresh();
  }

  refresh(false);
  return Object.freeze({
    snapshot: () => currentSnapshot,
    dispatch, replace, undo, redo, discard, exportHistory, prepareSave, acknowledgeSave,
    subscribe(listener) {
      assert(typeof listener === 'function', '订阅者需要为函数。');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}
