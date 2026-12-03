import { catalogCity } from './place-identity.mjs';
import { createHash } from 'node:crypto';
import { TripError } from './trip-document.mjs';
import { executionDate } from './execution.mjs';
import { classificationLabel } from './evidence.mjs';
import { matchPlaceMentions, rankDocuments } from './local-retrieval.mjs';

const fields = ['introduction', 'highlights', 'suggestedDuration', 'entrances', 'routes', 'suitability'];
// 资料里的步行强度只有这三档（见 artifacts 里的模板）。
const walkLevels = { light: '轻松', moderate: '适中', hard: '较累' };
const experienceFieldNames = ['altitude', 'seasonality', 'walkingIntensity', 'food', 'onTheGround'];
const planningFieldNames = ['planningVisit', 'planningEntrancesOfficial', 'planningEntrancesEditorial', 'planningAccess'];
const allFields = [...fields, ...experienceFieldNames, ...planningFieldNames];
const labels = {
  introduction: '介绍', highlights: '看点', suggestedDuration: '建议停留', entrances: '入口', routes: '路线', suitability: '适合人群',
  altitude: '海拔与高反', seasonality: '季节与月份', walkingIntensity: '步行强度', food: '餐饮补给', onTheGround: '实地体感与避坑',
  planningVisit: '游玩时长与时段', planningEntrancesOfficial: '排程入口', planningEntrancesEditorial: '排程入口', planningAccess: '基准车程与换乘',
};
const fieldKinds = {
  introduction: 'identity', altitude: 'features', seasonality: 'best_time',
  walkingIntensity: 'transport', food: 'features', onTheGround: 'pitfall',
  planningVisit: 'best_time', planningEntrancesOfficial: 'transport', planningEntrancesEditorial: 'transport', planningAccess: 'transport',
};
const todLabels = {
  early_morning: '清晨', morning: '上午', midday: '正午', afternoon: '下午', sunset: '日落', evening: '傍晚/夜间', any: '全天皆宜',
};
const entranceRoleLabels = {
  main: '主入口', ticket: '售票处', visitor_center: '游客中心', transfer: '换乘点', exit: '出口', parking: '停车场',
};
const entranceRoles = new Set(Object.keys(entranceRoleLabels));
const dynamicTopics = ['opening', 'reservation', 'price', 'lastDeparture', 'closure'];
const operationalKinds = ['opening_hours', 'price', 'closure', 'transport', 'weather'];
const method = 'local-static-profile-lexical';
const clean = value => typeof value === 'string' ? value.trim() : '';
const stripProfileLabelPrefix = value => typeof value === 'string'
  ? value.trim().replace(/^(?:编辑建议|官方资料摘要|游客经验)\s*[：:]\s*/u, '').trim()
  : '';
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
const now = () => new Date().toISOString();
const unknownField = () => ({ value: '未知', classification: 'unknown', sourceUrls: [], collectedAt: null });
const sourceId = (placeId, field) => `ksp-${placeId}-${field}`;
const empty = (status, error, extra = {}) => ({ status, error, backend: 'local', method, sources: [], facts: [], results: [], missing: [], ...extra });

function publicUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

// Notes retain scope and editorial qualifications. Concrete operating values
// belong to a dated live query, including when supplied in a field's note.
function safeNote(value) {
  const note = clean(value);
  const amountOrClock = /[¥￥]|\d+(?:\.\d+)?\s*元|\d{1,2}[:：]\d{2}|\d{1,2}\s*[时点]/;
  const operating = /票价|门票|收费|价格|放票|开放时间|开放时段|营业时间|开闭|闭馆|闭园|末班|发车|停运|临时关闭|暂停开放/;
  return operating.test(note) && amountOrClock.test(note) ? '' : note;
}

function staticFields(row) {
  const saved = JSON.parse(row.static_json);
  return Object.fromEntries(fields.map(field => {
    const value = saved[field];
    if (!value || typeof value.value !== 'string') return [field, unknownField()];
    const textValue = stripProfileLabelPrefix(value.value);
    const note = safeNote(value.note);
    return [field, {
      value: textValue, classification: value.classification,
      sourceUrls: (Array.isArray(value.sourceUrls) ? value.sourceUrls : []).map(publicUrl).filter(Boolean),
      collectedAt: iso(value.collectedAt), ...(note ? { note } : {}),
    }];
  }));
}

