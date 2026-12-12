// Search results are evidence records, not verified travel facts. Cache reads
// retain their original query time; unknown publication dates remain null.
import { createHash } from 'node:crypto';
import { beginModelCall, rethrowMeterError } from './model-provider.mjs';
import { sourceAuthority } from './source-authority.mjs';

const DEFAULT_COUNT = 6;
// 百炼联网搜索实测约 6–13 秒一次；DeepSeek 读网页实测约 9 秒。
const SEARCH_TIMEOUT_MS = 30000;
const READ_TIMEOUT_MS = 20000;
const SNIPPET_MAX = 600;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 80;
const cache = new Map();
const DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const DEFAULT_SEARCH_MODEL = 'qwen3.8-flash';

/**
 * 网页搜索走阿里云百炼（Responses 接口的内置 web_search 工具），和团团用同一把密钥；
 * 读网页原文走 DeepSeek 的 fetch：实测约 9 秒、给的是网页原文，百炼的 web_extractor 要 48 秒且是模型摘录。
 */
export function searchConfig(env = {}) {
  const key = String(env.BAILIAN_API_KEY || '').trim();
  return {
    provider: 'bailian', key, deepseekKey: String(env.DEEPSEEK_API_KEY || '').trim(),
    baseUrl: String(env.BAILIAN_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ''),
    model: String(env.BAILIAN_FAST_MODEL || env.BAILIAN_MODEL || DEFAULT_SEARCH_MODEL).trim(),
    configured: Boolean(key),
  };
}

const boundedCount = value => Number.isInteger(Number(value)) ? Math.max(1, Math.min(8, Number(value))) : DEFAULT_COUNT;
const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 24);
const clipped = (value, length) => Array.from(String(value || '')).slice(0, length).join('');
const searchError = code => Object.assign(new Error(code), { code });
const timedSignal = (signal, ms = SEARCH_TIMEOUT_MS) => signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
function requireKey(key) { if (!key) throw searchError('NOT_CONFIGURED'); }
function checkResponse(response) { if (!response.ok) throw Object.assign(new Error('搜索服务请求失败'), { status: response.status }); }

// Actual fetches use a fixed provider endpoint. The tool also rejects local
// targets and literal IPs; the agent must supply a URL from its search results.
function publicUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.href.length > 8192) return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!host.includes('.') || host.includes(':') || /^\d+(\.\d+){3}$/.test(host) || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host)) return null;
    url.hash = '';
    return url.href;
  } catch { return null; }
}
function publication(value) {
  if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : new Date(value).toISOString();
}
function sourceRecord(item, provider, queriedAt) {
  const url = publicUrl(item.url), title = clean(item.title).slice(0, 240);
  if (!url || !title) return null;
  return {
    id: `src-${digest(provider + '\0' + url + '\0' + queriedAt)}`,
    title, url, snippet: clean(item.snippet).slice(0, SNIPPET_MAX),
    summary: clean(item.summary).slice(0, 2400), content: String(item.content || '').slice(0, 14000),
    publishedAt: publication(item.publishedAt), queriedAt, provider, sourceType: sourceAuthority(url)?.type || 'other',
    siteName: clean(item.siteName).slice(0, 160) || new URL(url).hostname,
  };
}
function safeError(error) {
  if (error?.code === 'NOT_CONFIGURED') return '该搜索渠道尚未配置密钥。';
  if (error?.code === 'UNSUPPORTED_RESPONSE') return '搜索渠道返回了无法读取的内容。';
  if (['TimeoutError', 'AbortError'].includes(error?.name)) return '搜索请求超时或已取消。';
  if (Number.isInteger(error?.status)) {
    const messages = { 400: '搜索参数未被接受。', 401: '搜索密钥未被接受。', 402: '搜索账户余额不足。', 403: '搜索渠道拒绝了请求。', 404: '没有可读取的网页正文。', 429: '搜索请求过于频繁，请稍后再试。' };
    return messages[error.status] || `搜索服务暂时不可用（HTTP ${error.status}）。`;
  }
  return '搜索服务暂时无法连接。';
}

