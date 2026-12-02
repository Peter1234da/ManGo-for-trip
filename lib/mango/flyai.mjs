import { createHash } from 'node:crypto';
import { flyaiToken } from './flyai-contract.mjs';

// Tool names use JS casing; CLI flag spelling comes only from the local references.
const flags = {
  origin: 'origin', destination: 'destination', depDate: 'dep-date',
  seatClassName: 'seat-class-name', depHourStart: 'dep-hour-start',
  depHourEnd: 'dep-hour-end', journeyType: 'journey-type',
};
const clean = (value, max = 100) => typeof value === 'string' || typeof value === 'number'
  ? String(value).replace(/[\r\n]/g, ' ').trim().slice(0, max) : '';
function publicLink(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
function minutes(value) {
  const match = /^(\d+)(?:分钟)?$/.exec(clean(value));
  return match ? Number(match[1]) : null;
}

// 火车票价在 price，机票价在 ticketPrice（国内国际都是），都是 "3357.00" 这样的字符串。
function priceLabel(value) {
  const amount = Number(clean(value, 40));
  return Number.isFinite(amount) && amount > 0 ? `¥${Math.round(amount)}` : '';
}

export function summarizeFlyai(data, command, args, queriedAt = new Date().toISOString()) {
  const query = `${args.origin} → ${args.destination} ${args.depDate}`;
  const base = { provider: 'flyai', query, queriedAt };
  if (data?.status !== 0 || !Array.isArray(data?.data?.itemList)) {
    return { ...base, status: 'unavailable', options: [], sources: [], error: '飞猪暂未返回可用的查询结果。', instruction: '继续调用 search_web 查询这条路线，不要让用户自己查。' };
  }
  const sources = [];
  const options = data.data.itemList.slice(0, 10).map((item, index) => {
    const journey = item.journeys?.[0];
    const segments = (Array.isArray(journey?.segments) ? journey.segments : []).map(segment => ({
      transportNo: clean(segment.marketingTransportNo, 30),
      from: clean(segment.depStationName || segment.depCityName),
      to: clean(segment.arrStationName || segment.arrCityName),
      departure: clean(segment.depDateTime, 30), arrival: clean(segment.arrDateTime, 30),
      duration: clean(segment.duration, 40), seatClassName: clean(segment.seatClassName, 40),
      ...(segment.quantity !== undefined && segment.quantity !== null ? { availability: clean(segment.quantity, 40) } : {}),
    }));
    if (!segments.length) return null;
    const first = segments[0], last = segments.at(-1);
    const duration = clean(journey.totalDuration || item.totalDuration || (segments.length === 1 ? first.duration : ''), 40);
    const jumpUrl = publicLink(item.jumpUrl);
    const option = {
      mode: command === 'search-train' ? 'train' : 'flight',
      transportNo: segments.map(segment => segment.transportNo).filter(Boolean).join(' / '),
      from: first.from, to: last.to, departure: first.departure, arrival: last.arrival,
      duration, durationMinutes: minutes(duration), lowestPrice: priceLabel(item.adultPrice ?? item.price ?? item.ticketPrice),
      ...(segments.length === 1 && first.availability !== undefined ? { availability: first.availability } : {}),
      journeyType: clean(journey.journeyType, 30), segments, jumpUrl, sourceIds: [],
    };
    if (jumpUrl) {
      const id = `flyai-${createHash('sha256').update(`${command}\0${queriedAt}\0${index}\0${jumpUrl}`).digest('hex').slice(0, 24)}`;
      const durationLabel = value => minutes(value) !== null ? `${minutes(value)}分钟` : value;
      const excerpt = segments.map(segment => `${segment.transportNo} ${segment.from} ${segment.departure} 出发，${segment.to} ${segment.arrival} 到达${segment.duration ? `，耗时 ${durationLabel(segment.duration)}` : ''}${segment.seatClassName ? `，${segment.seatClassName}` : ''}${segment.availability !== undefined ? `，查询时余票 ${segment.availability}` : ''}`).join('；')
        + `${duration ? `；全程 ${durationLabel(duration)}` : ''}${option.lowestPrice ? `；查询时最低价 ${option.lowestPrice}/人` : ''}。价格和余票仅代表查询时结果，未预订。`;
      sources.push({ id, title: '飞猪实时查询', siteName: '飞猪实时查询', url: jumpUrl,
        provider: 'flyai', sourceType: 'operator', isCurrent: true, queriedAt, collectedAt: queriedAt, excerpt });
      option.sourceIds = [id];
    }
    return option;
  }).filter(Boolean);
  const needsFallback = !options.length || options.some(option => !option.sourceIds.length);
  return { ...base, status: !options.length ? 'empty' : needsFallback ? 'partial' : 'ok', options, sources,
    note: '价格、余票仅代表查询时结果，未预订。引用 sources 中的 excerpt；intercity 使用对应 sourceIds，时刻填 HH:mm，航班号也填 trainNo。中转保留各段班号，不把多段拼成一个直达班次。',
    ...(needsFallback ? { instruction: '部分班次没有可引用来源或本次没有结果，继续调用 search_web 查询这条路线，不要让用户自己查。' } : {}) };
}

export async function searchFlyai(command, args, config = {}, signal) {
  const unavailable = error => ({ status: 'unavailable', provider: 'flyai', options: [], sources: [], error,
    instruction: '继续调用 search_web 查询这条路线；正常回答，不要把查询失败推给用户自己处理。' });
  try {
    const base = new URL(config.url);
    if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password || !config.secret) return unavailable('飞猪查询暂未连接。');
    if (!['search-train', 'search-flight'].includes(command) || !args.origin || !args.destination || !/^\d{4}-\d{2}-\d{2}$/.test(args.depDate || '') || Object.keys(args).some(key => !Object.hasOwn(flags, key))) {
      return unavailable('交通查询需要有效的出发地、目的地和出发日期。');
    }
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    if (args.depDate < today) return { status: 'invalid_date', provider: 'flyai', options: [], sources: [],
      error: `出发日期早于今天（${today}），尚未发送飞猪查询。`,
      instruction: '核对当前日期；用户未说年份时取当前日期之后最近的该月日，修正 depDate 后重新调用本工具。只有用户明确查询过去的日期时才改用 search_web 查询历史班次。' };
    await config.beforeRequest?.();
    const token = await flyaiToken(config.secret);
    const response = await fetch(new URL('/flyai', base), {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Mango-Flyai': token },
      body: JSON.stringify({ command, args: Object.fromEntries(Object.entries({ journeyType: 1, ...args }).map(([key, value]) => [flags[key], value])) }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000),
    });
    if (!response.ok) return unavailable('飞猪查询暂时不可用。');
    const result = await response.json();
    if (!result.ok) return unavailable('飞猪本次查询未完成。');
    return summarizeFlyai(result.data, command, args);
  } catch (error) {
    return unavailable(error?.status === 429 ? '飞猪查询次数已达上限。' : '飞猪查询暂时无法连接。');
  }
}

