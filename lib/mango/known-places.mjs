/**
 * 资料库里已经核对过高德坐标的地点（knowledge_places.geo_status='matched'）。
 * 搜地点时先查这里：常见景点不必再花高德的搜索额度，高德额度用完时也照样能上地图。
 */
const bareCity = value => String(value || '').trim().replace(/(?:市|地区|自治州|盟)$/, '');
const fold = value => String(value || '').replace(/[\s·•\-—_()（）]/g, '');

/** 名字对得上的程度：完全一样 3，库里名字是「城市名 + 查询词 + 景区」这类 2，互相包含 1，对不上 0。 */
export function knownPlaceScore(query, name, aliases = [], city = '') {
  const q = fold(query);
  if (q.length < 2) return 0;
  const names = [name, ...aliases].map(fold).filter(Boolean);
  if (names.includes(q)) return 3;
  const prefix = bareCity(city).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const strip = n => n.replace(new RegExp(`^(?:.{2,3}省)?(?:${prefix}市?)?`), '').replace(/(?:旅游景区|风景名胜区|风景区|旅游区|景区)$/, '');
  if (names.some(n => strip(n) === q || strip(n) === strip(q))) return 2;
  // 只接受短的一方至少 3 个字、并占长的一方大半，免得「东湖」认成「东湖海洋世界」。
  if (names.some(n => { const [s, l] = n.length < q.length ? [n, q] : [q, n]; return s.length >= 3 && l.includes(s) && s.length / l.length >= 0.6; })) return 1;
  return 0;
}

export async function findKnownPlaces(db, query, city, limit = 5) {
  const q = fold(query), c = bareCity(city);
  if (!db || q.length < 2 || !c) return [];
  const { results = [] } = await db.prepare(
    `SELECT id,name,aliases,city,adcode,district,lng,lat,amap_poi_id FROM knowledge_places
     WHERE geo_status='matched' AND lng IS NOT NULL AND lat IS NOT NULL AND amap_poi_id IS NOT NULL
       AND city=? AND (instr(?, replace(name,' ','')) > 0 OR instr(name, ?) > 0 OR instr(aliases, ?) > 0)
     LIMIT 40`,
  ).bind(c, q, q, q).all().catch(() => ({ results: [] }));
  return results
    .map(row => {
      let aliases = [];
      try { aliases = JSON.parse(row.aliases || '[]'); } catch { /* 坏的别名当没有 */ }
      return { row, score: knownPlaceScore(q, row.name, aliases, c) };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.row.name.length - b.row.name.length)
    .slice(0, limit)
    .map(({ row }) => ({
      id: row.amap_poi_id, name: row.name, address: row.district || '', city: row.city, adcode: row.adcode || '',
      lng: row.lng, lat: row.lat, source: 'amap', crs: 'GCJ-02',
    }));
}
