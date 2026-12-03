// 国外地点定位：高德只有国内数据，「明治神宫」查不到、「新宿御苑」会查到台州的一家店。
// 高德不认识的城市（日本、泰国……）改查 OpenStreetMap 的公开地名库 Nominatim。
// 它的使用规定：每秒最多一次请求、要带能认出应用的 User-Agent、结果要缓存。
// 查到的点必须在这座城市附近、名字也对得上（日文汉字、繁体字先折成简体再比），对不上宁可留着「位置待定」。

const ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'ManGo-trip-planner/1.0 (+https://github.com/Peter1234da/ManGo-for-trip)';
const GAP_MS = 1100;
const CITY_RADIUS_KM = 40;

function distanceKm(a, b) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
/** 这座城市的地点：地址里有城市名（东京→东京都，汤泽町→湯沢町），或离城市中心 40 公里内。 */
function inCity(row, city, center) {
  const key = foldPlaceName(city).replace(/(?:都|府|道|县|市|町|村|区)$/u, '');
  if (key.length >= 2 && foldPlaceName(row?.display_name).includes(key)) return true;
  const lat = Number(row?.lat), lng = Number(row?.lon);
  return Number.isFinite(lat) && Number.isFinite(lng) && distanceKm(center, { lat, lng }) <= CITY_RADIUS_KM;
}
const CACHE_MS = 24 * 3600 * 1000;

// 日文新字体 / 繁体 → 简体，只收地名里常见的字。
const VARIANTS = '宮宫銀银澤泽沢泽湯汤濱滨浜滨離离賜赐園园黒黑後后蔦茑書书駅站驛站東东橋桥館馆鉄铁鐵铁際际場场劇剧島岛嶋岛灣湾豊丰豐丰廣广広广區区縣县県县條条樂乐楽乐觀观観观為为爲为龍龙竜龙鳥鸟魚鱼門门開开關关関关閣阁樓楼國国圓圆円圆電电車车線线號号圖图図图層层臺台樹树歷历歴历壽寿齋斋斎斋藝艺芸艺澀涩渋涩黃黄舊旧鎌镰倉仓嵐岚峽峡溫温嶽岳纜缆蘭兰葉叶藥药薬药雲云華华興兴鎮镇莊庄荘庄灘滩濟济済济瀬濑瀨濑淵渊渕渊頭头風风飛飞馬马會会舎舍來来處处処处劍剑剣剑齊齐斉齐營营営营發发発发經经経经綠绿緑绿紅红紀纪繪绘絵绘縄绳繩绳網网練练總总総总聖圣聽听聴听讀读読读語语調调護护讃赞贊赞賀贺貴贵買买賣卖売卖輕轻軽轻農农邊边辺边遠远鄉乡郷乡醫医釣钓鈴铃鍋锅鏡镜長长陽阳隣邻鄰邻階阶雙双雞鸡鶏鸡難难靜静韓韩順顺須须領领頂顶題题類类飯饭餅饼駒驹騎骑髙高鯛鲷鳴鸣鶴鹤鹽盐塩盐麥麦齒齿歯齿龜龟亀龟嶼屿岡冈藏藏蔵藏惠惠恵惠歲岁歳岁戶户戸户檢检櫻樱桜樱欄栏氣气気气濃浓燈灯獨独爐炉稻稻稲稻穗穗穂穗圍围團团団团寶宝實实実实對对対对專专將将尋寻屬属巖岩帶带帯带廳厅庁厅廟庙彌弥從从従从徑径戀恋戰战戦战揚扬權权様样樣样歡欢殘残沖冲漢汉濕湿無无燒烧焼烧爭争狀状獅狮環环產产産产畫画當当盡尽眾众衆众碼码礦矿祿禄禪禅稅税穩稳窯窑競竞筆笔節节範范築筑簡简籠笼糧粮紡纺細细終终結结給给統统絲丝綿绵編编織织續续続续羅罗義义習习聯联腦脑臨临舖铺艦舰萬万蓮莲蕎荞薩萨蟲虫蠣蛎補补見见規规視视親亲覺觉覚觉覽览覧览計计訪访設设詩诗認认誠诚豬猪貓猫貝贝負负財财貨货販贩費费趙赵跡迹躍跃軍军軒轩較较輪轮輸输轉转転转辦办這这連连週周進进運运過过達达違违適适選选遺遗還还醬酱釀酿針针銅铜錢钱銭钱錦锦鍵键鐘钟鍾钟閉闭間间閑闲陣阵陸陆隱隐雜杂雑杂靈灵霊灵響响頁页預预頻频顧顾顯显顕显飼饲餘余駐驻驗验験验體体髮发魯鲁鮮鲜鯨鲸鳳凤鴨鸭鴻鸿鷹鹰麗丽點点峯峰峰峰';
const FOLD = new Map();
for (let i = 0; i + 1 < VARIANTS.length; i += 2) FOLD.set(VARIANTS[i], VARIANTS[i + 1]);