function experienceFields(row) {
  if (!row?.experience_json) return null;
  let saved;
  try { saved = JSON.parse(row.experience_json); } catch { return null; }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  return Object.fromEntries(experienceFieldNames.map(field => {
    const value = saved[field];
    if (!value || typeof value.value !== 'string') return [field, unknownField()];
    const textValue = stripProfileLabelPrefix(value.value);
    const note = safeNote(value.note);
    const base = {
      value: textValue,
      classification: ['official', 'editorial', 'ugc', 'unknown'].includes(value.classification) ? value.classification : 'unknown',
      sourceUrls: (Array.isArray(value.sourceUrls) ? value.sourceUrls : []).map(publicUrl).filter(Boolean),
      collectedAt: iso(value.collectedAt),
      ...(note ? { note } : {}),
    };
    if (field === 'altitude') {
      return [field, {
        ...base,
        minMeters: Number.isFinite(value.minMeters) ? value.minMeters : null,
        maxMeters: Number.isFinite(value.maxMeters) ? value.maxMeters : null,
        altitudeRisk: ['none', 'low', 'medium', 'high'].includes(value.altitudeRisk) ? value.altitudeRisk : null,
      }];
    }
    if (field === 'seasonality') {
      const seasonalNotes = stripProfileLabelPrefix(safeNote(value.seasonalNotes));
      return [field, {
        ...base,
        months: value.months && typeof value.months === 'object' && !Array.isArray(value.months) ? value.months : null,
        bestMonths: Array.isArray(value.bestMonths) ? value.bestMonths.filter(m => Number.isInteger(m) && m >= 1 && m <= 12) : [],
        ...(seasonalNotes ? { seasonalNotes } : {}),
      }];
    }
    if (field === 'walkingIntensity') {
      const stairsOrSlope = stripProfileLabelPrefix(safeNote(value.stairsOrSlope));
      const alternatives = stripProfileLabelPrefix(safeNote(value.alternatives));
      return [field, {
        ...base,
        level: Object.hasOwn(walkLevels, value.level) ? value.level : null,
        walkKm: Number.isFinite(value.walkKm) ? value.walkKm : null,
        ...(stairsOrSlope ? { stairsOrSlope } : {}),
        ...(alternatives ? { alternatives } : {}),
      }];
    }
    if (field === 'food') {
      const insideOptions = stripProfileLabelPrefix(safeNote(value.insideOptions));
      const nearbyArea = stripProfileLabelPrefix(safeNote(value.nearbyArea));
      const localDishes = Array.isArray(value.localDishes) ? value.localDishes.map(clean).filter(Boolean).slice(0, 12) : [];
      return [field, {
        ...base,
        ...(insideOptions ? { insideOptions } : {}),
        ...(nearbyArea ? { nearbyArea } : {}),
        localDishes,
      }];
    }
    return [field, base];
  }));
}

function fieldContent(field, value) {
  if (!value || typeof value.value !== 'string') return '';
  if (!experienceFieldNames.includes(field)) return value.value;
  const extras = [];
  if (field === 'altitude') {
    if (value.minMeters != null || value.maxMeters != null) {
      const range = value.minMeters != null && value.maxMeters != null && value.minMeters !== value.maxMeters
        ? `${value.minMeters}–${value.maxMeters}米`
        : `${value.maxMeters ?? value.minMeters}米`;
      extras.push(`海拔范围：${range}`);
    }
    if (value.altitudeRisk) extras.push(`高反风险：${value.altitudeRisk}`);
  } else if (field === 'seasonality') {
    if (value.bestMonths?.length) extras.push(`最佳月份：${value.bestMonths.join('、')}月`);
    if (value.seasonalNotes) extras.push(`季节补充：${value.seasonalNotes}`);
  } else if (field === 'walkingIntensity') {
    if (value.level) extras.push(`步行强度：${walkLevels[value.level]}`);
    if (value.walkKm != null) extras.push(`参考步程：约${value.walkKm}公里`);
    if (value.stairsOrSlope) extras.push(`台阶坡度：${value.stairsOrSlope}`);
    if (value.alternatives) extras.push(`省力代步：${value.alternatives}`);
  } else if (field === 'food') {
    if (value.insideOptions) extras.push(`景区内餐饮：${value.insideOptions}`);
    if (value.nearbyArea) extras.push(`周边觅食区：${value.nearbyArea}`);
    if (value.localDishes?.length) extras.push(`当地菜品：${value.localDishes.join('、')}`);
  }
  return extras.length ? `${value.value}\n${extras.join('；')}` : value.value;
}

function known(field) {
  return Boolean(field && field.value !== '未知' && clean(field.value)
    && ['official', 'editorial', 'ugc'].includes(field.classification)
    && field.sourceUrls?.length > 0 && field.collectedAt);
}

