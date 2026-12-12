import { routeCategory } from './editor.mjs';
/** Pure projections. Screen coordinates describe sequence, never geographic position. */
const DEFAULT_GEOMETRY = Object.freeze({
  nodeWidth: 240, nodeHeight: 116, nodeGap: 64, columnGap: 88,
  padding: 32, headerHeight: 56,
});
const MODE_LABELS = Object.freeze({
  unknown: '待选方式', walk: '步行', bicycle: '骑行', car: '驾车', taxi: '打车',
  bus: '公交', metro: '地铁', train: '列车', flight: '飞机', ferry: '轮渡',
});
const PERIOD_LABELS = ['上午', '下午', '傍晚'];
const finite = value => typeof value === 'number' && Number.isFinite(value);
const minutes = value => finite(value) && value >= 0 ? value : null;
const known = value => value !== null;
export const formatMinute = value => {
  if (!known(value)) return null;
  const rounded = Math.round(value);
  const days = Math.floor(rounded / 1440);
  const dayMinute = rounded % 1440;
  return `${days ? `次${days === 1 ? '' : days}日 ` : ''}${String(Math.floor(dayMinute / 60)).padStart(2, '0')}:${String(dayMinute % 60).padStart(2, '0')}`;
};
const copy = value => value == null ? value : structuredClone(value);

function tripItems(trip) {
  if (!trip || !Number.isInteger(trip.dayCount) || trip.dayCount < 1 || !Array.isArray(trip.items)) {
    throw new TypeError('画布需要包含 dayCount 和 items 的行程。');
  }
  const ids = new Set();
  for (const item of trip.items) {
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id)
      || !Number.isInteger(item.day) || item.day < 0 || item.day >= trip.dayCount
      || !Number.isInteger(item.period) || item.period < 0 || item.period > 2) {
      throw new TypeError('画布卡片需要唯一编号、有效日期和上午/下午/傍晚时段。');
    }
    ids.add(item.id);
  }
  return trip.items.slice().sort((a, b) => a.day - b.day || a.period - b.period);
}

function geometryFor(input = {}) {
  const geometry = { ...DEFAULT_GEOMETRY };
  for (const key of Object.keys(geometry)) {
    if (input[key] === undefined) continue;
    if (!finite(input[key]) || input[key] <= 0) throw new TypeError(`画布尺寸 ${key} 必须大于零。`);
    geometry[key] = input[key];
  }
  return geometry;
}

function resolution(library, item) {
  const resolved = library?.resolveItem?.(item);
  return { card: resolved?.card || null, asset: resolved?.asset || null };
}

function travelDuration(edge) {
  return edge?.kind === 'travel' && edge.status === 'ready'
    && Object.hasOwn(MODE_LABELS, edge.mode) && edge.mode !== 'unknown'
    ? minutes(edge.durationMinutes) : null;
}

