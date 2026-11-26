/**
 * 发现页的数据：按城市和类别从高德拉一页地点，带照片、评分、人均和营业时间。
 * 高德是唯一来源；评分和人均是高德自己的数据，不是大众点评。结果在本进程缓存一天，翻看同一页不重复计费。
 */

/** 高德 POI 分类码：餐饮、风景名胜、住宿。体验类再加上博物馆、展馆这类科教文化场所。 */
const EXPLORE_KINDS = Object.freeze({
  food: { label: '美食', types: '050000', main: ['餐饮服务'] },
  sight: { label: '景点体验', types: '110000|140100|140200|140300|140400|140500', main: ['风景名胜', '科教文化服务'] },
  stay: { label: '住宿', types: '100000', main: ['住宿服务'] },
});

const DAY = 86400000;
const cache = new Map();
const number = value => {
  const parsed = Number(Array.isArray(value) ? value[0] : value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};
const textOf = value => typeof value === 'string' ? value.trim() : '';
/** 高德分类是「餐饮服务;中餐厅;粤菜馆」，卡片上只要最后一段。 */
const category = type => textOf(type).split('|')[0].split(';').filter(Boolean).pop() || '';
/** 照片地址有的是 http://，放进 https 页面会被浏览器拦掉。 */
const secure = url => /^https?:\/\//.test(url) ? url.replace(/^http:/, 'https:') : '';

export function normalizePoi(p) {
  const [lng, lat] = textOf(p.location).split(',').map(Number);
  const biz = p.biz_ext && typeof p.biz_ext === 'object' ? p.biz_ext : {};
  const photos = (Array.isArray(p.photos) ? p.photos : []).map(photo => secure(textOf(photo?.url))).filter(Boolean).slice(0, 5);
  return {
    id: textOf(p.id), name: textOf(p.name), category: category(p.type),
    address: textOf(p.address), district: textOf(p.adname), city: textOf(p.cityname),
    rating: number(biz.rating), cost: number(biz.cost),
    openTime: textOf(biz.opentime2) || textOf(biz.open_time) || '',
    // 电话可能有好几个，都留着让人挑；tag 是高德的特色/招牌（「小锅米线」），详情里当一句简述。
    tel: textOf(p.tel).split(';')[0] || '', tels: textOf(p.tel).split(';').map(t => t.trim()).filter(Boolean).slice(0, 3),
    tag: textOf(p.tag).split(/[,，;；]/).map(t => t.trim()).filter(Boolean).slice(0, 4).join('、'),
    businessArea: textOf(p.business_area),
    photos, lng, lat, source: 'amap', crs: 'GCJ-02',
  };
}

/**
 * amapFetch(endpoint, params, signal) 与 cloud-api 里的 amap() 同形，已经带好额度检查和 Key。
 * 有评分的排前面、评分高的在先；没照片的排到最后，卡片墙不至于一片空白。
 */
export async function exploreCity(amapFetch, { city, kind, query = '', page = 1 }, signal, now = Date.now()) {
  const spec = EXPLORE_KINDS[kind];
  const cityName = textOf(city).slice(0, 40);
  if (!spec || !cityName) throw Object.assign(new Error('请选择城市和类别。'), { status: 400 });
  const keywords = textOf(query).slice(0, 40);
  const pageNumber = Math.min(5, Math.max(1, Math.floor(Number(page) || 1)));
  const key = JSON.stringify([cityName, kind, keywords, pageNumber]);
  const hit = cache.get(key);
  if (hit && now - hit.at < DAY) return hit.value;
  const data = await amapFetch('/v3/place/text', {
    ...(keywords ? { keywords } : {}), types: spec.types, city: cityName, citylimit: 'true',
    offset: 20, page: pageNumber, extensions: 'all',
  }, signal);
  // 高德会把「酒店里的餐厅」也算进餐饮：只留主分类就是这一类的地点，五星级宾馆不该出现在美食里。
  const places = (data.pois || []).filter(p => spec.main.includes(textOf(p.type).split('|')[0].split(';')[0])).map(normalizePoi).filter(p => p.id && p.name && Number.isFinite(p.lng) && Number.isFinite(p.lat))
    .sort((a, b) => (b.photos.length ? 1 : 0) - (a.photos.length ? 1 : 0) || (b.rating ?? 0) - (a.rating ?? 0));
  const value = { city: cityName, kind, places, page: pageNumber, more: Number(data.count) > pageNumber * 20, source: 'amap', fetchedAt: new Date(now).toISOString() };
  cache.set(key, { at: now, value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}