function fieldSource(row, field, value, queriedAt = now()) {
  if (!known(value)) return null;
  const text = fieldContent(field, value);
  const categoryTitle = classificationLabel(value.classification, { staticTitle: true });
  const sourceType = value.classification === 'official' ? 'official' : value.classification === 'ugc' ? 'experience' : 'other';
  return {
    id: sourceId(row.place_id, field), knowledgeSourceId: sourceId(row.place_id, field),
    placeIds: [row.place_id], placeId: row.place_id, field,
    url: value.sourceUrls[0], sourceUrls: value.sourceUrls,
    title: `${row.name}｜${labels[field]}｜${categoryTitle}`,
    excerpt: text,
    classification: value.classification, classificationLabel: classificationLabel(value.classification),
    ...(value.note ? { note: value.note } : {}),
    sourceType, provider: 'knowledge',
    provenance: 'curated_public_source', knowledgeCategory: 'static_profile', contentKind: 'summary',
    collectedAt: value.collectedAt, queriedAt, originalQueriedAt: value.collectedAt,
    isCurrent: true, version: row.schema_version, documentType: 'text',
    validFrom: null, validUntil: null,
  };
}

function fieldFact(row, field, value, source) {
  return {
    kind: fieldKinds[field] || 'features', field,
    text: value.value, quote: value.value.slice(0, 500), sourceIds: [source.id],
    placeId: row.place_id, subject: { type: 'venue' }, classification: value.classification,
    classificationLabel: classificationLabel(value.classification),
    status: 'sourced', validFrom: null, validUntil: null,
    ...(value.note ? { note: value.note } : {}),
  };
}

function referenceSources(place, references, queriedAt) {
  return references.filter(reference => reference.officialUrl !== '未知').map(reference => ({
    id: `kl-${createHash('sha256').update(`${place.id}\0${reference.topic}\0${reference.officialUrl}`).digest('hex').slice(0, 32)}`,
    knowledgeSourceId: null, url: reference.officialUrl, topic: reference.topic,
    title: `${place.name}｜${reference.topic}动态官方入口（需实时读取）`,
    sourceType: 'official', provider: 'official-reference', knowledgeCategory: 'dynamic_reference', contentKind: 'link',
    queriedAt, collectedAt: null, excerpt: '', placeIds: [place.id], isCurrent: true,
    lastCheckedAt: reference.lastCheckedAt, ...(reference.scope ? { scope: reference.scope } : {}),
  }));
}

function geoFrom(source) {
  if (!source || typeof source.lng !== 'number' || !Number.isFinite(source.lng)
      || typeof source.lat !== 'number' || !Number.isFinite(source.lat)) {
    return null;
  }
  return {
    lng: source.lng,
    lat: source.lat,
    crs: clean(source.crs) || 'GCJ-02',
    amapPoiId: clean(source.amap_poi_id ?? source.amapPoiId) || null,
    areaPoi: Boolean(source.area_poi ?? source.areaPoi),
  };
}

function normalizePlanningMeta(block) {
  const rawCls = ['official', 'editorial', 'unknown'].includes(block?.classification) ? block.classification : 'unknown';
  const quote = safeNote(block?.evidenceQuote);
  // Editorial stays 编辑建议; official without verbatim evidenceQuote is never displayed as official.
  const cls = rawCls === 'official' && quote.length < 8 ? 'editorial' : rawCls;
  return {
    classification: cls,
    classificationLabel: classificationLabel(cls),
    ...(cls === 'official' ? { evidenceQuote: quote } : {}),
    sourceUrls: (Array.isArray(block?.sourceUrls) ? block.sourceUrls : []).map(publicUrl).filter(Boolean),
    collectedAt: iso(block?.collectedAt),
  };
}