function calculateTiming(items, edgesByPair, dayStart, constraints, warnings) {
  let previous = null;
  return items.map(item => {
    const declared = item.timing || {};
    const explicitStart = minutes(declared.startMinute);
    const duration = minutes(declared.durationMinutes);
    const incoming = previous ? edgesByPair.get(`${previous.id}\u0000${item.id}`) : null;
    const journey = travelDuration(incoming);
    const arrival = previous
      ? known(previous.end) && known(journey) ? previous.end + journey : null
      : minutes(dayStart);
    const locked = declared.locked === true && known(explicitStart);
    let start = null;
    let basis = 'unknown';
    if (known(explicitStart)) {
      start = locked || !known(arrival) ? explicitStart : Math.max(explicitStart, arrival);
      basis = 'explicit';
    } else if (known(arrival)) {
      start = arrival;
      basis = previous ? 'calculated' : 'day_start';
    }
    const end = known(start) && known(duration) ? start + duration : null;
    const issues = [];
    if (!known(duration)) issues.push('duration_missing');
    if (previous && !known(arrival)) issues.push('arrival_unknown');
    if (!known(start)) issues.push('start_unknown');
    if (locked && previous && !known(arrival)) {
      warnings.push({ code: 'locked_time_unverified', itemId: item.id, day: item.day, message: `${item.name || '活动'}的锁定时刻保留；前段耗时尚不足以确认能否赶到。` });
    }
    if (locked && known(arrival) && arrival > start) {
      issues.push('locked_time_conflict');
      warnings.push({ code: 'locked_time_conflict', itemId: item.id, day: item.day, message: `${item.name || '活动'}锁定在 ${formatMinute(start)}，按已有耗时预计 ${formatMinute(arrival)} 才能到达。` });
    }
    if ((known(start) && start >= 1440) || (known(end) && end > 1440)) {
      issues.push('day_overflow');
      warnings.push({ code: 'day_overflow', itemId: item.id, day: item.day, message: `${item.name || '活动'}的安排延伸到次日，请调整当天顺序或时长。` });
    }
    const constraint = constraints?.[item.id];
    if (constraint?.closed === true) {
      warnings.push({ code: 'venue_closed', itemId: item.id, day: item.day,
        message: `${item.name || '地点'}的所提供资料标记为关闭，请核对适用日期。`,
        ...(constraint.sourceId ? { sourceId: constraint.sourceId } : {}), ...(constraint.date ? { date: constraint.date } : {}) });
    } else if (Array.isArray(constraint?.openingWindows) && known(start)) {
      const windows = constraint.openingWindows.filter(window => known(minutes(window.startMinute))
        && known(minutes(window.endMinute)) && window.endMinute > window.startMinute);
      if (windows.length && !windows.some(window => start >= window.startMinute
        && start < window.endMinute && (!known(end) || end <= window.endMinute))) {
        warnings.push({ code: 'opening_hours_conflict', itemId: item.id, day: item.day,
          message: `${item.name || '活动'}的计划时段不在提供的开放窗口内。`,
          ...(constraint.sourceId ? { sourceId: constraint.sourceId } : {}), ...(constraint.date ? { date: constraint.date } : {}) });
      }
    }
    const status = !known(start) ? 'unknown' : issues.length ? 'partial' : 'planned';
    const timing = { startMinute: start, endMinute: end, durationMinutes: duration,
      arrivalMinute: arrival, locked, basis, status, issues,
      label: known(start)
        ? `${locked ? '锁定' : '计划'} ${formatMinute(start)}${known(end) ? `–${formatMinute(end)}` : ''}${issues.includes('arrival_unknown') ? ' · 前段耗时待查' : ''}${!known(duration) ? ' · 停留待定' : ''}`
        : `${PERIOD_LABELS[item.period]} · 时间待定`,
      note: typeof item.time === 'string' ? item.time : '',
    };
    // An infeasible or unverified anchor cannot turn later times into a verified chain.
    previous = { id: item.id, end: issues.includes('locked_time_conflict') || issues.includes('arrival_unknown') ? null : end };
    return timing;
  });
}

/**
 * Label position for a same-day leg that skips context cards (e.g. 抵达昆明 →
 * 昆明老街 over 米线午餐): the gap above `to`, where it reads as "how you get
 * here". The skipped card's own legs are context legs and carry no label.
 */
function bridgeLabelPoint(to, geometry) {
  return { x: to.x + geometry.nodeWidth / 2, y: to.y - geometry.nodeGap / 2 };
}

// Read-only consumers need the same post-route minutes and warnings as the
// canvas, without copying artwork, evidence, and SVG paths for every stop.
function projectTiming(items, dayCount, connections, options) {
  const groups = Array.from({ length: dayCount }, () => []);
  const warnings = [], byId = new Map();
  for (const item of items) groups[item.day].push(item);
  const edgesByPair = new Map(connections.map(edge => [`${edge.fromId}\u0000${edge.toId}`, edge]));
  groups.forEach((group, day) => {
    const times = calculateTiming(group, edgesByPair, options.dayStartMinutes?.[day], options.constraints, warnings);
    group.forEach((item, index) => byId.set(item.id, times[index]));
  });
  return { groups, warnings, byId };
}

export function buildTripTiming({ trip, connections = [] }, options = {}) {
  const { warnings, byId } = projectTiming(tripItems(trip), trip.dayCount, connections, options);
  return { warnings, byId };
}

/**
 * Render data only. Explicit timing is a plan, never proof of opening/booking.
 * item.time is preserved as a note and is not parsed. constraints must already
 * be selected for the intended travel date by the caller.
 */
