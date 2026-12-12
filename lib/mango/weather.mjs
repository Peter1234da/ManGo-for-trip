// 天气：给 Agent 用的 get_weather 工具后端。
// 用 wttr.in 的免费 JSON（支持中文城市名），返回未来几天的高低温、降水概率和简述。
// 只依赖 fetch，Workers 与 node 都能跑。
import { createHash } from 'node:crypto';
import { temperatureRange } from './temperature.mjs';

const TIMEOUT_MS = 9000;
const UA = 'Mozilla/5.0 (compatible; mango-travel-agent/1.0)';
const CACHE_TTL_MS = 30 * 60 * 1000;
const cache = new Map();
const DESC_ZH = [
  [/freezing\s*fog/i, '冻雾'],
  [/freezing\s*(?:rain|drizzle)/i, '冻雨'],
  [/sleet|rain\s*and\s*snow|wintry\s*mix/i, '雨夹雪'],
  [/ice\s*pellets|hail/i, '冰雹'],
  [/thunder|t-storm/i, '雷阵雨'],
  [/blizzard|heavy\s*snow|blowing\s*snow/i, '大雪'],
  [/moderate\s*snow/i, '中雪'],
  [/patchy.*snow|light\s*snow|snow\s*shower|flurries/i, '小雪'],
  [/snow/i, '雪'],
  [/torrential|violent\s*rain/i, '暴雨'],
  [/heavy\s*rain|heavy.*shower/i, '大雨'],
  [/moderate\s*rain|moderate.*shower/i, '中雨'],
  [/patchy.*(?:rain|drizzle)|light\s*drizzle|drizzle/i, '零星小雨'],
  [/light\s*rain/i, '小雨'],
  [/shower|rain/i, '阵雨'],
  [/smoky?\s*haze|haze/i, '霾'],
  [/smoke/i, '烟霾'],
  [/sandstorm|duststorm/i, '沙尘暴'],
  [/sand|dust/i, '浮尘'],
  [/mist|fog/i, '雾'],
  [/partly\s*cloudy|scattered\s*clouds|broken\s*clouds|intervals\s*of\s*clouds/i, '多云'],
  [/overcast/i, '阴'],
  [/cloudy/i, '阴'],
  [/sunny|clear|fair/i, '晴'],
  [/windy|breezy|squall|gale/i, '大风'],
];
export function weatherDescZh(desc) {
  const text = String(desc || '').trim();
  if (!text) return '';
  for (const [re, zh] of DESC_ZH) if (re.test(text)) return zh;
  if (/[a-zA-Z]/.test(text)) return text.replace(/[a-zA-Z\s,./()-]+/g, '').trim();
  return text;
}
const toZh = weatherDescZh;
function measurement(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export async function fetchWeather(city, days = 3, signal) {
  const name = String(city || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const queriedAt = new Date().toISOString();
  if (!name) return { status: 'unavailable', queriedAt, error: '缺少城市名称。' };
  const cacheKey = name + '|' + days;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...structuredClone(hit.value), cached: true };
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const merged = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const url = 'https://wttr.in/' + encodeURIComponent(name) + '?format=j1&lang=zh';
  let payload;
  try {
    const response = await fetch(url, { signal: merged, headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!response.ok) throw Object.assign(new Error('天气服务请求失败'), { status: response.status });
    payload = await response.json();
  } catch (error) {
    return { city: name, status: 'unavailable', queriedAt, error: ['TimeoutError', 'AbortError'].includes(error?.name) ? '天气查询超时或已取消。' : Number.isInteger(error?.status) ? `天气服务暂时不可用（HTTP ${error.status}）。` : '天气服务暂时无法连接。' };
  }
  const current = payload.current_condition?.[0] || {};
  const forecast = (payload.weather || []).slice(0, Math.min(3, Math.max(1, days)));
  const result = {
    city: name,
    status: 'ok', queriedAt, publishedAt: null,
    current: {
      tempC: measurement(current.temp_C),
      feelsLikeC: measurement(current.FeelsLikeC),
      desc: toZh(current.lang_zh?.[0]?.value || current.weatherDesc?.[0]?.value || ''),
      humidity: measurement(current.humidity),
      windKmph: measurement(current.windspeedKmph),
    },
    days: forecast.map((day) => ({
      date: day.date,
      maxC: measurement(day.maxtempC),
      minC: measurement(day.mintempC),
      chanceOfRain: (() => { const values = (day.hourly || []).map(h => measurement(h.chanceofrain)).filter(value => value !== null); return values.length ? Math.max(...values) : null; })(),
      desc: toZh(day.hourly?.[4]?.lang_zh?.[0]?.value || day.hourly?.[4]?.weatherDesc?.[0]?.value || ''),
    })),
    note: '公开天气预报，按城市中心点估算；实际体感受地形和海拔影响，出发前再看一次实时预报。',
  };
  if (!Number.isFinite(result.current.tempC) && !result.days.length) return { city: name, status: 'empty', queriedAt, sources: [], note: '没有查到该城市的天气，天气信息待核实。' };
  const content = [
    `${name}天气预报；查询于 ${queriedAt}。`,
    `当前温度 ${result.current.tempC ?? '未知'}℃，体感 ${result.current.feelsLikeC ?? '未知'}℃，${result.current.desc || '天气状况未知'}。`,
    ...result.days.map(day => `${day.date}：${temperatureRange(day)}，${day.desc || '天气状况未知'}，最高降水概率 ${day.chanceOfRain ?? '未知'}%。`),
    result.note,
  ].join('\n');
  result.sources = [{
    id: 'src-' + createHash('sha256').update(url + '\0' + queriedAt).digest('hex').slice(0, 24),
    title: `${name}天气预报 · wttr.in`, url, provider: 'wttr', siteName: 'wttr.in',
    publishedAt: null, queriedAt, snippet: result.note, summary: content, content,
  }];
  if (cache.size > 60) cache.delete(cache.keys().next().value);
  cache.set(cacheKey, { at: Date.now(), value: structuredClone(result) });
  return result;
}