/** 发现页「住宿」的排序：不传就是飞猪自己的综合排行。 */
const FLYAI_HOTEL_SORTS = Object.freeze({ rank: null, rating: 'rate_desc', cheap: 'price_asc' });
const FLYAI_HOTEL_TYPES = Object.freeze(['酒店', '民宿', '客栈']);

/** 飞猪一家酒店 → 发现页地点卡的形状。评分为 0 表示还没有评分。 */
export function normalizeFlyaiHotel(item, city) {
  const lng = Number(item?.longitude), lat = Number(item?.latitude);
  const score = Number(item?.score ?? item?.rate);
  const price = Number(String(item?.price ?? '').replace(/[^\d.]/g, ''));
  // 飞猪原图常有几 MB；阿里图床认网址后缀，取 480 像素的缩略图（约 30 KB），手机上一下就出来。
  const original = publicLink(String(item?.mainPic ?? '').replace(/^http:/, 'https:'));
  const photo = original && /(^|\.)alicdn\.com$/.test(new URL(original).hostname) && !/_\d+x\d+/.test(original) ? `${original}_480x480q75.jpg` : original;
  return {
    id: `flyai-${clean(item?.shId, 40)}`, name: clean(item?.name, 80), category: clean(item?.star, 20),
    district: clean(item?.interestsPoi, 40), city, address: clean(item?.address, 120),
    rating: Number.isFinite(score) && score > 0 ? score : null, cost: Number.isFinite(price) && price > 0 ? price : null,
    priceLabel: Number.isFinite(price) && price > 0 ? `¥${Math.round(price)}起` : '', review: clean(item?.review, 60),
    openTime: '', photos: photo ? [photo] : [], lng, lat, link: publicLink(item?.detailUrl), source: 'flyai',
    ...(clean(item?.brandName, 30) ? { brand: clean(item.brandName, 30) } : {}),
    ...(clean(item?.decorationTime, 10) ? { renovated: clean(item.decorationTime, 4) } : {}),
  };
}