export function buildCanvasModel(snapshot, options = {}) {
  const trip = snapshot?.trip;
  const items = tripItems(trip);
  const geometry = geometryFor(options.geometry);
  const { nodeWidth, nodeHeight, nodeGap, columnGap, padding, headerHeight } = geometry;
  const connections = Array.isArray(snapshot.connections) ? snapshot.connections : [];
  const { groups, warnings, byId: timingById } = projectTiming(items, trip.dayCount, connections, options);
  const days = [];
  const nodes = [];
  let contentBottom = padding + headerHeight + nodeHeight;
  for (let day = 0; day < trip.dayCount; day++) {
    const group = groups[day];
    const x = padding + day * (nodeWidth + columnGap);
    const nodeIds = [];
    group.forEach((item, index) => {
      const y = padding + headerHeight + index * (nodeHeight + nodeGap);
      const { card, asset } = resolution(options.library, item);
      nodes.push({ id: item.id, day, period: item.period, index,
        x, y, width: nodeWidth, height: nodeHeight, item: copy(item),
        card: copy(card), asset: copy(asset), timing: timingById.get(item.id) });
      nodeIds.push(item.id);
      contentBottom = Math.max(contentBottom, y + nodeHeight);
    });
    days.push({ day, label: `第 ${day + 1} 天`, cityName: [...new Set(group.map(item => item.cityName).filter(Boolean))].join(' → ') || trip.cityName || '',
      x, y: padding, width: nodeWidth, headerHeight, height: 0, nodeIds });
  }
  const byId = new Map(nodes.map(node => [node.id, node]));
  const edges = [];
  let lowerLane = 0;
  let edgeBottom = contentBottom;
  for (const connection of connections) {
    const from = byId.get(connection.fromId), to = byId.get(connection.toId);
    if (!from || !to) continue;
    const overnight = connection.kind === 'overnight' || from.day !== to.day;
    const start = { x: from.x + nodeWidth / 2, y: from.y + nodeHeight };
    const end = { x: to.x + nodeWidth / 2, y: to.y };
    let path, midpoint, angle;
    if (overnight) {
      const bottom = contentBottom + 24 + lowerLane++ * 20;
      const gutter = to.x - columnGap / 2;
      const top = to.y - Math.min(24, headerHeight / 2);
      path = `M ${start.x} ${start.y} L ${start.x} ${bottom} L ${gutter} ${bottom} L ${gutter} ${top} L ${end.x} ${top} L ${end.x} ${end.y}`;
      midpoint = { x: (start.x + gutter) / 2, y: bottom };
      angle = gutter >= start.x ? 0 : 180;
      edgeBottom = Math.max(edgeBottom, bottom);
    } else if (to.index - from.index > 1) {
      // Bridges over skipped context cards run in the column gap, not through them.
      const laneX = from.x + nodeWidth + Math.min(28, columnGap / 3);
      const side = from.x + nodeWidth, startY = from.y + nodeHeight / 2, endY = to.y + nodeHeight / 2;
      path = `M ${side} ${startY} Q ${laneX} ${startY} ${laneX} ${startY + 14} L ${laneX} ${endY - 14} Q ${laneX} ${endY} ${side} ${endY}`;
      midpoint = bridgeLabelPoint(to, geometry);
      angle = 90;
    } else {
      const middleY = (start.y + end.y) / 2;
      path = `M ${start.x} ${start.y} C ${start.x} ${middleY} ${end.x} ${middleY} ${end.x} ${end.y}`;
      midpoint = { x: (start.x + end.x) / 2, y: middleY };
      angle = Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI;
    }
    const mode = Object.hasOwn(MODE_LABELS, connection.mode) ? connection.mode : 'unknown';
    const durationMinutes = overnight ? null : travelDuration(connection);
    const status = overnight ? connection.status : known(durationMinutes) ? 'ready' : connection.status === 'stale' ? 'stale' : 'missing';
    const category = routeCategory(from.item, to.item, mode);
    const label = category === 'scheduled' && known(durationMinutes) && connection.schedule ? `${connection.schedule.trainNo || MODE_LABELS[mode]} · ${connection.schedule.departure || ''}–${connection.schedule.arrival || ''} · 候选未预订` : category === 'context' ? '行程说明衔接 · 非道路' : category === 'same_place' ? '同一地点内安排' : category === 'scheduled' && !known(durationMinutes) ? `${MODE_LABELS[mode]} · 班次待确认` : overnight ? '跨日衔接'
      : `${MODE_LABELS[mode]} · ${known(durationMinutes) ? `约 ${Math.round(durationMinutes)} 分钟` : status === 'stale' ? '耗时待更新' : '耗时待查'}`;
    if (!overnight && !['context', 'same_place'].includes(category) && !known(durationMinutes)) warnings.push({ code: category === 'scheduled' ? 'schedule_missing' : status === 'stale' ? 'route_stale' : 'route_missing', edgeId: connection.id, day: from.day, message: `${from.item.name} → ${to.item.name}：${label}` });
    edges.push({ id: connection.id, fromId: from.id, toId: to.id,
      kind: overnight ? 'overnight' : 'travel', mode, durationMinutes, status, category,
      path, midpoint, angle, label, asset: overnight ? null : copy(options.library?.transport?.(mode) || null),
      ...(connection.source ? { source: copy(connection.source) } : {}),
      ...(connection.queriedAt ? { queriedAt: connection.queriedAt } : {}),
      ...(connection.schedule ? { schedule: copy(connection.schedule) } : {}) });
  }
  for (const day of days) day.height = contentBottom + nodeGap - day.y;
  return { days, nodes, edges, stash: copy(snapshot.stash || []), geometry, warnings,
    bounds: { x: 0, y: 0, width: padding * 2 + trip.dayCount * nodeWidth + (trip.dayCount - 1) * columnGap,
      height: Math.max(contentBottom + nodeGap, edgeBottom + padding) } };
}