export function foldPlaceName(value) {
  return [...String(value || '').normalize('NFKC').toLowerCase().replace(/[\s·・()（）「」『』【】\-—_,，。.'’]/gu, '')]
    .map(char => FOLD.get(char) || char).join('');
}

/** 名字对得上：折成简体后一样、互相包含，或三个字以上的名字连着三个字相同。拉丁字母的名字整段包含才算。 */
export function overseasNameMatches(wanted, found) {
  const a = foldPlaceName(found), b = foldPlaceName(wanted).replace(/一带|附近|周边/gu, '');
  if (!a || !b) return false;
  if (a === b || a.includes(b) || (b.includes(a) && a.length >= 3)) return true;
  if (/^[\x20-\x7e]+$/.test(b) || b.length < 3) return false;
  for (let i = 0; i + 3 <= b.length; i++) if (a.includes(b.slice(i, i + 3))) return true;
  return false;
}

// 查到的名字只对上一部分（「茑屋书店」之于「代官山茑屋书店」）时，剩下的「代官山」得出现在它的地址里，
// 否则多半是别处的同名连锁店。剩下的只是「温泉街」「公园」这类泛称时不用再核对。
const GENERIC_REST = /^(?:温泉街|温泉乡|商店街|老街|街区|一带|附近|景区|风景区|公园|庭园|车站|站|市场)$/u;
export function overseasPlaceMatches(wanted, found, address = '') {
  if (!overseasNameMatches(wanted, found)) return false;
  const want = foldPlaceName(wanted), got = foldPlaceName(found);
  if (want === got || got.includes(want) || !want.includes(got)) return true;
  const rest = want.split(got).filter(Boolean);
  const where = foldPlaceName(address);
  return rest.every(part => GENERIC_REST.test(part) || where.includes(part));
}

// 国内地图（高德）用 GCJ-02 坐标，OpenStreetMap 给的是 WGS-84，直接放上去会偏几百米，先换算。
export function wgs84ToGcj02(lng, lat) {
  const a = 6378245, ee = 0.00669342162296594323, pi = Math.PI;
  const tLat = (x, y) => -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
    + (20 * Math.sin(6 * x * pi) + 20 * Math.sin(2 * x * pi)) * 2 / 3 + (20 * Math.sin(y * pi) + 40 * Math.sin(y / 3 * pi)) * 2 / 3
    + (160 * Math.sin(y / 12 * pi) + 320 * Math.sin(y * pi / 30)) * 2 / 3;
  const tLng = (x, y) => 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
    + (20 * Math.sin(6 * x * pi) + 20 * Math.sin(2 * x * pi)) * 2 / 3 + (20 * Math.sin(x * pi) + 40 * Math.sin(x / 3 * pi)) * 2 / 3
    + (150 * Math.sin(x / 12 * pi) + 300 * Math.sin(x / 30 * pi)) * 2 / 3;
  const radLat = lat / 180 * pi, magic = 1 - ee * Math.sin(radLat) ** 2, sqrtMagic = Math.sqrt(magic);
  const dLat = tLat(lng - 105, lat - 35) * 180 / ((a * (1 - ee)) / (magic * sqrtMagic) * pi);
  const dLng = tLng(lng - 105, lat - 35) * 180 / (a / sqrtMagic * Math.cos(radLat) * pi);
  return [lng + dLng, lat + dLat];
}

function names(row) {
  const details = row?.namedetails || {};
  return [row?.name, details.name, details['name:zh-Hans'], details['name:zh'], details['name:zh-Hant'], details['name:ja'], details['name:en']]
    .filter(value => typeof value === 'string' && value.trim());
}

/**
 * 一个进程共用一份（请求排队和缓存才管用）。查询时传 isDomesticCity：高德认得这座城市就算国内，国内照旧只查高德。
 * @param {{ fetchImpl?: typeof fetch, now?: () => number, sleep?: (ms: number) => Promise<void> }} options
 */
export function createOverseasPlaces({ fetchImpl = globalThis.fetch, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const cities = new Map(), searches = new Map();
  let queue = Promise.resolve(), last = -Infinity;

  // 所有请求排成一队，两次之间隔开一秒多。
  function request(params, signal) {
    const run = queue.then(async () => {
      const wait = last + GAP_MS - now();
      if (wait > 0) await sleep(wait);
      last = now();
      const url = new URL(ENDPOINT);
      for (const [key, value] of Object.entries({ format: 'jsonv2', 'accept-language': 'zh-CN', namedetails: 1, ...params })) url.searchParams.set(key, String(value));
      const timeout = AbortSignal.timeout(8000);
      const response = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (!response.ok) throw new Error(`地名库返回 ${response.status}`);
      return response.json();
    });
    queue = run.catch(() => {});
    return run;
  }

  /** 城市在国外时返回它的中心点，国内或查不到返回 null。 */
  function cityCenter(city, signal, isDomesticCity = async () => false) {
    const key = foldPlaceName(city);
    if (!key) return Promise.resolve(null);
    const hit = cities.get(key);
    if (hit && now() - hit.at < CACHE_MS) return hit.value;
    const value = (async () => {
      if (await isDomesticCity(city, signal)) return null;
      const [row] = await request({ q: city, limit: 1, addressdetails: 1 }, signal);
      const lat = Number(row?.lat), lng = Number(row?.lon);
      if (!row || ['cn', 'hk', 'mo', 'tw'].includes(row.address?.country_code) || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return { lat, lng, country: row.address?.country_code || '' };
    })();
    cities.set(key, { at: now(), value });
    value.catch(() => cities.delete(key));
    return value;
  }

  /** 在国外城市里查一个地点：最多返回一个核对过的点；城市在国内时返回 null，调用方照旧查高德。
   *  localName 是当地文字的名字（湯畑、ガーラ湯沢），中文名查不到时用它查；返回的名字始终是中文叫法 query。 */
  async function search(query, city, signal, isDomesticCity, localName = '') {
    const center = await cityCenter(city, signal, isDomesticCity).catch(error => { console.warn('[overseas-places] city', city, error?.message || error); return null; });
    if (!center) return null;
    const key = `${foldPlaceName(city)}\0${foldPlaceName(query)}\0${foldPlaceName(localName)}`;
    const hit = searches.get(key);
    if (hit && now() - hit.at < CACHE_MS) return hit.value;
    const value = (async () => {
      // 在全国范围里查，再看是不是这座城市的：地址里带着城市名，或离城市中心不远。
      // 不先按城市圈范围：「草津」先查到的是滋贺的草津市，而草津温泉在群马的草津町。
      // 依次试：当地名字、中文名、去掉「商店街」这类后缀的中文名。每次都是一个请求，查到就停。
      const bare = query.replace(/(?:商店街|温泉街|老街|街区|一带|景区|风景区)$/u, '');
      let row = null;
      for (const q of [...new Set([localName.trim(), query, bare].filter(value => value.length >= 2))]) {
        const rows = await request({ q, limit: 10, countrycodes: center.country }, signal);
        row = (Array.isArray(rows) ? rows : []).find(item => names(item).some(name => overseasPlaceMatches(q, name, item.display_name))
          && inCity(item, city, center));
        if (row) break;
      }
      if (!row) return [];
      const lat = Number(row.lat), lng = Number(row.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
      const local = names(row)[0];
      // 名字用团团说的中文名（核对过是同一个地方），原名和地址放进 address，方便到了当地对照路牌。
      return [{ id: `osm-${String(row.osm_type || '').slice(0, 1)}${row.osm_id}`, name: query, lng, lat,
        address: (String(row.display_name || '').startsWith(local) ? String(row.display_name || '') : [local, String(row.display_name || '')].filter(Boolean).join('｜')).slice(0, 280),
        city, adcode: '', source: 'osm', crs: 'WGS-84' }];
    })();
    searches.set(key, { at: now(), value });
    value.catch(() => searches.delete(key));
    if (searches.size > 2000) searches.delete(searches.keys().next().value);
    return value;
  }

  /** 高德搜索额度用完时的国内兜底：在 OpenStreetMap 里找这座城市的这个地点，坐标换成 GCJ-02，好和高德的点放在同一张图上。 */
  async function searchDomestic(query, city, signal) {
    const key = `cn\0${foldPlaceName(city)}\0${foldPlaceName(query)}`;
    const hit = searches.get(key);
    if (hit && now() - hit.at < CACHE_MS) return hit.value;
    const value = (async () => {
      const ckey = `cn\0${foldPlaceName(city)}`;
      if (!cities.has(ckey)) {
        const centerValue = request({ q: city, limit: 1, countrycodes: 'cn' }, signal).then(([row]) => {
          const lat = Number(row?.lat), lng = Number(row?.lon);
          return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, country: 'cn' } : null;
        });
        cities.set(ckey, { at: now(), value: centerValue });
        centerValue.catch(() => cities.delete(ckey));
      }
      const center = await cities.get(ckey).value;
      if (!center) return [];
      const bare = query.replace(/(?:景区|风景区|旅游区|一带)$/u, '');
      for (const q of [...new Set([query, bare].filter(v => v.length >= 2))]) {
        const rows = await request({ q, limit: 10, countrycodes: 'cn' }, signal);
        const row = (Array.isArray(rows) ? rows : []).find(item => names(item).some(name => overseasPlaceMatches(q, name, item.display_name)) && inCity(item, city, center));
        if (!row) continue;
        const [lng, lat] = wgs84ToGcj02(Number(row.lon), Number(row.lat));
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        return [{ id: `osm-${String(row.osm_type || '').slice(0, 1)}${row.osm_id}`, name: query, lng, lat,
          address: String(row.display_name || '').slice(0, 280), city, adcode: '', source: 'amap', crs: 'GCJ-02' }];
      }
      return [];
    })();
    searches.set(key, { at: now(), value });
    value.catch(() => searches.delete(key));
    return value;
  }

  return { search, cityCenter, searchDomestic };
}
