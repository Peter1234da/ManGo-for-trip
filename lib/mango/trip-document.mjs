import { normalizeEvidence } from './evidence.mjs';
const itemTypes = new Set(['arrive', 'place', 'rest', 'leave', 'wake', 'food']);

export class TripError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function text(value, max, required = false) {
  if (typeof value !== 'string') {
    if (required) throw new TripError(400, '请完整填写行程名称和卡片信息。');
    return '';
  }
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  if (required && !clean) throw new TripError(400, '请完整填写行程名称和卡片信息。');
  return clean;
}

// Imported catalog IDs are exact lookup keys. Trimming/truncating one can save
// successfully while silently disconnecting the selected card, region or art.
function catalogReference(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TripError(400, `${label}编号无效或超过 ${max} 个字符；请修正素材目录中的编号后再保存。`);
  }
  return value;
}

function location(value) {
  if (!value || value.source !== 'amap' || value.crs !== 'GCJ-02' ||
      !Number.isFinite(value.lng) || !Number.isFinite(value.lat) ||
      Math.abs(value.lng) > 180 || Math.abs(value.lat) > 90) {
    throw new TripError(400, '行程地点需要有效的高德地点和坐标。');
  }
  return {
    id: text(value.id, 80, true), name: text(value.name, 160, true),
    lng: value.lng, lat: value.lat, address: text(value.address, 300),
    city: text(value.city, 80), adcode: text(value.adcode, 20),
    source: 'amap', crs: 'GCJ-02',
  };
}

// These fields are shared by the canvas and the agent. Keep them through saves
// and partial AI edits, rather than silently dropping a user's manual timings.
export function itemExtensions(item) {
  const result = {};
  for (const [key, label] of [['cardId', '景点卡'], ['placeId', '地点'], ['cityId', '地域'], ['foodAssetId', '美食贴图']]) {
    if (item[key] != null && item[key] !== '') result[key] = catalogReference(item[key], 100, label);
  }
  for (const key of ['activityKind', 'date']) {
    if (item[key] != null) result[key] = text(item[key], 100);
  }
  // 酒店卡的实拍图：只收飞猪图床的 https 地址。
  if (typeof item.photoUrl === 'string' && /^https:\/\/img\.alicdn\.com\/[^\s"'<>]{1,300}$/.test(item.photoUrl)) result.photoUrl = item.photoUrl;
  if (item.timing != null) {
    result.timing = {};
    for (const key of ['startMinute', 'durationMinutes']) {
      if (item.timing[key] == null) continue;
      if (!Number.isFinite(item.timing[key]) || item.timing[key] < 0 || item.timing[key] > 10080) throw new TripError(400, '活动时间需要有效的分钟数。');
      result.timing[key] = item.timing[key];
    }
    if (typeof item.timing.locked === 'boolean') result.timing.locked = item.timing.locked;
  }
  for (const key of ['startMinute', 'durationMinutes']) {
    if (Number.isFinite(item[key]) && item[key] >= 0 && item[key] <= 10080) result[key] = item[key];
  }
  return result;
}
export function tripExtensions(input) {
  const result = {};
  if (input.demo != null) {
    const demo = input.demo;
    if (!demo || typeof demo !== 'object' || Array.isArray(demo)) throw new TripError(400, '演示信息格式不正确。');
    result.demo = {
      label: text(demo.label, 300), bookingStatus: text(demo.bookingStatus, 300),
      assumptions: Array.isArray(demo.assumptions) ? demo.assumptions.slice(0, 30).map(value => text(value, 600)) : [],
      hotels: Array.isArray(demo.hotels) ? demo.hotels.slice(0, 21).map(hotel => ({
        name: text(hotel.name, 160, true), status: text(hotel.status, 160),
        ...(Number.isInteger(hotel.nights) && hotel.nights >= 0 && hotel.nights <= 21 ? { nights: hotel.nights } : {}),
        ...(hotel.location ? { location: location(hotel.location) } : {}),
      })) : [],
    };
  }

  for (const key of ['startDate', 'departureDate', 'date']) {
    if (input[key] != null) {
      if (typeof input[key] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input[key]) || !Number.isFinite(Date.parse(input[key])) || new Date(input[key]).toISOString().slice(0, 10) !== input[key]) throw new TripError(400, '出行日期需要使用 YYYY-MM-DD。');
      result[key] = input[key];
    }
  }
  return result;
}

export function normalizeTripDocument(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TripError(400, '请提供完整的旅行行程。');
  }
  const city = text(input.city, 80, true), cityName = text(input.cityName, 80, true);
  if (!Number.isInteger(input.dayCount) || input.dayCount < 1 || input.dayCount > 21) {
    throw new TripError(400, '请明确行程天数，支持 1 至 21 天。');
  }
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 210) {
    throw new TripError(400, '行程需要 1 至 210 张卡片。');
  }
  const ids = new Set();
  const items = input.items.map(item => {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || ids.has(item.id) ||
        !Number.isInteger(item.day) || item.day < 0 || item.day >= input.dayCount ||
        !Number.isInteger(item.period) || item.period < 0 || item.period > 2 || !itemTypes.has(item.type)) {
      throw new TripError(400, '卡片编号、日期或时段不正确。');
    }
    ids.add(item.id);
    return {
      ...itemExtensions(item), id: item.id, name: text(item.name, 160, true), time: text(item.time, 200), evidence: normalizeEvidence(item.evidence),
      type: item.type, day: item.day, period: item.period,
      ...(item.cityName ? {cityName:text(item.cityName,80)} : {}),
      ...(item.assetId ? {assetId:catalogReference(item.assetId,80,'贴图')} : {}),
      ...(item.placeQuery ? {placeQuery:text(item.placeQuery,160)} : {}),
      ...(item.routeRole === 'context' && item.type !== 'place' ? {routeRole:'context'} : {}),
      ...(item.location ? { location: location(item.location) } : {}),
    };
  });
  // Sorting remains stable, preserving the user's order within each time slot.
  items.sort((a, b) => a.day - b.day || a.period - b.period);
  const result = { ...tripExtensions(input), title: text(input.title, 100, true), city, cityName, dayCount: input.dayCount, items, evidence: normalizeEvidence(input.evidence) };
  if (input.extras != null) {
    const extras = input.extras;
    if (extras.schemaVersion !== 1 || !Array.isArray(extras.stash) || !Array.isArray(extras.connections) || extras.stash.length > 210 || extras.connections.length > 210) throw new TripError(400, '画布扩展数据格式不正确。');
    // Stashed cards are still user content. Normalize them with the same rules,
    // but allow their former day to be outside a shortened current trip.
    const stash = extras.stash.length ? normalizeTripDocument({ title: result.title, city, cityName, dayCount: 21, items: extras.stash }).items : [];
    if (stash.some(item => ids.has(item.id))) throw new TripError(400, '暂存卡片不能同时出现在行程里。');
    const connections = extras.connections.filter(leg => leg && ids.has(leg.fromId) && ids.has(leg.toId));
    result.extras = { schemaVersion: 1, stash, connections: structuredClone(connections) };
  }
  return result;
}

