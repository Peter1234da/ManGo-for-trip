import { catalogCity, catalogPlaceStem } from './place-identity.mjs';
import { TripError } from './trip-document.mjs';

const baseFields = 'p.id,p.city,p.name,p.aliases,p.province,p.district,p.adcode,p.updated_at';
const geoFields = `${baseFields},p.lng,p.lat,p.crs,p.amap_poi_id,p.geo_status,p.geo_checked_at,p.area_poi`;
const cityName = value => catalogCity(clean(value, 60));
function clean(value, max, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw new TripError(400, '景点目录字段需要文本。');
  const result = value.normalize('NFKC').trim();
  if ((required && !result) || result.length > max || /[\u0000-\u001f\u007f]/.test(result)) throw new TripError(400, '景点目录字段为空、过长或含无效字符。');
  return result;
}
function placeId(value) {
  if (typeof value !== 'string') throw new TripError(400, '请提供景点编号。');
  const id = value.trim();
  if (!id || id.length > 100) throw new TripError(400, '景点编号为空或超过 100 个字符。');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(id)) throw new TripError(400, '景点编号仅支持字母、数字及 . _ : -，并以字母或数字开头。');
  return id;
}
function view(row) {
  const hasCoords = typeof row.lng === 'number' && Number.isFinite(row.lng)
    && typeof row.lat === 'number' && Number.isFinite(row.lat);
  return {
    id: row.id, city: row.city, name: row.name, aliases: JSON.parse(row.aliases),
    province: row.province || null, district: row.district || null, adcode: row.adcode || null, updatedAt: row.updated_at || null,
    ...(hasCoords ? {
      lng: row.lng,
      lat: row.lat,
      ...(row.crs ? { crs: row.crs } : {}),
      ...(row.amap_poi_id ? { amapPoiId: row.amap_poi_id } : {}),
      ...(row.area_poi != null ? { areaPoi: Boolean(row.area_poi) } : {}),
    } : {}),
    ...(row.geo_status ? { geoStatus: row.geo_status } : {}),
  };
}
function integer(value, fallback, max) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new TripError(400, '景点目录分页参数无效。');
  return n;
}