function planningFields(row) {
  if (!row?.planning_json) return null;
  let parsed;
  try { parsed = JSON.parse(row.planning_json); } catch { return null; }
  const saved = parsed?.planning && typeof parsed.planning === 'object' ? parsed.planning : parsed;
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;

  const v = saved.visit;
  const visitMeta = normalizePlanningMeta(v);
  const visit = v && visitMeta.classification !== 'unknown'
    && Number.isFinite(v.minHours) && Number.isFinite(v.typicalHours) && Number.isFinite(v.maxHours)
    ? {
        minHours: v.minHours,
        typicalHours: v.typicalHours,
        maxHours: v.maxHours,
        spanDays: Number.isInteger(v.spanDays) && v.spanDays >= 1 ? v.spanDays : 1,
        bestTimeOfDay: Array.isArray(v.bestTimeOfDay) ? v.bestTimeOfDay.filter(t => Object.hasOwn(todLabels, t)) : [],
        ...(safeNote(v.timeOfDayReason) ? { timeOfDayReason: safeNote(v.timeOfDayReason) } : {}),
        ...(typeof v.consistentWithExisting === 'boolean' ? { consistentWithExisting: v.consistentWithExisting } : {}),
        ...visitMeta,
      }
    : null;

  const entrances = (Array.isArray(saved.entrances) ? saved.entrances : []).map(entry => {
    if (!entry || typeof entry !== 'object') return null;
    const name = clean(entry.name);
    if (!name) return null;
    const lng = typeof entry.lng === 'number' && Number.isFinite(entry.lng) ? entry.lng : null;
    const lat = typeof entry.lat === 'number' && Number.isFinite(entry.lat) ? entry.lat : null;
    const note = safeNote(entry.note);
    return {
      name,
      role: entranceRoles.has(entry.role) ? entry.role : 'main',
      amapPoiId: clean(entry.amapPoiId) || null,
      lng,
      lat,
      ...(note ? { note } : {}),
      ...normalizePlanningMeta(entry),
    };
  }).filter(Boolean);

  const primaryEntrance = entrances.find(entry => ['main', 'visitor_center', 'ticket'].includes(entry.role) && entry.lng != null && entry.lat != null)
    || entrances[0] || null;

  const a = saved.access;
  const accessMeta = normalizePlanningMeta(a);
  const access = a && accessMeta.classification !== 'unknown'
    && typeof a.driveMinutes === 'number' && Number.isFinite(a.driveMinutes)
    ? {
        baseName: clean(a.baseName),
        baseAmapPoiId: clean(a.baseAmapPoiId) || null,
        driveMinutes: a.driveMinutes,
        driveKm: typeof a.driveKm === 'number' && Number.isFinite(a.driveKm) ? a.driveKm : null,
        computedBy: clean(a.computedBy) || 'amap_driving',
        computedAt: iso(a.computedAt),
        transferRequired: Boolean(a.transferRequired),
        ...(safeNote(a.transferNote) ? { transferNote: safeNote(a.transferNote) } : {}),
        ...accessMeta,
      }
    : null;

  if (!visit && !entrances.length && !access) return null;
  return { visit, primaryEntrance, entrances, access };
}

function planningSummaryFields(planning) {
  if (!planning) return null;
  const out = {};
  if (planning.visit) {
    const v = planning.visit;
    const tods = v.bestTimeOfDay.map(t => todLabels[t] || t).join('、');
    const reason = stripProfileLabelPrefix(v.timeOfDayReason);
    const parts = [
      `景区内游玩约${v.minHours}–${v.maxHours}小时（典型${v.typicalHours}小时${v.spanDays > 1 ? `，建议分${v.spanDays}天` : ''}）`,
      ...(tods ? [`适宜时段：${tods}`] : []),
      ...(reason ? [reason] : []),
    ];
    out.planningVisit = {
      value: parts.join('；'),
      classification: v.classification,
      sourceUrls: v.sourceUrls,
      collectedAt: v.collectedAt,
      ...(v.evidenceQuote ? { evidenceQuote: v.evidenceQuote } : {}),
    };
  } else out.planningVisit = unknownField();

  const validEnts = (planning.entrances || []).filter(e => e.classification !== 'unknown' && e.sourceUrls?.length && e.collectedAt);
  const formatEntrances = list => list.map(e => {
    const roleZh = entranceRoleLabels[e.role] || '主入口';
    const note = stripProfileLabelPrefix(e.note);
    return `${e.name}（${roleZh}）${note ? '：' + note : ''}`;
  }).join('；');
  const officialEnts = validEnts.filter(e => e.classification === 'official');
  const editorialEnts = validEnts.filter(e => e.classification !== 'official');
  out.planningEntrancesOfficial = officialEnts.length ? {
    value: formatEntrances(officialEnts),
    classification: 'official',
    sourceUrls: [...new Set(officialEnts.flatMap(e => e.sourceUrls))],
    collectedAt: officialEnts[0].collectedAt,
    ...(officialEnts[0].evidenceQuote ? { evidenceQuote: officialEnts[0].evidenceQuote } : {}),
  } : unknownField();
  out.planningEntrancesEditorial = editorialEnts.length ? {
    value: formatEntrances(editorialEnts),
    classification: 'editorial',
    sourceUrls: [...new Set(editorialEnts.flatMap(e => e.sourceUrls))],
    collectedAt: editorialEnts[0].collectedAt,
  } : unknownField();

  if (planning.access) {
    const a = planning.access;
    const dist = a.driveKm != null ? `（约${a.driveKm}公里）` : '';
    const xfer = a.transferRequired ? '需换乘景区交通' : '无需换乘景区交通';
    const xferNote = stripProfileLabelPrefix(a.transferNote);
    out.planningAccess = {
      value: `从${a.baseName}出发车程约${a.driveMinutes}分钟${dist}，${xfer}${xferNote ? '：' + xferNote : ''}`,
      classification: a.classification,
      sourceUrls: a.sourceUrls,
      collectedAt: a.collectedAt,
      ...(a.evidenceQuote ? { evidenceQuote: a.evidenceQuote } : {}),
    };
  } else out.planningAccess = unknownField();

  return out;
}