const BLOCKED_HOST_RE = /(^|\.)(pornhub|pronhub|xvideos|xnxx|xhamster|redtube|youporn|spankbang|onlyfans|chaturbate|stripchat|missav|jable|javdb|javbus|91porn|t66y|caoliu|theporndude|bet365|1xbet|macauslot|bwin|agcasino|51cg\d*)\./i;
const BLOCKED_TEXT_RE = /\b(pornhub|pronhub|xvideos|xnxx|xhamster|redtube|youporn|spankbang|onlyfans|chaturbate|stripchat|missav|jable|javdb|javbus|91porn|theporndude|porn|xxx|nsfw|hentai|sex\s*videos?|live\s*sex|online\s*casino|sports\s*betting|bet365|1xbet)\b|色情|成人网站|成人網站|成人视频|成人影片|成人内容|情色|黄色网站|黄片|约炮|裸聊|嫖娼|援交|无码|無碼|萝莉岛|博彩|赌博|賭博|线上赌场|网络赌场|线上娱乐城|百家乐|百家樂|六合彩|时时彩|外围买球|网络棋牌|每日黑料|黑料网|黑料不打烊/i;
const MAP_WIDGET_URL_RE = /api\.map\.baidu\.com\/geocoder/i;
const DICTIONARY_HOST_RE = /(^|\.)(dictionary\.cambridge\.org|iciba\.com|zdic\.net|dict\.cn|youdao\.com|hujiang\.com|gushiwen\.cn|gushici\.net|chagushici\.com|hanyuguoxue\.com)$/i;
const NON_TRAVEL_NOISE_RE = /防范和处置非法集资|住房公积金提取|硕士研究生招生|博士生项目选派/;
const TICKET_INTENT_RE = /预约|预订|订票|购票|抢票|放票|门票|票价|价格|费用|收费|免费|索道|大索道|小索道|中索道|缆车|观光车|电瓶车|环保车|开放时间|开放区域|开放|营业时间|官方|官网|小程序|公众号/;
const SCENIC_ADMIN_SUFFIX_RE = /(国家级自然保护区|风景名胜区|国家森林公园|国家地质公园|国家湿地公园|国家公园|旅游度假区|旅游景区|旅游区|风景区|景区|博物院|遗址公园)$/;
const OPERATOR_SUFFIX_RE = /(旅游集团|文旅集团|集团|股份有限公司|有限公司|旅行社|管委会|管理局|文旅局|旅游局)$/;
const REGION_ADMIN_SUFFIX_RE = /^[\u4e00-\u9fa5]{2,7}(省|市|州|县|自治区|自治州|自治县|地区|盟)$/;
const GENERIC_STEMS = new Set(['国家', '中国', '中华', '云南', '四川', '北京', '森林', '湿地', '地质', '热带', '自然', '高原', '雪山', '文化', '历史', '人民', '中央']);
const GENERIC_SUBPARK_NAMES = new Set(['冰川公园', '森林公园', '湿地公园', '地质公园', '生态公园', '植物园', '动物园']);
const REGION_ONLY_NAMES = new Set([
  '北京', '上海', '天津', '重庆', '云南', '四川', '贵州', '广西', '广东', '海南', '福建', '浙江', '江苏', '安徽', '江西', '山东',
  '河南', '湖北', '湖南', '河北', '山西', '陕西', '甘肃', '青海', '西藏', '新疆', '宁夏', '内蒙古', '辽宁', '吉林', '黑龙江',
  '昆明', '丽江', '大理', '西双版纳', '景洪', '勐腊', '迪庆', '香格里拉', '德钦', '保山', '腾冲', '红河', '建水', '弥勒', '元阳',
  '文山', '普洱', '玉溪', '曲靖', '楚雄', '昭通', '临沧', '怒江', '德宏', '瑞丽', '芒市',
  '成都', '乐山', '贵阳', '桂林', '阳朔', '广州', '深圳', '三亚', '海口', '厦门', '泉州', '福州', '杭州', '宁波', '绍兴',
  '南京', '苏州', '扬州', '无锡', '青岛', '济南', '烟台', '威海', '洛阳', '开封', '郑州', '武汉', '长沙', '西安', '敦煌',
  '西宁', '拉萨', '林芝', '乌鲁木齐', '喀什', '伊犁', '银川', '呼和浩特', '沈阳', '大连', '长春', '哈尔滨', '太原', '大同',
]);
const FILLER_WORDS = new Set(['怎么', '如何', '什么', '哪些', '哪里', '哪个', '需要', '可以', '最新', '现在', '今天', '明天', '今年', '请问', '是否']);
const NON_CORE_WORDS = new Set([
  '门票', '门票价格', '票价', '价格', '费用', '收费', '多少钱', '免费', '优惠', '优惠政策', '半价', '全价', '免票', '退票', '退改', '改签', '补票',
  '预约', '预订', '订票', '购票', '买票', '抢票', '放票', '售票', '预售', '候补', '检票', '验票', '取票', '换票', '实名', '实名制', '限流',
  '提前', '提早', '当天', '当日', '次日', '隔天', '临时', '现场', '线上', '线下', '网上', '分时', '分时段', '按时段', '开售', '停售', '入园', '入馆', '入场', '刷证', '身份证',
  '索道票', '大索道票', '中索道票', '小索道票', '缆车票', '观光车票', '电瓶车票', '环保车票', '摆渡车票', '游船票', '竹筏票', '车票', '船票', '套票', '联票', '通票', '成人票', '儿童票', '学生票', '老人票', '老年票', '优待票', '优惠票', '往返', '单程', '上行', '下行',
  '官方', '官网', '官方网站', '公众号', '微信公众号', '小程序', '微信小程序', '入口', '渠道', '平台', '系统', '电话', '客服', '公告', '通知', '政策', '规定', '规则', '须知', '口径', '流程', '步骤', '方法', '方式', '指南', '教程', '详解', '说明', '一览', '汇总', '问答',
  '开放时间', '开放区域', '开放', '营业时间', '营业', '开园', '闭园', '开馆', '闭馆', '停运', '检修', '时间', '时段', '时刻表', '班次', '首班车', '末班车',
  '索道', '大索道', '小索道', '中索道', '缆车', '观光车', '电瓶车', '摆渡车', '环保车', '游船', '竹筏', '小火车',
  '交通', '怎么去', '直通车', '大巴', '公交', '高铁', '地铁', '火车站', '机场', '打车', '自驾', '停车', '停车场',
  '东区', '西区', '南区', '北区', '东门', '西门', '南门', '北门', '正门', '侧门', '出口', '生态廊道', '栈道', '观景台', '游客中心',
  '攻略', '旅游攻略', '旅游', '旅行', '文旅', '自由行', '跟团', '一日游', '半日游', '路线', '线路', '游览路线', '游览', '玩法', '走法', '怎么玩', '好玩', '必去', '推荐', '打卡', '景点',
  '小众', '避坑', '防坑', '避雷', '错峰', '避开人流', '人流', '人少', '排队', '最佳时段', '最佳时间', '季节', '月份', '淡季', '旺季', '平季', '暑期', '寒假', '春节', '国庆', '五一',
  '天气', '气温', '温度', '平均温度', '平均气温', '穿衣', '穿搭', '防晒', '雨季', '海拔', '高反', '高原反应', '预防', '吸氧', '氧气', '氧气瓶', '防寒服', '羽绒服', '注意事项', '注意',
  '限制', '条件', '要求', '标准', '范围', '禁乘', '禁忌', '人群', '年龄', '身高', '几天', '多久', '几点', '几月', '多高', '多远', '多少', '多少米',
  '走路', '步行', '步数', '公里', '距离', '时长', '全程', '徒步', '骑行', '环湖', '轻松', '散步', '平缓', '少走', '省力', '累不累',
  '住宿', '酒店', '民宿', '周边', '美食', '餐饮', '小吃', '吃饭', '餐厅',
  '老人', '老年人', '父母', '爸妈', '长辈', '儿童', '孩子', '小孩', '亲子', '带娃', '宝宝', '学生', '情侣', '家庭', '轮椅', '婴儿车',
]);
const GENERIC_PREFIX_RE = /^(?:提前|提早|当天|当日|次日|隔天|临时|现场|线上|线下|网上|官网|官方|微信|小程序|公众号|实名|实名制|分时|分时段|按时段|错峰|限流|免费|免票|半价|全价|优惠|优待|成人|儿童|学生|老人|老年|亲子|家庭|散客|团队|个人|游客|往返|单程|上行|下行|全程|平均)/;
const GENERIC_SUFFIX_RE = /(?:门票|票价|价格|费用|收费|车票|船票|索道票|缆车票|套票|联票|通票|优待票|优惠票|成人票|儿童票|学生票|老人票|预约|预订|订票|购票|买票|抢票|放票|售票|预售|候补|退票|退改|改签|检票|验票|取票|换票|入园|入馆|入场|限流|分时|实名|实名制|时间|时段|时刻|时刻表|班次|末班车|首班车|流程|步骤|方法|方式|规则|规定|政策|须知|指南|攻略|教程|说明|详解|汇总|一览|问答|入口|渠道|平台|系统|官网|公众号|小程序|电话|客服|公告|通知|条件|要求|限制|标准|范围|人群|年龄|身高|禁忌|禁乘|时长|距离|步数|公里|温度|气温)$/;
const GENERIC_QUANTITY_RE = /^(?:提前|提早|至少|最多|大概|大约|约)?(?:\d+|[一二两三四五六七八九十百千万半几多]+)(?:年|月|日|号|天|晚|小时|分钟|分|秒|点|时|米|公里|千米|km|m|元|块|岁|人|次|趟|张|个|步|折)?(?:前|内|后|左右|以上|以下)?$/i;
const TRAILING_TOPIC_SUFFIXES = [
  '大索道票', '小索道票', '观光车票', '放票时间', '预约规则', '购票流程',
  '门票价格', '开放时间', '开放区域', '游览路线', '最佳时段', '高原反应', '微信小程序', '微信公众号', '旅游攻略',
  '索道票', '观光车', '大索道', '小索道', '环保车', '电瓶车', '一日游', '自由行',
  '门票', '票价', '预约', '预订', '订票', '购票', '抢票', '放票', '攻略', '索道', '官网', '官方', '路线', '线路',
];
const TOPIC_SYNONYMS = new Map([
  ['高原反应', ['高原反应', '高反', '高原']],
  ['高反', ['高反', '高原反应', '高原']],
  ['开放时间', ['开放时间', '开放']],
  ['开放区域', ['开放区域', '开放']],
  ['门票价格', ['门票价格', '门票', '票价']],
  ['索道票', ['索道票', '索道', '门票']],
  ['微信小程序', ['微信小程序', '小程序']],
  ['微信公众号', ['微信公众号', '公众号']],
  ['天气', ['天气', '气温', '温度', '预报', '气候']],
  ['平均温度', ['平均温度', '平均气温', '均温', '气温', '温度']],
  ['官方', ['官方', '官网']],
  ['官网', ['官网', '官方']],
  ['儿童', ['儿童', '小孩', '亲子']],
  ['老人', ['老人', '老年', '长辈']],
]);