/** Takes viewport-relative coordinates; apply the same camera used to render. */
export function screenToCanvas(point, camera) {
  if (!finite(point?.x) || !finite(point?.y) || !finite(camera?.x) || !finite(camera?.y)
    || !finite(camera?.zoom) || camera.zoom <= 0) throw new TypeError('需要有效的指针坐标和大于零的画布缩放。');
  return { x: (point.x - camera.x) / camera.zoom, y: (point.y - camera.y) / camera.zoom };
}

/** Excludes the dragged item so beforeId is never its own ID. */
export function hitTestDrop(model, point, { draggedItemId } = {}) {
  if (!finite(point?.x) || !finite(point?.y)) return null;
  const day = model.days.find(column => point.x >= column.x && point.x <= column.x + column.width
    && point.y >= column.y + column.headerHeight && point.y <= column.y + column.height);
  if (!day) return null;
  const nodes = model.nodes.filter(node => node.day === day.day && node.id !== draggedItemId).sort((a, b) => a.y - b.y);
  const before = nodes.find(node => point.y < node.y + node.height / 2);
  return before ? { day: day.day, period: before.period, beforeId: before.id }
    : { day: day.day, period: nodes.at(-1)?.period ?? 1 };
}

function publicUrl(value) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

function posterAsset(asset) {
  if (!asset || asset.status !== 'ready' || typeof asset.src !== 'string' || !asset.src) return null;
  const src = asset.src.startsWith('/') && !asset.src.startsWith('//') ? asset.src : publicUrl(asset.src);
  if (!src) return null;
  const output = { id: String(asset.id || ''), name: String(asset.name || ''), kind: asset.kind,
    category: asset.category, src, style: typeof asset.style === 'string' ? asset.style : '' };
  if (asset.sprite && Number.isInteger(asset.sprite.columns) && Number.isInteger(asset.sprite.rows) && Number.isInteger(asset.sprite.index)) {
    output.sprite = { columns: asset.sprite.columns, rows: asset.sprite.rows, index: asset.sprite.index };
  }
  if (asset.attribution) {
    const attribution = asset.attribution;
    output.attribution = {
      ...(publicUrl(attribution.sourceUrl) ? { sourceUrl: publicUrl(attribution.sourceUrl) } : {}),
      ...(publicUrl(attribution.licenseUrl) ? { licenseUrl: publicUrl(attribution.licenseUrl) } : {}),
      ...Object.fromEntries(['author', 'license', 'changes'].filter(key => typeof attribution[key] === 'string').map(key => [key, attribution[key]])),
    };
  }
  return output;
}