function placeView(row) {
  const geo = geoFrom(row);
  return {
    id: row.place_id ?? row.id, city: row.city, name: row.name, province: row.province || null,
    district: row.district || null, adcode: row.adcode || null, aliases: Array.isArray(row.aliases) ? row.aliases : JSON.parse(row.aliases || '[]'),
    ...(geo ? { lng: geo.lng, lat: geo.lat, crs: geo.crs, amapPoiId: geo.amapPoiId, areaPoi: geo.areaPoi } : {}),
    ...(row.geo_status ? { geoStatus: row.geo_status } : {}),
  };
}

const profileColumnsBase = 's.place_id,s.schema_version,s.province,s.name,s.static_json,s.updated_at,s.merged_at,p.city,p.aliases,p.district,p.adcode';
const profileColumnsExp = 's.place_id,s.schema_version,s.province,s.name,s.static_json,s.experience_json,s.updated_at,s.merged_at,p.city,p.aliases,p.district,p.adcode';
const profileColumnsFull = 's.place_id,s.schema_version,s.province,s.name,s.static_json,s.experience_json,s.planning_json,s.updated_at,s.merged_at,p.city,p.aliases,p.district,p.adcode,p.lng,p.lat,p.crs,p.amap_poi_id,p.geo_status,p.geo_checked_at,p.area_poi';
const profileColumnFallbacks = [profileColumnsFull, profileColumnsExp, profileColumnsBase];

function profileBundle(row, queriedAt) {
  const values = staticFields(row), experience = experienceFields(row);
  const geo = geoFrom(row), planning = planningFields(row), planningSummaries = planningSummaryFields(planning);
  const sources = [], facts = [];
  for (const field of fields) {
    const source = fieldSource(row, field, values[field], queriedAt);
    if (source) { sources.push(source); facts.push(fieldFact(row, field, values[field], source)); }
  }
  if (experience) for (const field of experienceFieldNames) {
    const source = fieldSource(row, field, experience[field], queriedAt);
    if (source) { sources.push(source); facts.push(fieldFact(row, field, experience[field], source)); }
  }
  if (planningSummaries) for (const field of planningFieldNames) {
    const source = fieldSource(row, field, planningSummaries[field], queriedAt);
    if (source) { sources.push(source); facts.push(fieldFact(row, field, planningSummaries[field], source)); }
  }
  const profile = {
    schemaVersion: row.schema_version, placeId: row.place_id, province: row.province,
    name: row.name, completionStatus: 'ready', static: values, experience,
    updatedAt: row.updated_at, mergedAt: row.merged_at,
  };
  return { place: placeView(row), geo, planning, planningSummaries, profile, sources, facts };
}

function profileText(row, values, experience, planningSummaries) {
  const lines = [
    row.name, row.city, ...JSON.parse(row.aliases || '[]'),
    ...fields.map(field => `${labels[field]}：${values[field].value}${values[field].note ? '\n' + values[field].note : ''}`),
  ];
  if (experience) for (const field of experienceFieldNames) {
    if (!known(experience[field])) continue;
    lines.push(`${labels[field]}：${fieldContent(field, experience[field])}`);
  }
  if (planningSummaries) for (const field of planningFieldNames) {
    if (!known(planningSummaries[field])) continue;
    lines.push(`${labels[field]}：${fieldContent(field, planningSummaries[field])}`);
  }
  return lines.join('\n');
}