const normalizeMatch = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

function isGenericSearchToken(lower) {
  if (!lower || FILLER_WORDS.has(lower) || NON_CORE_WORDS.has(lower)) return true;
  if (GENERIC_QUANTITY_RE.test(lower)) return true;
  if (GENERIC_PREFIX_RE.test(lower) && GENERIC_SUFFIX_RE.test(lower)) return true;
  return false;
}

function isRegionToken(base) {
  return REGION_ONLY_NAMES.has(base) || (!SCENIC_ADMIN_SUFFIX_RE.test(base) && REGION_ADMIN_SUFFIX_RE.test(base));
}

export function isBlockedResult(item = {}) {
  try {
    const host = new URL(String(item.url || '')).hostname.toLowerCase().replace(/\.$/, '');
    if (BLOCKED_HOST_RE.test(host)) return { blocked: true, reason: `命中不良域名黑名单（${host}）` };
  } catch {}
  const text = `${item.url || ''} ${item.siteName || ''} ${item.title || ''} ${item.snippet || ''} ${item.summary || ''}`;
  const match = BLOCKED_TEXT_RE.exec(text);
  if (match) return { blocked: true, reason: `命中不良内容黑名单（${match[0]}）` };
  return { blocked: false, reason: '' };
}

function buildCoreGroup(rawToken) {
  const token = normalizeMatch(rawToken);
  const forms = new Set([token]);
  let canonical = rawToken.trim();
  const casRest = token.replace(/^(中国科学院|中科院)/, '');
  if (casRest !== token && casRest.length >= 3) {
    forms.add(casRest);
    forms.add(`中国科学院${casRest}`);
    if (/^中科院/.test(canonical)) canonical = canonical.replace(/^中科院/, '中国科学院');
  }
  const base = casRest !== token && casRest.length >= 3 ? casRest : token;
  if (SCENIC_ADMIN_SUFFIX_RE.test(base)) {
    const stem = base.replace(SCENIC_ADMIN_SUFFIX_RE, '');
    if (stem.length >= 2 && !GENERIC_STEMS.has(stem)) forms.add(stem);
  }
  if (base === '西双版纳热带植物园') forms.add('版纳植物园');
  const kind = isRegionToken(base) ? 'region' : GENERIC_SUBPARK_NAMES.has(base) ? 'subspot' : 'scenic';
  return { label: rawToken.trim(), canonical, forms: [...forms], kind };
}