/** Staycation 挑酒店：预算内先只搜五星、从贵往便宜；心情带了方向（温泉、度假、亲子）才加关键词。不到三家再放宽到四五星、去掉关键词。 */
export function staycationHotelArgs({ city, budget, checkIn, checkOut, hotel = '', keyword = '' }, relaxed = false) {
  const args = { 'dest-name': clean(city, 40), sort: 'price_desc' };
  if (clean(hotel, 40)) { args['key-words'] = clean(hotel, 40); delete args.sort; }
  else if (!relaxed && clean(keyword, 20)) args['key-words'] = clean(keyword, 20);
  const max = Math.round(Number(budget));
  if (!clean(hotel, 40)) {
    args['hotel-stars'] = relaxed ? '4,5' : '5';
    if (Number.isFinite(max) && max >= 100) args['max-price'] = String(max);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(checkIn || '') && /^\d{4}-\d{2}-\d{2}$/.test(checkOut || '') && checkIn < checkOut) {
    args['check-in-date'] = checkIn; args['check-out-date'] = checkOut;
  }
  return args;
}

async function hotelQuery(args, config, signal) {
  const base = new URL(config.url || 'http://invalid');
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password || !config.secret) throw Object.assign(new Error('飞猪住宿暂时没连上，稍后再看看。'), { status: 503 });
  if (!args['dest-name']) throw Object.assign(new Error('请选择城市。'), { status: 400 });
  await config.beforeRequest?.();
  const token = await flyaiToken(config.secret);
  const response = await fetch(new URL('/flyai', base), {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Mango-Flyai': token },
    body: JSON.stringify({ command: 'search-hotel', args }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(40000)]) : AbortSignal.timeout(40000),
  });
  const result = response.ok ? await response.json() : null;
  const items = result?.ok && result.data?.status === 0 && Array.isArray(result.data?.data?.itemList) ? result.data.data.itemList : null;
  if (!items) throw Object.assign(new Error('飞猪这会儿没返回住宿，稍后再看看。'), { status: 502 });
  return items.map(item => normalizeFlyaiHotel(item, args['dest-name'])).filter(p => p.name && p.id !== 'flyai-' && Number.isFinite(p.lng) && Number.isFinite(p.lat));
}

/** 按城市查飞猪酒店，返回发现页的一页地点。查不到就抛错，由调用方告诉用户稍后再试。 */
export async function searchFlyaiHotels({ city, query = '', sort = 'rank', type = '' }, config = {}, signal) {
  const args = { 'dest-name': clean(city, 40) };
  if (clean(query, 40)) args['key-words'] = clean(query, 40);
  if (FLYAI_HOTEL_SORTS[sort]) args.sort = FLYAI_HOTEL_SORTS[sort];
  if (FLYAI_HOTEL_TYPES.includes(type)) args['hotel-types'] = type;
  const places = await hotelQuery(args, config, signal);
  return { city: args['dest-name'], kind: 'stay', places, page: 1, more: false, source: 'flyai', fetchedAt: new Date().toISOString() };
}

/** 微度假的好酒店：城市 + 每晚预算（+ 入住日期、点名的酒店）。 */
export async function searchStaycationHotels(input, config = {}, signal) {
  let places = await hotelQuery(staycationHotelArgs(input), config, signal);
  if (places.length < 3 && !clean(input.hotel, 40)) {
    const more = await hotelQuery(staycationHotelArgs(input, true), config, signal).catch(() => []);
    places = [...places, ...more.filter(p => !places.some(old => old.id === p.id))];
  }
  return { city: clean(input.city, 40), kind: 'stay', places: places.slice(0, 10), page: 1, more: false, source: 'flyai', fetchedAt: new Date().toISOString() };
}

/** 飞猪站内的度假套餐（含早、温泉、下午茶、晚餐……），按关键词搜，比如「酒店名 套餐」。 */
export async function searchFlyaiPackages(query, config = {}, signal) {
  const base = new URL(config.url || 'http://invalid');
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !config.secret) return [];
  await config.beforeRequest?.();
  const token = await flyaiToken(config.secret);
  const response = await fetch(new URL('/flyai', base), {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Mango-Flyai': token },
    body: JSON.stringify({ command: 'keyword-search', args: { query: clean(query, 60) } }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
  });
  const result = response.ok ? await response.json() : null;
  const items = result?.ok && Array.isArray(result.data?.data?.itemList) ? result.data.data.itemList : [];
  return items.map(item => item?.info || item).map(info => {
    const price = Number(String(info?.price ?? '').replace(/[^\d.]/g, ''));
    return { title: clean(info?.title, 80), price: Number.isFinite(price) && price > 0 ? price : null, link: publicLink(info?.jumpUrl) };
  }).filter(item => item.title && item.link);
}