export function createScenicProfileService({ db, catalog }) {
  function requireDb() { if (!db) throw new TripError(503, '本地景点静态资料尚未就绪。'); }
  const rows = async (sql, ...params) => (await db.prepare(sql).bind(...params).all()).results || [];
  let columnIdx = 0;
  async function selectProfiles(whereSql = '', ...params) {
    while (columnIdx < profileColumnFallbacks.length) {
      try {
        return await rows(`SELECT ${profileColumnFallbacks[columnIdx]} FROM scenic_profiles s JOIN knowledge_places p ON p.id=s.place_id${whereSql}`, ...params);
      } catch (error) {
        if (columnIdx + 1 < profileColumnFallbacks.length && /no such column/i.test(String(error?.message || ''))) {
          columnIdx++;
          continue;
        }
        throw error;
      }
    }
    return [];
  }
  async function selectOneProfile(placeId) {
    const found = await selectProfiles(' WHERE s.place_id=?', placeId);
    return found[0] || null;
  }
  // One request can query several itinerary stops; reuse names, not old bodies.
  let catalogNames;
  async function namedPlaces(query, city) {
    catalogNames ||= (async () => {
      try {
        const entries = await rows('SELECT id,name,city,province,aliases,district,adcode,lng,lat,crs,amap_poi_id,geo_status,area_poi FROM knowledge_places');
        return entries.map(entry => placeView(entry));
      } catch (error) {
        if (!/no such column/i.test(String(error?.message || ''))) throw error;
        const entries = await rows('SELECT id,name,city,province,aliases FROM knowledge_places');
        return entries.map(entry => ({ ...entry, aliases: JSON.parse(entry.aliases || '[]') }));
      }
    })();
    const places = await catalogNames;
    const named = matchPlaceMentions(query, city ? places.filter(place => place.city === city) : places);
    if (city && !named.matches.length && !named.ambiguous.length) {
      const elsewhere = matchPlaceMentions(query, places);
      named.outsideCity = [...elsewhere.matches.map(match => match.place), ...elsewhere.ambiguous];
    }
    return named;
  }

  async function profileRows(placeIds, city) {
    const conditions = [], params = [];
    if (placeIds) { conditions.push('s.place_id IN (SELECT value FROM json_each(?))'); params.push(JSON.stringify(placeIds)); }
    if (city) { conditions.push('p.city=?'); params.push(city); }
    return selectProfiles(`${conditions.length ? ' WHERE ' + conditions.join(' AND ') : ''} ORDER BY s.place_id`, ...params);
  }

  function profileResponse(selected, query, retrieval, extra = {}) {
    const queriedAt = now();
    const built = selected.map(({ row, ...ranking }) => ({ bundle: profileBundle(row, queriedAt), row, ranking }));
    const results = built.map(({ bundle, row, ranking }) => ({
      place: bundle.place, profile: bundle.profile, sources: bundle.sources, facts: bundle.facts,
      id: row.place_id,
      content: profileText(row, bundle.profile.static, bundle.profile.experience, bundle.planningSummaries),
      ...ranking, retrieval,
    }));
    return { status: results.length ? 'ok' : 'empty', backend: 'local', provider: 'local', method: retrieval,
      query, queriedAt, results, profiles: results.map(result => result.profile),
      ...(built.length === 1 ? {
        profile: built[0].bundle.profile, place: built[0].bundle.place,
        geo: built[0].bundle.geo, planning: built[0].bundle.planning,
      } : {}),
      sources: results.flatMap(result => result.sources), facts: results.flatMap(result => result.facts),
      missing: [], requiresLiveQuery: true, ...extra,
      note: '命中景点名或别名时直接返回完整六项静态模板、已收录体验层与可排程字段（坐标geo、游玩时长visit、主入口与换乘点entrances、基准车程access）；泛需求按景点名、城市、静态与体验字段全文检索。未知保留，官方摘要、编辑建议与游客经验保留分类及出处；动态规则仍按出行日实时核对。' };
  }

  async function namedProfileResponse(query, named, signal) {
    const selected = await profileRows(named.matches.map(match => match.place.id));
    signal?.throwIfAborted();
    const found = new Set(selected.map(row => row.place_id));
    const missingProfiles = named.matches.filter(match => !found.has(match.place.id)).map(match => match.place);
    const singleMissingGeo = !selected.length && missingProfiles.length === 1 ? geoFrom(missingProfiles[0]) : undefined;
    return profileResponse(selected.map(row => ({ row, matchType: 'name',
      matchedName: named.matches.find(match => match.place.id === row.place_id)?.name })), query, 'local-static-profile-name', {
      ...(named.ambiguous.length ? { status: 'ambiguous', candidates: named.ambiguous,
        error: '名称对应多个景点，请用城市或准确景点编号区分。' } : {}),
      missingProfiles,
      ...(singleMissingGeo !== undefined ? { place: missingProfiles[0], geo: singleMissingGeo, planning: null } : {}),
      ...(named.outsideCity?.length ? { outsideCity: named.outsideCity, error: '问题提到的景点与所选城市不一致，请核对城市；未改查其他景点。' } : {}),
    });
  }

  // Code-owned itinerary enrichment uses only names, never keyword fallback.
  async function lookupScenicProfiles(input = {}, signal) {
    requireDb(); signal?.throwIfAborted();
    const query = clean(input.name || input.query), city = catalogCity(clean(input.city));
    if (!query) throw new TripError(400, '请提供景点名称。');
    return namedProfileResponse(query, await namedPlaces(query, city), signal);
  }

  async function references(placeId) {
    const saved = await rows('SELECT topic,official_url,last_checked_at,metadata_json FROM scenic_dynamic_references WHERE place_id=? ORDER BY reference_index', placeId);
    const found = saved.map(row => {
      const metadata = row.metadata_json ? JSON.parse(row.metadata_json) : {};
      const extra = {};
      for (const key of ['scope', 'note', 'login', 'loginRequired', 'requiresLogin']) {
        if (typeof metadata[key] === 'boolean') extra[key] = metadata[key];
        else if (typeof metadata[key] === 'string') {
          const value = safeNote(metadata[key]);
          if (value) extra[key] = value;
        }
      }
      return { topic: row.topic, officialUrl: publicUrl(row.official_url) || '未知',
        lastCheckedAt: iso(row.last_checked_at), ...extra };
    });
    // Repeated topics describe different parts of a combination destination.
    // Preserve them; only fill a wholly missing mandatory topic with unknown.
    for (const topic of dynamicTopics) if (!found.some(reference => reference.topic === topic)) {
      found.push({ topic, officialUrl: '未知', lastCheckedAt: null });
    }
    return found;
  }

  async function lookupPlaceFacts(input = {}) {
    requireDb();
    const match = await catalog.resolvePlace(input);
    if (!match.place) return empty(match.candidates?.length ? 'ambiguous' : 'empty', match.error, { candidates: match.candidates || [] });
    const row = await selectOneProfile(match.place.id);
    const date = executionDate(input.date) || null;
    const dynamicReferences = await references(match.place.id);
    const queriedAt = now(), dynamicSources = referenceSources(match.place, dynamicReferences, queriedAt);
    const live = { date, queryDate: date, requiresLiveQuery: true,
      dynamicQueryStatus: date ? 'requires_live_query' : 'date_required', dynamicReferences, dynamicSources };
    if (!row) {
      const geo = geoFrom(match.place);
      return empty('empty', '景点目录已收录，尚无合并完成的静态资料；需要时另查公开来源。', {
        place: match.place, geo, planning: null, profile: null,
        ...live, sources: dynamicSources, missing: fields,
      });
    }
    const bundle = profileBundle(row, queriedAt);
    const values = bundle.profile.static;
    const requested = Array.isArray(input.fields) ? input.fields : [];
    const missing = [...fields.filter(field => !known(values[field])), ...requested.filter(field => operationalKinds.includes(field))];
    return { status: 'ok', backend: 'local', method,
      place: bundle.place, geo: bundle.geo, planning: bundle.planning, ...live,
      profile: { ...bundle.profile, dynamicReferences },
      sources: [...bundle.sources, ...dynamicSources], facts: bundle.facts,
      missing: [...new Set(missing)], needsReview: operationalKinds,
      note: '返回六项长期静态整理、已收录体验层、坐标与可排程字段（geo/planning）及动态官方查询入口。官方资料摘要、编辑建议和游客经验均不是官网逐字原文（标official的排程字段附evidenceQuote）；编辑建议不得显示成官方，ugc仅代表游客经验而非官方规定。入口的lastCheckedAt只表示链接核对时间，不证明当前票价、开放、预约或末班。确定出行日期后须实时读取官方来源，结果仅用于该次答复或行程。',
    };
  }

  async function searchTravelKnowledge(input = {}, signal) {
    requireDb();
    signal?.throwIfAborted();
    const query = clean(input.query).slice(0, 800);
    if (!query) throw new TripError(400, '请提供静态资料检索问题。');
    const city = catalogCity(clean(input.city));
    if (input.placeId) {
      const match = await catalog.resolvePlace(input);
      if (!match.place) return empty('empty', '指定景点未匹配当前城市目录。');
      return namedProfileResponse(query, { matches: [{ place: match.place, name: match.place.name }], ambiguous: [] }, signal);
    }
    const named = await namedPlaces(query, city);
    if (named.matches.length || named.ambiguous.length || named.outsideCity?.length) return namedProfileResponse(query, named, signal);
    const profiles = await profileRows(null, city);
    const documents = [];
    for (const row of profiles) {
      const values = staticFields(row), experience = experienceFields(row), planningSummaries = planningSummaryFields(planningFields(row));
      const hasType = !input.sourceType
        || fields.some(field => fieldSource(row, field, values[field])?.sourceType === input.sourceType)
        || (experience && experienceFieldNames.some(field => fieldSource(row, field, experience[field])?.sourceType === input.sourceType))
        || (planningSummaries && planningFieldNames.some(field => fieldSource(row, field, planningSummaries[field])?.sourceType === input.sourceType));
      if (!hasType) continue;
      const content = profileText(row, values, experience, planningSummaries);
      documents.push({ id: row.place_id, source_id: row.place_id, title: `${row.city} ${row.name}`,
        content, offset: 0, end_offset: content.length, row });
    }
    signal?.throwIfAborted();
    const limit = Math.max(1, Math.min(12, Math.floor(Number(input.limit) || 8)));
    const ranked = rankDocuments(documents, query, { limit, perSource: 1 });
    return profileResponse(ranked.map(document => ({ row: document.row, score: document.score,
      matchedTerms: document.matchedTerms, matchedOriginalTerms: document.matchedOriginalTerms,
      matchedExpansionTerms: document.matchedExpansionTerms, matchedSynonymTerms: document.matchedSynonymTerms,
      queryCoverage: document.queryCoverage, matchType: document.matchType })), query, method, {
      searchedProfiles: profiles.length, candidateCount: ranked.length, queryTerms: ranked[0]?.queryTerms || [],
    });
  }

  async function readKnowledgeSource(input = {}, signal) {
    requireDb();
    signal?.throwIfAborted();
    const match = new RegExp(`^ksp-(.+)-(${allFields.join('|')})$`).exec(clean(input.sourceId));
    if (!match) return empty('empty', '当前知识读取仅接受静态、体验或排程字段ksp编号；旧资料保留在历史归档，不用于当前回答或执行规则。');
    const row = await selectOneProfile(match[1]);
    if (!row) return empty('empty', '没有找到当前已合并的静态资料。');
    const field = match[2];
    const value = experienceFieldNames.includes(field)
      ? experienceFields(row)?.[field]
      : planningFieldNames.includes(field)
        ? planningSummaryFields(planningFields(row))?.[field]
        : staticFields(row)[field];
    const source = fieldSource(row, field, value);
    if (!source) return empty('empty', '该字段为未知或尚未收录，尚无可引用内容。');
    const fullText = fieldContent(field, value);
    const offset = Math.max(0, Math.floor(Number(input.offset) || 0));
    const maxLength = Math.max(100, Math.min(12000, Math.floor(Number(input.maxLength) || 5000)));
    const pattern = clean(input.pattern).slice(0, 200);
    const position = pattern ? fullText.indexOf(pattern, offset) : offset;
    const patternFound = pattern ? position >= 0 : null;
    const readOffset = pattern && position >= 0 ? Math.max(offset, position - Math.min(200, Math.floor(maxLength / 4))) : offset;
    const content = fullText.slice(readOffset, readOffset + maxLength);
    const resultSource = { ...source, sourceId: source.id, excerpt: content, content };
    return { status: content ? 'ok' : 'empty', backend: 'local', method, mode: 'local',
      source: resultSource, sources: content ? [resultSource] : [], results: content ? [resultSource] : [], facts: [],
      content, pattern: pattern || null, patternFound, offset: readOffset, endOffset: readOffset + content.length,
      nextOffset: readOffset + content.length < fullText.length ? readOffset + content.length : null,
      matches: patternFound ? [{ start_char: position, end_char: position + pattern.length, content }] : [],
      missing: [...(!content ? ['该位置没有可读内容'] : []), ...(patternFound === false ? ['未在此静态字段找到关键词'] : [])],
      note: '读取当前静态或体验整理中的单个字段，不是原网页逐字原文。保留官方资料摘要、编辑建议或游客经验分类和原来源链接；不得从此内容生成开放、票价或临时关闭等执行规则。',
    };
  }

  async function status() {
    requireDb();
    const count = await db.prepare('SELECT COUNT(*) AS profileCount FROM scenic_profiles').first();
    let experienceProfileCount = 0;
    try {
      const expRow = await db.prepare('SELECT COUNT(*) AS experienceProfileCount FROM scenic_profiles WHERE experience_json IS NOT NULL').first();
      experienceProfileCount = expRow?.experienceProfileCount || 0;
    } catch {}
    let planningProfileCount = 0;
    try {
      const planRow = await db.prepare('SELECT COUNT(*) AS planningProfileCount FROM scenic_profiles WHERE planning_json IS NOT NULL').first();
      planningProfileCount = planRow?.planningProfileCount || 0;
    } catch {}
    let geoMatchedPlaceCount = 0;
    try {
      const geoRow = await db.prepare("SELECT COUNT(*) AS geoMatchedPlaceCount FROM knowledge_places WHERE geo_status='matched' AND lng IS NOT NULL AND lat IS NOT NULL").first();
      geoMatchedPlaceCount = geoRow?.geoMatchedPlaceCount || 0;
    } catch {}
    const references = await db.prepare("SELECT COUNT(*) AS dynamicReferenceCount,COALESCE(SUM(CASE WHEN official_url IS NOT NULL AND official_url<>'' AND official_url<>'未知' THEN 1 ELSE 0 END),0) AS knownDynamicReferenceCount FROM scenic_dynamic_references").first();
    const places = await db.prepare('SELECT COUNT(*) AS placeCount FROM knowledge_places').first();
    return { status: count.profileCount ? 'ready' : 'empty', backend: 'local', method,
      ...count, mergedProfileCount: count.profileCount, experienceProfileCount, planningProfileCount, geoMatchedPlaceCount, ...references, ...places,
      directoryOnlyCount: places.placeCount - count.profileCount,
      note: 'ready仅表示已有合并的静态模板，可含未知字段；不表示全部目标已合并或动态运营规则已查证。目录保留，旧资料另存历史归档。',
    };
  }

  return { lookupPlaceFacts, lookupScenicProfiles, searchTravelKnowledge, readKnowledgeSource, status };
}