export function extractQueryPlan(query) {
  const raw = String(query || '').normalize('NFKC').trim();
  const hasTicketIntent = TICKET_INTENT_RE.test(raw);
  const strippedDates = raw
    .replace(/20\d{2}\s*年?(?:\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?)?/g, ' ')
    .replace(/(?<![\dA-Za-z])\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?/g, ' ')
    .replace(/(?:[一二两三四五六七八九十]+|\d+)\s*(?:天|日|晚|人|岁|小时|个?月)/g, ' ');
  const tokens = strippedDates.split(/[\s,，、/|+;:：；!?！？()（）【】[\]"'“”‘’<>《》]+/).filter(Boolean);
  const rawCores = [];
  const rawTopics = [];
  for (const rawToken of tokens) {
    const lower = rawToken.toLowerCase();
    if (FILLER_WORDS.has(lower) || /^\d+$/.test(lower)) continue;
    if (isGenericSearchToken(lower) || OPERATOR_SUFFIX_RE.test(lower)) {
      rawTopics.push(lower);
      continue;
    }
    const suffix = TRAILING_TOPIC_SUFFIXES.find(s => lower.length >= s.length + 2 && lower.endsWith(s));
    if (suffix) {
      const prefix = rawToken.slice(0, rawToken.length - suffix.length);
      const prefixLower = prefix.toLowerCase();
      rawTopics.push(suffix);
      if (FILLER_WORDS.has(prefixLower)) continue;
      if (isGenericSearchToken(prefixLower) || OPERATOR_SUFFIX_RE.test(prefixLower)) rawTopics.push(prefixLower);
      else rawCores.push(prefix);
      continue;
    }
    if ((/^[a-z0-9-]+$/i.test(lower) ? lower.length >= 3 : lower.length >= 2)) rawCores.push(rawToken);
  }
  const seenCore = new Set();
  const coreGroups = [];
  for (const token of rawCores) {
    const key = normalizeMatch(token);
    if (seenCore.has(key)) continue;
    seenCore.add(key);
    coreGroups.push(buildCoreGroup(token));
  }
  const seenTopic = new Set();
  const topicGroups = [];
  for (const topic of rawTopics) {
    if (seenTopic.has(topic)) continue;
    seenTopic.add(topic);
    topicGroups.push(TOPIC_SYNONYMS.get(topic) || [topic]);
  }
  const scenicGroups = coreGroups.filter(group => group.kind === 'scenic');
  const primaryScenic = scenicGroups[0] || coreGroups.find(group => group.kind === 'subspot') || null;
  return { query: raw, hasTicketIntent, coreGroups, scenicGroups, primaryScenic, topicGroups };
}

export function evaluateRelevance(item = {}, plan) {
  if (MAP_WIDGET_URL_RE.test(String(item.url || ''))) return { ok: false, score: 0, reason: '地图接口空壳页' };
  try {
    const host = new URL(String(item.url || '')).hostname.toLowerCase().replace(/\.$/, '');
    if (DICTIONARY_HOST_RE.test(host)) return { ok: false, score: 0, reason: `词典释义站点（${host}）` };
  } catch {}
  const haystack = normalizeMatch(`${item.title || ''} ${item.snippet || ''} ${item.summary || ''}`);
  if (!haystack) return { ok: false, score: 0, reason: '标题与摘要为空' };
  if (NON_TRAVEL_NOISE_RE.test(haystack)) return { ok: false, score: 0, reason: '非旅游政务/教务公告' };
  const baikeLemma = /^([^_|-]{1,8})\s*[_|-]\s*百度百科/.exec(String(item.title || '').trim())?.[1];
  if (baikeLemma && isGenericSearchToken(normalizeMatch(baikeLemma))) {
    return { ok: false, score: 0, reason: `百科泛词词条「${baikeLemma}」` };
  }
  const topicHits = (plan?.topicGroups || []).filter(syns => syns.some(word => haystack.includes(word))).length;
  const coreGroups = plan?.coreGroups || [];
  if (!coreGroups.length) {
    return { ok: false, score: 0, reason: '查询缺少景点或目的地专名，仅含泛词结果不予采信' };
  }
  const primaryScenic = plan?.primaryScenic ?? coreGroups.find(group => group.kind !== 'region') ?? null;
  if (primaryScenic && !primaryScenic.forms.some(form => haystack.includes(form))) {
    return { ok: false, score: 0, reason: `标题与摘要未命中景点专名「${primaryScenic.label}」` };
  }
  const matchedIndices = coreGroups
    .map((group, index) => (group.forms.some(form => haystack.includes(form)) ? index : -1))
    .filter(index => index >= 0);
  if (!matchedIndices.length) {
    return { ok: false, score: 0, reason: `标题与摘要未命中核心词（${coreGroups.map(g => g.label).join(' / ')}）` };
  }
  if (!primaryScenic && !matchedIndices.includes(coreGroups.length - 1)) {
    return { ok: false, score: 0, reason: `未命中具体目的地专名「${coreGroups.at(-1).label}」` };
  }
  const score = matchedIndices.length * 10 + (primaryScenic ? 8 : 0) + topicHits;
  return { ok: true, score, reason: '' };
}

export function rewriteSearchQuery(query, plan = extractQueryPlan(query)) {
  if (!plan?.coreGroups?.length) return null;
  const normalizedQuery = String(query || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const target = plan.primaryScenic || plan.coreGroups.at(-1);
  const spot = target?.canonical;
  if (!spot) return null;
  if (plan.hasTicketIntent) {
    const withTicket = `${spot} 门票`;
    if (normalizedQuery !== withTicket) return withTicket;
  }
  return normalizedQuery !== spot ? spot : null;
}

function filterProviderItems(rawItems, provider, startedAt, plan, count) {
  const seen = new Set();
  const scored = [];
  const dropped = [];
  for (let index = 0; index < (rawItems || []).length; index++) {
    const item = sourceRecord(rawItems[index], provider, startedAt);
    if (!item) continue;
    if (seen.has(item.url)) {
      dropped.push({ title: item.title, url: item.url, reason: '重复链接' });
      continue;
    }
    seen.add(item.url);
    const safety = isBlockedResult(item);
    if (safety.blocked) {
      dropped.push({ title: item.title, url: item.url, reason: safety.reason });
      continue;
    }
    const rel = evaluateRelevance(item, plan);
    if (!rel.ok) {
      dropped.push({ title: item.title, url: item.url, reason: rel.reason });
      continue;
    }
    scored.push({ item, score: rel.score, index });
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return { results: scored.slice(0, count).map(entry => entry.item), dropped };
}

export async function webSearch(query, options = {}, signal) {
  const q = clipped(String(query || '').replace(/\s+/g, ' ').trim(), 128);
  const requested = 'bailian';
  const queriedAt = new Date().toISOString();
  const includeDropped = Boolean(options.includeDropped);
  if (!q) return { query: q, provider: requested, status: 'unavailable', results: [], queriedAt, attempts: [], error: '搜索内容为空。' };
  const count = boundedCount(options.count);
  const scope = digest(String(options.key || ''));
  const cacheKey = `${requested}|${scope}|${options.model || DEFAULT_SEARCH_MODEL}|${options.baseUrl || DEFAULT_BASE_URL}|${count}|${q}`;
  const hit = !includeDropped ? cache.get(cacheKey) : null;
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...structuredClone(hit.value), cached: true };
  const order = [requested];
  const plan = extractQueryPlan(q);
  const rewritten = rewriteSearchQuery(q, plan);
  const attempts = [];
  const allDropped = [];
  let empty = null;
  for (const provider of order) {
    if (signal?.aborted) break;
    const loader = { bailian }[provider];
    const candidateQueries = rewritten ? [q, rewritten] : [q];
    let providerFailed = false;
    for (let qi = 0; qi < candidateQueries.length; qi++) {
      if (signal?.aborted) break;
      const activeQuery = candidateQueries[qi];
      const isRewrite = qi > 0;
      const startedAt = new Date().toISOString();
      try {
        const raw = await loader(activeQuery, { ...options, count }, timedSignal(signal));
        const filtered = filterProviderItems(raw.results, provider, startedAt, plan, count);
        for (const d of filtered.dropped) allDropped.push({ provider, query: activeQuery, rewritten: isRewrite, ...d });
        attempts.push({
          provider,
          query: activeQuery,
          status: filtered.results.length ? 'ok' : 'empty',
          count: filtered.results.length,
          rawCount: Array.isArray(raw.results) ? raw.results.length : 0,
          droppedCount: filtered.dropped.length,
          ...(isRewrite ? { rewritten: true } : {}),
        });
        const cleanResult = {
          query: q,
          ...(isRewrite && filtered.results.length ? { effectiveQuery: activeQuery } : {}),
          provider,
          status: filtered.results.length ? 'ok' : 'empty',
          results: filtered.results,
          queriedAt: startedAt,
          attempts: [...attempts],
        };
        if (filtered.results.length) {
          if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
          cache.set(cacheKey, { at: Date.now(), value: structuredClone(cleanResult) });
          return includeDropped ? { ...cleanResult, dropped: allDropped } : cleanResult;
        }
        empty = cleanResult;
      } catch (error) {
        rethrowMeterError(error);
        if (error?.details?.code === 'USAGE_LIMIT') throw error;
        attempts.push({ provider, query: activeQuery, status: 'unavailable', error: safeError(error), ...(isRewrite ? { rewritten: true } : {}) });
        providerFailed = true;
        break;
      }
    }
    if (providerFailed) continue;
  }
  if (empty) {
    const finalEmpty = {
      ...empty,
      attempts,
      note: attempts.some(item => item.status === 'unavailable') ? '可用渠道没有查到结果，另有渠道暂不可用；相关信息待核实。' : '没有查到相关结果，相关信息待核实。',
    };
    return includeDropped ? { ...finalEmpty, dropped: allDropped } : finalEmpty;
  }
  return {
    query: q,
    provider: attempts.at(-1)?.provider || requested,
    status: 'unavailable',
    results: [],
    queriedAt,
    attempts,
    ...(includeDropped ? { dropped: allDropped } : {}),
    error: signal?.aborted ? '搜索请求已取消。' : attempts.at(-1)?.error || '搜索暂时不可用。',
  };
}

async function bailianResponse(options, body, signal) {
  requireKey(options.key);
  const model = options.model || DEFAULT_SEARCH_MODEL;
  const record = await beginModelCall(options.meter, { stage: 'web', model, input: body.input, tools: body.tools });
  await options.beforeRequest?.();
  const started = Date.now();
  const response = await fetch(`${options.baseUrl || DEFAULT_BASE_URL}/responses`, {
    method: 'POST', signal,
    headers: { Authorization: `Bearer ${options.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, ...body }),
  });
  const headersMs = Date.now() - started;
  const payload = await response.json().catch(() => null);
  await record(response, payload, headersMs);
  checkResponse(response);
  if (!Array.isArray(payload?.output)) throw searchError('UNSUPPORTED_RESPONSE');
  const text = payload.output.filter(item => item.type === 'message').flatMap(item => item.content || []).map(part => part?.text || '').join('\n');
  return { payload, text };
}

function jsonFrom(text) {
  const raw = String(text || '');
  const start = raw.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(raw.lastIndexOf(']'), raw.lastIndexOf('}'));
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
}

// 百炼联网搜索：工具调用里给出实际搜到的网址（action.sources），模型按这些网页整理标题和摘录。
// 只保留实际搜到的网址，模型自己写出来的网址一律丢掉。
async function bailian(query, options, signal) {
  const { payload, text } = await bailianResponse(options, {
    input: `用联网搜索查：${query}\n按给定的词检索一次，不重复搜索。只根据这次搜到的网页，找不到相关内容就返回 []。输出一个 JSON 数组，最多 ${options.count || DEFAULT_COUNT} 条，不要别的文字。每条：{"title":"网页标题","url":"网页地址","siteName":"网站名","snippet":"网页里和问题最相关的原文句子，尽量照抄，不超过200字","publishedAt":"YYYY-MM-DD，看不出就写 null"}`,
    tools: [{ type: 'web_search' }], enable_thinking: false, max_output_tokens: 2400,
  }, signal);
  const searched = new Set(payload.output.filter(item => item.type === 'web_search_call')
    .flatMap(item => item.action?.sources || []).map(source => publicUrl(source?.url)).filter(Boolean));
  const items = jsonFrom(text);
  if (!Array.isArray(items)) throw searchError('UNSUPPORTED_RESPONSE');
  const results = items.filter(item => item && searched.has(publicUrl(item.url))).map(item => ({
    title: clean(item.title), url: String(item.url), siteName: clean(item.siteName),
    snippet: clean(item.snippet).slice(0, SNIPPET_MAX), publishedAt: typeof item.publishedAt === 'string' ? item.publishedAt : null,
  })).filter(item => item.title);
  return { query, provider: 'bailian', results };
}

export async function fetchWebPage(url, options = {}, signal) {
  await options.beforeRequest?.();
  const queriedAt = new Date().toISOString();
  const target = publicUrl(url), original = options.source;
  if (!target || !original?.id || publicUrl(original.url) !== target) return { status: 'unavailable', provider: 'deepseek', queriedAt, error: '只能读取本轮搜索实际返回的公开网页。' };
  try {
    requireKey(options.deepseekKey);
    const response = await fetch('https://api.deepseek.com/v1/tools/fetch', {
      method: 'POST', signal: timedSignal(signal, READ_TIMEOUT_MS),
      headers: { Authorization: `Bearer ${options.deepseekKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: target }),
    });
    checkResponse(response);
    const payload = await response.json();
    const content = String(payload.content || '').trim().slice(0, 14000);
    if (!content) return { status: 'empty', provider: 'deepseek', url: target, queriedAt, note: '未读取到正文，相关信息待核实。' };
    const source = {
      ...sourceRecord({ title: payload.title || original.title, url: target, content, publishedAt: original.publishedAt, siteName: original.siteName, snippet: original.snippet }, 'deepseek', queriedAt),
      // A fresh successful page fetch is collection evidence. Search snippets and
      // client-supplied history never receive this server-side marker.
      collectedAt: queriedAt, contentFetched: true, provenance: 'fetched_web_page',
      sourceType: sourceAuthority(target)?.type || (['official', 'operator', 'experience'].includes(original.sourceType) ? original.sourceType : 'other'),
      author: original.author || '',
      documentType: 'text', contentTruncated: String(payload.content || '').trim().length > content.length,
    };
    return { status: 'ok', provider: 'deepseek', url: target, title: source.title, content: source.content, queriedAt, source };
  } catch (error) { return { status: 'unavailable', provider: 'deepseek', url: target, queriedAt, error: safeError(error) }; }
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&middot;/gi, '·')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, code) => Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : '');
}

function clean(value) {
  return decodeEntities(String(value || ''))
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