// The database is the catalog of record. Photo/card catalogs neither authorize
// knowledge associations nor limit which real destinations can be registered.
export function createKnowledgeCatalog(db) {
  function requireDb() { if (!db) throw new TripError(503, '景点目录数据库尚未就绪。'); }
  let selectFields = geoFields;
  async function rows(sql, params = []) {
    requireDb();
    return (await db.prepare(sql).bind(...params).all()).results || [];
  }
  async function selectPlaceRows(tailSql, params = []) {
    try {
      return await rows(`SELECT ${selectFields} FROM knowledge_places p ${tailSql}`, params);
    } catch (error) {
      if (selectFields !== baseFields && /no such column/i.test(String(error?.message || ''))) {
        selectFields = baseFields;
        return rows(`SELECT ${selectFields} FROM knowledge_places p ${tailSql}`, params);
      }
      throw error;
    }
  }
  function filters(input) {
    const conditions = [], params = [];
    for (const key of ['city', 'province', 'district', 'adcode']) {
      const value = key === 'city' ? cityName(input[key]) : clean(input[key], 80);
      if (value) { conditions.push(`p.${key}=?`); params.push(value); }
    }
    return { conditions, params };
  }

  async function resolvePlace(input = {}) {
    const { conditions, params } = filters(input);
    const regionConditions = [...conditions], regionParams = [...params];
    const name = clean(input.name, 160);
    if (!input.placeId && !name) return { candidates: [], error: '请提供景点编号，或城市和准确景点名。' };
    if (input.placeId) { conditions.push('p.id=?'); params.push(placeId(input.placeId)); }
    if (name) {
      conditions.push('(p.name=? COLLATE NOCASE OR EXISTS (SELECT 1 FROM json_each(p.aliases) a WHERE a.value=? COLLATE NOCASE))');
      params.push(name, name);
    }
    let found = (await selectPlaceRows(`WHERE ${conditions.join(' AND ')} ORDER BY p.city,p.name,p.id LIMIT 21`, params)).map(view);
    if (!found.length && !input.placeId && name && regionConditions.length) {
      const stem = catalogPlaceStem(name, input.city);
      if (stem.length >= 2) {
        const nearby = (await selectPlaceRows(`WHERE ${regionConditions.join(' AND ')} AND (instr(lower(p.name),lower(?))>0 OR EXISTS (SELECT 1 FROM json_each(p.aliases) a WHERE instr(lower(a.value),lower(?))>0)) ORDER BY p.city,p.name,p.id LIMIT 60`, [...regionParams, stem, stem])).map(view);
        found = nearby.filter(place => [place.name, ...place.aliases].some(candidate => catalogPlaceStem(candidate, place.city) === stem));
      }
    }
    if (found.length !== 1) return {
      candidates: found.slice(0, 20), ...(found.length > 20 ? { moreCandidates: true } : {}),
      error: found.length ? '景点名称存在歧义，请补充城市、区县或使用景点编号。' : '景点未在当前数据库目录匹配，请先登记准确景点，不会借用其他城市同名地点。',
    };
    return { place: found[0] };
  }

  async function searchPlaces(input = {}) {
    const { conditions, params } = filters(input);
    const query = clean(input.query, 160);
    if (query) {
      conditions.push('(p.id=? OR instr(lower(p.name),lower(?))>0 OR EXISTS (SELECT 1 FROM json_each(p.aliases) a WHERE instr(lower(a.value),lower(?))>0))');
      params.push(query, query, query);
    }
    const limit = Math.max(1, integer(input.limit, 30, 100)), offset = integer(input.offset, 0, 1000000);
    const found = (await selectPlaceRows(`${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''} ORDER BY p.city,p.name,p.id LIMIT ? OFFSET ?`, [...params, limit + 1, offset])).map(view);
    const places = found.slice(0, limit);
    return { status: places.length ? 'ok' : 'empty', places, limit, offset, nextOffset: found.length > limit ? offset + limit : null };
  }

  async function getPlacesByIds(ids) {
    if (!Array.isArray(ids) || ids.length > 500) throw new TripError(400, '每次最多查询 500 个景点编号。');
    const unique = [...new Set(ids.map(placeId))], found = [];
    // Leave headroom under D1's bound-parameter ceiling.
    for (let start = 0; start < unique.length; start += 80) {
      const batch = unique.slice(start, start + 80);
      found.push(...(await selectPlaceRows(`WHERE p.id IN (${batch.map(() => '?').join(',')})`, batch)).map(view));
    }
    return found;
  }

  async function hasPlaceIds(ids) {
    return ids.length > 0 && (await getPlacesByIds(ids)).length === new Set(ids).size;
  }

  async function upsertPlaces(input = {}) {
    requireDb();
    if (!Array.isArray(input.places) || input.places.length < 1 || input.places.length > 50) throw new TripError(400, '每批登记或更新 1 至 50 个景点。');
    const places = input.places.map(value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TripError(400, '景点需要对象格式。');
      const id = placeId(value.id), city = cityName(clean(value.city, 60, true)), name = clean(value.name, 160, true);
      if (!city) throw new TripError(400, '请填写景点所在城市。');
      if (value.aliases !== undefined && (!Array.isArray(value.aliases) || value.aliases.length > 40)) throw new TripError(400, '每个景点最多提供 40 个别名。');
      const aliases = [...new Set((value.aliases || []).map(alias => clean(alias, 160, true)))].filter(alias => alias !== name);
      const metadata = {};
      for (const key of ['province', 'district', 'adcode']) if (Object.hasOwn(value, key)) {
        metadata[key] = value[key] === null ? null : clean(value[key], 80) || null;
      }
      if (metadata.adcode != null && !/^\d{6}$/.test(metadata.adcode)) throw new TripError(400, '行政区划代码需为 6 位数字；未知时省略或留空，不能推测。');
      return { id, city, name, aliases, metadata };
    });
    if (new Set(places.map(place => place.id)).size !== places.length) throw new TripError(400, '同一批景点编号不能重复。');
    const existing = new Map((await getPlacesByIds(places.map(place => place.id))).map(place => [place.id, place]));
    for (const place of places) {
      const previous = existing.get(place.id);
      if (previous && (previous.city !== place.city || previous.name !== place.name)) throw new TripError(409, '已有景点编号不能改指另一城市或名称。请使用原名更新别名与地区资料；正式更名或合并需单独迁移已有资料关联。', { placeId: place.id });
      if (previous && new Set([...previous.aliases, ...place.aliases]).size > 40) throw new TripError(400, '合并后的景点别名超过 40 个，请先人工整理目录。');
    }
    const updatedAt = new Date().toISOString();
    const commands = places.map(place => {
      const previous = existing.get(place.id);
      if (!previous) return db.prepare('INSERT INTO knowledge_places (id,city,name,aliases,province,district,adcode,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
        .bind(place.id, place.city, place.name, JSON.stringify(place.aliases), place.metadata.province ?? null, place.metadata.district ?? null, place.metadata.adcode ?? null, updatedAt);
      // Merge aliases in SQL so concurrent maintenance cannot erase another
      // writer's additions; omitted metadata is not an instruction to clear it.
      const assignments = ['aliases=(SELECT json_group_array(value) FROM (SELECT value FROM json_each(knowledge_places.aliases) UNION SELECT value FROM json_each(?)))', 'updated_at=?'];
      const params = [JSON.stringify(place.aliases), updatedAt];
      for (const [key, value] of Object.entries(place.metadata)) { assignments.push(`${key}=?`); params.push(value); }
      return db.prepare(`UPDATE knowledge_places SET ${assignments.join(',')} WHERE id=? AND city=? AND name=?`).bind(...params, place.id, place.city, place.name);
    });
    const receipts = await db.batch(commands);
    const conflicts = places.filter((_, index) => Number(receipts[index]?.meta?.changes) === 0).map(place => place.id);
    const savedIds = places.map(place => place.id).filter(id => !conflicts.includes(id));
    return { status: conflicts.length ? 'partial_conflict' : 'ok', saved: savedIds.length,
      places: await getPlacesByIds(savedIds), conflicts,
      note: conflicts.length ? '部分编号在登记期间发生并发变化，请重新读取目录后处理；其他记录已保存。' : '景点目录已保存，既有编号、来源关联和历史资料保留。地区信息是目录元数据，不代表景点开放或其他旅行事实已核实。' };
  }

  return { resolvePlace, searchPlaces, upsertPlaces, getPlacesByIds, hasPlaceIds };
}
