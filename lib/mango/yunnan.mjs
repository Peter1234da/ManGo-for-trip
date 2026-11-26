import photos from './photo-manifest.json' with { type: 'json' };

const yunnanTemplateVersion = 'yunnan-8d-complete-v2';
export const yunnanPhotos = photos;

// These are editorial research receipts, not a claim that an attraction is open
// on the visitor's eventual travel date. Never refresh their dates on page load.
const queriedAt = '2026-10-26T07:46:21Z';
const sources = {
  kunming: {
    id: 'yunnan-kunming-citywalk-20261026',
    title: '昆明转型：“旅游过境地”的留客之道',
    url: 'https://www.ynxc.gov.cn/html/2025/zsdt_1201/3030892.html',
    publishedAt: '2025-12-01T09:40:11+08:00', queriedAt,
    provider: 'official-editorial', siteName: '云南省委宣传部 · 云南日报',
    excerpt: '连接昆明老街与翠湖的空中栈道',
  },
  zhoucheng: {
    id: 'yunnan-zhoucheng-craft-20261026',
    title: '大理市喜洲镇周城扎染铺出乡村致富路',
    url: 'https://mzzj.yn.gov.cn/html/2021/difangdongtai_0330/39127.html',
    publishedAt: '2021-03-30T14:28:39+08:00', queriedAt,
    provider: 'official-editorial', siteName: '云南省民族宗教事务委员会',
    excerpt: '白族扎染是周城人世代传承的手工技艺',
  },
  lijiang: {
    id: 'yunnan-lijiang-heritage-20261026',
    title: '丽江古城',
    url: 'https://www.neac.gov.cn/seac/c103627/202310/1168374.shtml',
    publishedAt: '2023-10-22', queriedAt,
    provider: 'official-editorial', siteName: '国家民族事务委员会',
    excerpt: '大研古城（含黑龙潭景区）',
  },
  haigeng: {
    id: 'yunnan-haigeng-renovation-20261026',
    title: '昆明滇池文旅地标迎来升级 海埂公园更新改造项目启动',
    url: 'https://society.yunnan.cn/system/2026/08/26/034137276.shtml',
    publishedAt: '2026-08-26T18:55:01+08:00', queriedAt,
    provider: 'official-editorial', siteName: '云南网',
    excerpt: '海埂公园（滇池绿道）更新改造项目启动建设',
  },
};
const pending = (kind, text) => ({ kind, text, sourceIds: [], quote: '', status: 'unverified', tags: [] });
const cited = (source, kind, text) => ({ kind, text, sourceIds: [source.id], quote: source.excerpt, status: 'sourced', tags: [] });
const venueEvidence = (name, extraSources = [], extraFacts = []) => ({
  sources: extraSources,
  facts: [
    pending('opening_hours', `${name}的到访日开放时间与预约要求待核实。`),
    pending('price', `${name}的门票、体验项目及其他费用待核实。`),
    pending('closure', `${name}的临时关闭、施工与道路通行情况待核实。`),
    ...extraFacts,
  ],
});
// Traveller-facing copy; photo.note stays the photo's own provenance note. Matches travel-kit's seed catalog.
const blurbs = {
  'kunming-cuihu': '昆明城中心的湖，绕湖散步、看游船都很惬意。',
  'kunming-dianchi': '昆明南边的高原湖泊，沿岸走走、吹吹湖风；冬天常有红嘴鸥。',
  'dali-erhai': '大理旁的高原湖泊，蓝天下沿湖散步很舒服。',
  'dali-old-town': '城门、老街和小店，适合随意逛上半天。',
  'lijiang-baisha': '丽江城北的安静古镇，石板巷和纳西族老房子。',
  'lijiang-old-town': '水道穿城而过，夜里的灯火最好看。',
};
export const yunnanCards = photos.map(photo => ({
  id: photo.id, city: photo.city, cityName: photo.city, title: photo.name,
  label: `${photo.city} · ${photo.name}`, placeName: photo.name, imageKey: photo.id,
  description: blurbs[photo.id] || photo.name,
  tags: ['云南', '慢旅行', photo.city], evidence: venueEvidence(photo.name),
}));
const stop = (id, day, period, name, cityName, time, type = 'rest', placeQuery = '', assetId = '', evidence) => ({
  id: `yunnan-${id}`, day, period, name, cityName, time, type,
  ...(placeQuery ? { placeQuery } : { routeRole: 'context' }),
  ...(assetId ? { assetId } : {}),
  ...(evidence ? { evidence } : placeQuery ? { evidence: venueEvidence(name) } : {}),
});
const yunnanTrip = {
  title: '云南八天 · 昆明湖畔、大理村落、丽江古镇', city: 'yunnan', cityName: '云南三城', dayCount: 8,
  evidence: {
    sources: Object.values(sources),
    facts: [
      pending('pitfall', '这是完整体验示例，假设第1天上午抵达昆明、第8天下午或晚上离开丽江。卡片中的钟点是建议时段，未填写出发日期，不能视为已核验的营业或预订时间。'),
      pending('transport', '昆明住2晚、大理住3晚、丽江住2晚；住宿名称、接送地址、跨城列车或航班、票价与余票均待确认。跨城移动保留半天，实际到达较晚时先删当日游览。'),
      pending('weather', '出发日期未定，天气、季节性景观、拥挤度与临时封路待核实；本示例不承诺看到海鸥、日落或特定花期。'),
      cited(sources.kunming, 'transport', '资料记载翠湖与昆明老街之间有城市步行连接；本示例将两处放在同一天，实际路线与耗时以高德结果和现场为准。'),
      cited(sources.zhoucheng, 'pitfall', '周城有白族扎染传统；本示例安排村落与手工艺参观，体验店、预约和费用仍待核实。'),
      cited(sources.lijiang, 'transport', '国家民委资料把黑龙潭列入大研古城组成部分；本示例将黑龙潭与丽江古城安排在同一天。'),
      cited(sources.haigeng, 'closure', '2026年8月的资料记载海埂公园启动更新改造；当前施工范围和通行情况待核实。本示例不把海埂公园作为必到点。'),
    ],
  },
  items: [
    // Day 1 · Keep arrival day within Kunming's central citywalk area.
    stop('arrival', 0, 0, '抵达昆明，寄存行李', '昆明', '上午到昆明，住在翠湖或老街附近，先把行李放下', 'arrive'),
    stop('lunch-1', 0, 1, '米线午餐与短暂休息', '昆明', '12:00 建议午餐，先在住处附近坐一会；店铺待选', 'food'),
    stop('cuihu', 0, 1, '翠湖公园', '昆明', '14:00 建议湖边散步，不必绕完整圈', 'place', '翠湖公园', 'kunming-cuihu', venueEvidence('翠湖公园', [sources.kunming], [cited(sources.kunming, 'transport', '翠湖与昆明老街有城市步行连接；具体入口、路线和耗时以地图为准。')])),
    stop('kunming-old', 0, 1, '昆明老街', '昆明', '16:00 建议转去老街，挑一两条街走走', 'place', '昆明老街'),
    stop('dinner-1', 0, 2, '老街附近吃云南菜', '昆明', '18:00 建议晚餐；先看菜单与价格，再选餐厅', 'food'),
    stop('rest-1', 0, 2, '回住处，早点休息', '昆明', '20:00 建议回住处；抵达较晚可删去老街，不补赶景点'),

    // Day 2 · Stay in the Dianchi/Haigeng area instead of crossing the city again.
    stop('breakfast-2', 1, 0, '早餐后前往滇池片区', '昆明', '08:30 建议吃早餐；道路出行时间看高德，餐厅待选', 'food'),
    stop('dianchi-dam', 1, 0, '海埂大坝', '昆明', '10:00 建议看湖、散步；是否有海鸥取决于到访季节', 'place', '海埂大坝'),
    stop('lunch-2', 1, 1, '滇池片区午餐', '昆明', '12:30 建议午餐，留出坐下休息的时间', 'food'),
    stop('ethnic-village', 1, 1, '云南民族村', '昆明', '14:00 挑几个村寨慢慢逛；门票和演出时间出发前确认一下', 'place', '云南民族村'),
    stop('dinner-2', 1, 2, '回住宿片区吃晚饭', '昆明', '18:00 建议晚餐；不再跨城去远处夜市', 'food'),
    stop('rest-2', 1, 2, '休息，整理转城行李', '昆明', '20:00 建议核对次日车次、出发车站和进站要求'),

    // Day 3 · The transfer is a context card, never a fake driving/train route.
    stop('breakfast-3', 2, 0, '早餐与退房', '昆明', '上午按实际车次安排；预留到车站和进站时间', 'food'),
    stop('to-dali', 2, 0, '昆明 → 大理', '大理', '上午作为转城时段；列车、车站、发到时刻与车票待确认', 'leave'),
    stop('stay-dali', 2, 1, '入住大理，午餐后休息', '大理', '抵达后安顿行李；以古城周边为3晚住宿基地，酒店待选'),
    stop('dali-old', 2, 1, '大理古城', '大理', '15:30 建议熟悉住处周边与古城；晚到则移到第4天', 'place', '大理古城', 'dali-old-town'),
    stop('dinner-3', 2, 2, '古城附近晚餐', '大理', '18:00 建议吃白族家常菜；餐厅与价格到店前核对', 'food'),
    stop('rest-3', 2, 2, '回同一住处休息', '大理', '20:00 建议休息，明天只走洱海西岸的一小段'),

    // Day 4 · Two west-shore stops; no forced full-lake circuit.
    stop('breakfast-4', 3, 0, '慢慢吃早餐', '大理', '08:30 建议早餐；从古城住宿基地出发', 'food'),
    stop('erhai-longkan', 3, 0, '龙龛码头', '大理', '10:00 建议沿湖散步；不预设日出时间，不承诺季节景观', 'place', '龙龛码头'),
    stop('lunch-4', 3, 1, '龙龛附近午餐', '大理', '12:30 建议就近吃饭休息，具体店铺待选', 'food'),
    stop('erhai-caicun', 3, 1, '才村码头', '大理', '14:30 建议换一段湖岸；是否步行或乘车，按高德和体力决定', 'place', '才村码头'),
    stop('dinner-4', 3, 2, '回古城吃晚饭', '大理', '18:00 建议晚餐，仍住同一住宿基地', 'food'),
    stop('rest-4', 3, 2, '留一晚自由时间', '大理', '20:00 建议休息或在住处附近喝茶，不加跨区域行程'),

    // Day 5 · Northern Dali villages, then return to the same lodging base.
    stop('breakfast-5', 4, 0, '早餐后去喜洲', '大理', '08:30 建议早餐；当天往返，不搬运行李', 'food'),
    stop('xizhou', 4, 0, '喜洲古镇', '大理', '10:00 建议看白族民居与街巷；田野景色随季节变化', 'place', '喜洲古镇'),
    stop('lunch-5', 4, 1, '喜洲午餐', '大理', '12:30 建议尝喜洲粑粑和家常菜，消费前确认价格', 'food'),
    stop('zhoucheng', 4, 1, '周城村', '大理', '14:30 建议参观扎染与村落；体验项目需另查预约和费用', 'place', '周城村', '', venueEvidence('周城村', [sources.zhoucheng], [cited(sources.zhoucheng, 'pitfall', '周城有白族扎染传统，具体体验场所和活动不是本行程的已订项目。')])),
    stop('dinner-5', 4, 2, '返回古城，吃晚餐', '大理', '18:00 建议晚餐；按实际道路情况提前返程', 'food'),
    stop('rest-5', 4, 2, '整理行李，准备去丽江', '大理', '20:00 建议休息，核对次日列车与进站时间'),

    // Day 6 · Arrival plus the central Lijiang cluster; skip park if delayed.
    stop('breakfast-6', 5, 0, '早餐与退房', '大理', '上午按实际车次安排；从古城去车站的道路耗时另查', 'food'),
    stop('to-lijiang', 5, 0, '大理 → 丽江', '丽江', '上午作为转城时段；列车时刻、余票和票价待确认', 'leave'),
    stop('stay-lijiang', 5, 1, '入住丽江，午餐后休息', '丽江', '抵达后安顿；选古城外围便于接送的住处，连续住2晚'),
    stop('heilongtan', 5, 1, '黑龙潭公园', '丽江', '15:30 建议游览；晚到或当日无法入园就跳过，直接休息', 'place', '黑龙潭公园', '', venueEvidence('黑龙潭公园', [sources.lijiang], [cited(sources.lijiang, 'transport', '黑龙潭属于大研古城组成部分，本示例与古城同日安排，实际道路衔接以地图为准。')])),
    stop('dinner-6', 5, 2, '古城外围晚餐', '丽江', '18:00 建议晚餐，找能坐下来休息的地方', 'food'),
    stop('lijiang-old', 5, 2, '丽江古城', '丽江', '19:00 建议沿水道走一段夜景；不强求逛完所有街巷', 'place', '丽江古城', 'lijiang-old-town'),

    // Day 7 · Baisha and Shuhe share the northern Lijiang direction.
    stop('breakfast-7', 6, 0, '早餐后去白沙', '丽江', '09:00 建议早餐；当天仍住丽江同一住处', 'food'),
    stop('baisha', 6, 0, '白沙古镇', '丽江', '10:00 建议逛村落与街巷；壁画等收费点另查，不默认包含', 'place', '白沙古镇', 'lijiang-baisha'),
    stop('lunch-7', 6, 1, '白沙午餐与喝茶', '丽江', '12:30 建议午餐，空出休息时间，具体店铺待选', 'food'),
    stop('shuhe', 6, 1, '束河古镇', '丽江', '14:30 建议沿水边与街巷慢走；按高德实际道路转场', 'place', '束河古镇'),
    stop('dinner-7', 6, 2, '束河附近晚餐', '丽江', '18:00 建议吃饭后回住宿基地，交通方式待选', 'food'),
    stop('rest-7', 6, 2, '休息，核对返程信息', '丽江', '20:00 建议收拾行李，确认机场／车站与出发时间'),

    // Day 8 · Late departure assumption is explicit, never a booked connection.
    stop('breakfast-8', 7, 0, '早餐与收拾行李', '丽江', '08:30 早餐，下午或晚上再返程', 'food'),
    stop('zhongyi-market', 7, 0, '忠义市场', '丽江', '09:30 逛逛本地菜市场；赶早班车就跳过', 'place', '忠义市场'),
    stop('checkout-8', 7, 1, '退房与取行李', '丽江', '中午前退房，行李可以寄存在前台'),
    stop('lunch-8', 7, 1, '返程前吃午餐', '丽江', '12:30 建议就近用餐；不要为了吃饭压缩进站或值机时间', 'food'),
    stop('return', 7, 1, '前往机场／车站返程', '丽江', '按实际班次倒推离店时间；出发地点、班次与接送均待确认', 'leave'),
    stop('home-8', 7, 2, '返程途中用餐与休息', '丽江', '傍晚按实际返程进度安排，不再增加景点', 'rest'),
  ],
};
const codes = { '昆明': '5301', '大理': '532901', '丽江': '5307' };
const cityNames = { '昆明': ['昆明市'], '大理': ['大理白族自治州', '大理市'], '丽江': ['丽江市'] };
// These aliases are actual AMap POI names, checked through the local API.
const aliases = {
  '周城村': ['周城'],
  '黑龙潭公园': ['丽江黑龙潭公园', '黑龙潭'],
  '丽江古城': ['丽江古城景区', '大研古城'],
  '忠义市场': ['丽江古城-古城忠义市场'],
};
// AMap POI identifiers verified on 2026-10-26. Coordinates still come from the
// live response. IDs disambiguate places when the response omits its adcode.
const verifiedPlaceIds = {
  '翠湖公园': 'B0367065BF',
  '昆明老街': 'B0MUYLS70F',
  '海埂大坝': 'B0FFG7Q1SQ',
  '云南民族村': 'B036706Y83',
  '大理古城': 'B0FFFZH0RQ',
  '龙龛码头': 'B0FFI6ZBLL',
  '才村码头': 'B0368000BB',
  '喜洲古镇': 'B0FFH27SSH',
  '周城村': 'B0FFGMLXV8',
  '黑龙潭公园': 'B0FFF5TSNO',
  '丽江古城': 'B0378008PR',
  '白沙古镇': 'B0378157X4',
  '束河古镇': 'B03780HUIN',
  '忠义市场': 'B03780IGNC',
};
const normalized = name => String(name || '').replace(/[\s·]/g, '').replace(/(?:风景名胜区|风景区|景区)$/u, '');
function matchingPlace(item, candidates) {
  const names = new Set([item.placeQuery, ...(aliases[item.placeQuery] || [])].map(normalized));
  return candidates.find(place => place.id === verifiedPlaceIds[item.placeQuery]
    && names.has(normalized(place.name))
    && (place.adcode
      ? String(place.adcode).startsWith(codes[item.cityName])
      : cityNames[item.cityName]?.includes(place.city))
    && Number.isFinite(place.lng) && Number.isFinite(place.lat));
}
export async function resolveYunnan(searchPlaces) {
  const trip = structuredClone(yunnanTrip), warnings = [];
  const queries = [...new Map(trip.items.filter(item => item.placeQuery).map(item => [`${item.cityName}:${item.placeQuery}`, item])).values()];
  const resolved = new Map(), failures = new Map();
  let cursor = 0;
  // Request pacing and rate-limit retries are shared by the AMap transport;
  // this template only bounds its own work and deduplicates repeated visits.
  await Promise.all(Array.from({ length: Math.min(3, queries.length) }, async () => {
    while (cursor < queries.length) {
      const item = queries[cursor++], key = `${item.cityName}:${item.placeQuery}`;
      try {
        const candidates = await searchPlaces(item.placeQuery, item.cityName);
        const found = matchingPlace(item, Array.isArray(candidates) ? candidates : []);
        resolved.set(key, found || null);
      } catch (error) {
        resolved.set(key, null);
        failures.set(key, String(error?.message || '').startsWith('高德')
          ? error.message.slice(0, 160) : '地点服务暂时未响应，请稍后重试。');
      }
    }
  }));
  for (const item of trip.items.filter(item => item.placeQuery)) {
    const key = `${item.cityName}:${item.placeQuery}`, place = resolved.get(key);
    if (place) item.location = { ...place };
    else warnings.push(failures.has(key) ? `${item.name}：${failures.get(key)}`
      : `${item.name}尚未匹配到准确的高德地点，可在地图中选择或重试。`);
  }
  return { templateVersion: yunnanTemplateVersion, trip, cards: structuredClone(yunnanCards), warnings };
}