function isAccommodation(item, card) {
  const kinds = new Set(['stay', 'hotel', 'lodging', 'accommodation']);
  return item.accommodation === true || item.activityKind === 'stay'
    || kinds.has(item.type) || kinds.has(item.kind) || kinds.has(item.category)
    || /住宿|入住|退房|酒店|旅馆|旅店|宾馆|民宿|客栈|住处|住店|安顿行李|寄存行李/.test(`${item.name || ''} ${card?.name || ''}`);
}

/**
 * Accepts the committed value returned by persistence, not an editor snapshot.
 * Only public display fields and artwork credits are emitted. Private raw
 * descriptions, locations and evidence are never copied into a share payload.
 */
export function buildPosterModel(saved, { library, includeAccommodation = false, includeExactTimes = false } = {}) {
  const revision = saved?.revision;
  if (!(Number.isInteger(revision) && revision >= 1 || typeof revision === 'string' && revision.trim()) || saved?.dirty === true) {
    throw new TypeError('请先确认并保存行程，再使用保存结果中的 revision 制作海报。');
  }
  const trip = saved.trip;
  const items = tripItems(trip);
  const timing = includeExactTimes ? projectTiming(items, trip.dayCount, saved.extras?.connections || [], {}).byId : null;
  const itemsById = new Map(items.map(item => [item.id, item]));
  const credits = new Map();
  const visible = new Set();
  const days = Array.from({ length: trip.dayCount }, (_, day) => ({ day, label: `第 ${day + 1} 天`, stops: [], connections: [] }));
  for (const item of items) {
    const { card, asset } = resolution(library, item);
    const accommodation = isAccommodation(item, card);
    if (accommodation && !includeAccommodation) continue;
    const art = posterAsset(asset);
    const stop = { id: item.id, name: String(card?.name || item.name || '旅行安排'), type: item.type,
      period: item.period, periodLabel: PERIOD_LABELS[item.period],
      ...(card?.id ? { cardId: card.id } : {}), asset: art };
    if (includeExactTimes) {
      const { startMinute, durationMinutes } = timing.get(item.id);
      if (known(startMinute)) stop.startMinute = Math.round(startMinute);
      if (known(durationMinutes)) stop.durationMinutes = durationMinutes;
    }
    days[item.day].stops.push(stop);
    visible.add(item.id);
    if (art?.attribution) credits.set(art.id, { assetId: art.id, ...art.attribution });
  }
  // Hidden accommodation endpoints are not replaced with invented direct routes.
  for (const edge of saved.extras?.connections || []) {
    if (!visible.has(edge.fromId) || !visible.has(edge.toId)) continue;
    const mode = Object.hasOwn(MODE_LABELS, edge.mode) ? edge.mode : 'unknown';
    const fromItem = itemsById.get(edge.fromId), toItem = itemsById.get(edge.toId);
    const overnight = edge.kind === 'overnight' || fromItem.day !== toItem.day;
    const category = routeCategory(fromItem, toItem, mode);
    const art = ['overnight', 'context', 'same_place'].includes(category) ? null : posterAsset(library?.transport?.(mode));
    const durationMinutes = overnight ? null : travelDuration(edge);
    days[fromItem.day].connections.push({ fromId: edge.fromId, toId: edge.toId,
      kind: overnight ? 'overnight' : 'travel', category, fromName: fromItem.name, toName: toItem.name, mode, durationMinutes,
      label: category === 'context' ? '说明地点未定 · 不单独查询道路' : category === 'same_place' ? '同一地点内安排 · 无需跨区交通' : category === 'scheduled' ? `${edge.schedule?.trainNo || MODE_LABELS[mode]}${includeExactTimes && edge.schedule ? ` · ${edge.schedule.departure || ''}–${edge.schedule.arrival || ''}` : ''}` : overnight ? '跨日衔接' : `${MODE_LABELS[mode]}${known(durationMinutes) ? ` · 约 ${Math.round(durationMinutes)} 分钟` : ''}`,
      asset: art });
    if (art?.attribution) credits.set(art.id, { assetId: art.id, ...art.attribution });
  }
  return { title: `${trip.cityName || '旅行'} · ${trip.dayCount} 天行程`, ...(trip.demo ? { demoNotice: '软件演示 · 酒店/车次候选未预订 · 示例时刻' } : {}), revision,
    dayCount: trip.dayCount, days, credits: [...credits.values()],
    privacy: { includeAccommodation: Boolean(includeAccommodation), includeExactTimes: Boolean(includeExactTimes) } };
}
