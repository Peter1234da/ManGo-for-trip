// The five facts a new itinerary needs before any draft is made. They live in
// the traveler profile so they survive the chat and can be edited later.
// Origin is long-term; date, length, style, intensity and companions belong to
// one trip, so a saved value counts only when the user said it in this chat.
import { CITY_COORDS, spokenOrigin } from './trip-feasibility.mjs';

export const PROVINCES = ['云南', '贵州', '四川', '西藏', '新疆', '青海', '甘肃', '宁夏', '内蒙古', '黑龙江', '吉林', '辽宁', '河北', '山西', '陕西', '河南', '山东', '江苏', '浙江', '安徽', '江西', '福建', '湖北', '湖南', '广东', '广西', '海南', '台湾'];
const TRIP_DESTINATIONS = [...Object.keys(CITY_COORDS), ...PROVINCES, '潮汕', '川西', '江南'].join('|');

const INTENSITIES = ['轻松', '适中', '紧凑'];

export const BRIEF_FIELDS = {
  'trip.origin': { field: 'origin', label: '出发地', category: 'transport', perTrip: false },
  'trip.start_date': { field: 'startDate', label: '出发日期', category: 'schedule', perTrip: true },
  'trip.day_count': { field: 'dayCount', label: '天数', category: 'schedule', perTrip: true },
  'trip.style': { field: 'style', label: '旅行风格', category: 'interests', perTrip: true },
  'trip.intensity': { field: 'intensity', label: '旅行强度', category: 'pace', perTrip: true },
};

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

// Returns the stored form of a brief value, or an error message for the model.
export function normalizeBriefValue(key, value) {
  const spec = BRIEF_FIELDS[key];
  const text = String(value ?? '').trim();
  if (!spec || !text) return { error: `${spec?.label || '出行信息'}不能为空。` };
  if (key === 'trip.start_date') return validDate(text) ? { value: text } : { error: '出发日期请写成 YYYY-MM-DD，例如 2026-11-21。' };
  if (key === 'trip.day_count') {
    const days = Number(text);
    return Number.isInteger(days) && days >= 1 && days <= 21 ? { value: String(days) } : { error: '天数请写成 1 至 21 的整数。' };
  }
  if (key === 'trip.intensity') return INTENSITIES.includes(text) ? { value: text } : { error: `旅行强度只能是${INTENSITIES.join('、')}之一。` };
  if (key === 'trip.origin') return text.length <= 40 ? { value: text.replace(/市$/, '') } : { error: '出发地请只写城市名。' };
  return { value: text };
}

function todayInChina(now = new Date()) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

function messageText(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.filter(part => part?.type === 'text').map(part => part.text).join('\n') : '';
}

export function quoteComparable(value) {
  return String(value).normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '');
}

export function saidInConversation(quote, conversationText) {
  if (typeof quote !== 'string' || typeof conversationText !== 'string') return false;
  const key = quoteComparable(quote);
  return key.length >= 2 && quoteComparable(conversationText).includes(key);
}

export function isPerTripProfileKey(key) {
  const name = String(key || '');
  if (Object.hasOwn(BRIEF_FIELDS, name)) return BRIEF_FIELDS[name].perTrip === true;
  return name === 'companions' || name.startsWith('companions.') || name === 'trip.companions';
}

// A model can put one-off details under a free-form key such as
// interests.parents_trip. The quote, not the generated key, determines
// whether that inference can affect future trips. Do not rewrite old rows.
export function tripOnlyInference(entry) {
  const key = String(entry?.key || '');
  if (Object.hasOwn(BRIEF_FIELDS, key) || isPerTripProfileKey(key) || key.startsWith('loyalty.')) return false;
  const quote = String(entry?.quote || '').trim();
  if (!quote || quote.startsWith('首次引导：')) return false;
  const companions = /爸妈|父母|长辈|老人|带娃|带孩子|带小孩|男朋友|女朋友|伴侣|同行人|跟朋友|和朋友|他[们俩]|她[们俩]|(?:他|她)(?:不|怕|想|爱|喜欢|希望|要|能|走|吃)/;
  if (companions.test(quote) || companions.test(entry?.value)) return true;
  if (/这次|这趟|这回|这一天|这几天|本次|本趟|今天|明天|下周/.test(quote)) return true;
  if (/记住|一直|长期|习惯|平时|每次|以后|通常|一般都|我(?:喜欢|偏爱|偏好|不爱|爱|怕|不喜欢)/.test(quote)) return false;
  return /(?:预算|每晚|每人|人均)\s*[¥￥]?\s*\d|(?:就住|想住|入住|住在|想找个|想找一家).{0,30}(?:酒店|度假村|饭店|民宿)|(?:主要想吃|美食为主|想吃小吃|人少.{0,6}(?:餐厅|小店|地方|馆子))|(?:节奏|行程)(?:适中|紧凑|轻松)|特种兵(?:路线|攻略|行程)/.test(quote);
}

// Filters out per-trip memories from earlier chats (and app bookkeeping) before
// exposing the profile to the model or UI, without deleting stored D1 entries.
export function scopedTravelerProfile(profile, conversationText) {
  if (!profile || !Array.isArray(profile.entries)) return profile;
  return {
    ...profile,
    entries: profile.entries.filter(entry => {
      const key = String(entry?.key || '');
      if (key.startsWith('meta.') || tripOnlyInference(entry)) return false;
      if (isPerTripProfileKey(key)) return saidInConversation(entry?.quote, conversationText);
      return true;
    }),
  };
}

const SPOKEN_DIGITS = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
export function parseSpokenDays(raw) {
  const s = String(raw || '').trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  if (s.includes('十')) {
    const [a, b] = s.split('十');
    return (a ? SPOKEN_DIGITS[a] : 1) * 10 + (b ? SPOKEN_DIGITS[b] : 0);
  }
  return SPOKEN_DIGITS[s] ?? null;
}

// Several turns can repeat the same request. Sum only an explicit city split,
// never independent durations picked up from unrelated user messages.
const CITY_DAYS = /(?:^|[，,、；;。\s])([\p{Script=Han}]{2,12}?)\s*([0-9一二两三四五六七八九十]{1,3})\s*天(?=$|[，,、；;。！!？?\s])/gu;
function allocationCity(phrase) {
  const tail = phrase.split(/(?:出发|去|到|在|往|飞|回|留|再|然后|接着|先)/u).pop() || '';
  const city = tail.replace(/(?:玩|游|逛|待|呆|住|转转?|走走|看看)+$/u, '').replace(/市$/, '');
  return /^[\p{Script=Han}]{2,6}$/u.test(city) && !/(?:轻松|慢慢|随便|休息|一下|大概|差不多|总共|一共|住宿|日期|行程|周末|不要|不去|改成|改为|暂定|计划|安排|出发|地$|的$|按$|第$|开始|全程|只要)/u.test(city) ? city : null;
}

export function splitCityDays(input) {
  let result = null;
  const text = String(input || '');
  for (const line of text.matchAll(/[^\n]+/gu)) {
    const hits = [];
    for (const match of line[0].matchAll(CITY_DAYS)) {
      const city = allocationCity(match[1]), days = parseSpokenDays(match[2]);
      if (city && days >= 1 && days <= 21 && !/(?:不去|不在|别去|取消)/.test(match[1])) hits.push({ city, days, match });
    }
    if (new Set(hits.map(hit => hit.city)).size < 2) {
      if (/(?:改成|改为|改去|换成|只去|取消|缩短|延长)/.test(line[0])) result = null;
      continue;
    }
    const first = hits[0].match, last = hits.at(-1).match;
    const end = last.index + last[0].length;
    const days = hits.reduce((sum, hit) => sum + hit.days, 0);
    result = days <= 21 ? { days, blocks: hits.map(({city,days})=>({city,days})),
      quote: line[0].slice(first.index, end).trim(), end: line.index + end } : null;
  }
  return result;
}

// 日子没定也能先排：用户明说「日子还没定」「先不定日期」，或者只给了大概的时间（「12月中旬」「下个月」「元旦前后」），
// 就不再追问具体哪天出发。大概的时间留着给排程和讲述看季节、穿衣，但不当成出发日去查车票机票和逐日天气。
const OPEN_DATE = /日子(?:还)?(?:没|没有|不)定|(?:先)?不定(?:日子|日期|哪天)|日期(?:还)?(?:没定|没有定|不确定|未定|待定)|(?:还)?(?:不确定|说不准|没想好)(?:哪天|几号|日期|什么时候)|(?:按|排个?)大致的?|大概排/u;
const ROUGH_DATE = /(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*月\s*(?:上旬|中旬|下旬|初|中|底|末|份|左右|前后)|(?:下|下下)个?月(?:初|中|底|末)?|(?:(?:这个?)?月底|年底|年后|年前|元旦|春节|国庆|五一|清明|端午|中秋|寒假|暑假|圣诞|跨年)(?:前后|左右|期间)?|过几天|过段时间|过阵子/u;
export function roughTripDate(text) {
  const value = typeof text === 'string' ? text : '';
  const rough = value.match(ROUGH_DATE)?.[0]?.replace(/\s+/g, '') || null;
  return OPEN_DATE.test(value) || rough ? { roughDate: rough } : null;
}

export function extractSpokenBrief(conversationText, today = todayInChina()) {
  const text = typeof conversationText === 'string' ? conversationText : '';
  if (!text.trim()) return { startDate: null, dayCount: null, quotes: {} };

  let dayCount = null;
  let dayQuote = null;
  let lastDayPos = -1;
  const DAY_NUM = '(?:2[01]|1\\d|[1-9]|[一二两三四五六七八九十]{1,3})';
  const dayPatterns = [
    new RegExp(`(?:^|[，,。；;、\\n]|(?:${TRIP_DESTINATIONS}))[^\\S\\n]*(${DAY_NUM})\\s*天(?=$|[，,。；;！!、\\s])`, 'gu'),
    new RegExp(`(${DAY_NUM})\\s*天\\s*[0-9一二两三四五六七八九十]{1,2}\\s*[晚夜]`, 'gu'),
    new RegExp(`(?:玩|走|待|呆|留|排|安排|改成|定成|就|按|一共|总共|天数改成?)\\s*(${DAY_NUM})\\s*(?:天|日)(?![前内后半])`, 'gu'),
    new RegExp(`(?:去|到|游)[\\p{Script=Han}]{1,6}?\\s*(${DAY_NUM})\\s*天(?![前内后半])`, 'gu'),
    new RegExp(`[\\p{Script=Han}]{2,6}?\\s*(${DAY_NUM})\\s*天\\s*(?:亲子|自由行|慢游|打卡|行程|计划|攻略|路线|游)`, 'gu'),
    new RegExp(`(?<![第每前近这那提前过半\\d])(${DAY_NUM})\\s*天[\\p{Script=Han}]{2,8}?游`, 'gu'),
    new RegExp(`(?<![第每前近这那提前过半\\d])(${DAY_NUM})\\s*天\\s*含(?:来回|往返)`, 'gu'),
  ];
  for (const re of dayPatterns) {
    for (const m of text.matchAll(re)) {
      const n = parseSpokenDays(m[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 21 && m.index >= lastDayPos && saidInConversation(m[0], text)) {
        dayCount = n;
        dayQuote = m[0];
        lastDayPos = m.index;
      }
    }
  }
  for (const m of text.matchAll(/(?<![第每前近这那提前过半])一日游/gu)) {
    if (m.index >= lastDayPos && saidInConversation(m[0], text)) {
      dayCount = 1;
      dayQuote = m[0];
      lastDayPos = m.index;
    }
  }

  const split = splitCityDays(text);
  if (split && split.end > lastDayPos) {
    dayCount = split.days;
    dayQuote = split.quote;
  }

  let startDate = null;
  let dateQuote = null;
  let lastDatePos = -1;
  const todayYear = Number(String(today).slice(0, 4));
  const todayMonth = Number(String(today).slice(5, 7));

  for (const m of text.matchAll(/(20\d{2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*[日号]?/g)) {
    const iso = `${m[1]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
    if (validDate(iso) && iso >= today && m.index >= lastDatePos && saidInConversation(m[0], text)) {
      startDate = iso;
      dateQuote = m[0];
      lastDatePos = m.index;
    }
  }
  for (const m of text.matchAll(/(?<!提前\s*)(\d{1,2})\s*月\s*(\d{1,2})\s*[日号](?!\s*(?:前|之前|以前|放票|开售|抢票))/g)) {
    const linePrefix = text.slice(Math.max(0, m.index - 12), m.index).split('\n').at(-1) || '';
    const lineSuffix = text.slice(m.index + m[0].length, m.index + m[0].length + 14).split('\n')[0] || '';
    const hasTravelContext = /^\s*$/.test(linePrefix)
      || /(?:定在|改成|选|按|拟|打算|准备|计划|在|从)\s*$/.test(linePrefix)
      || /^\s*(?:[，,、]|出发|走|飞|去|到|动身|启程|开始|从|那周|那天|入住)/.test(lineSuffix);
    if (!hasTravelContext) continue;
    const mm = String(Number(m[1])).padStart(2, '0');
    const dd = String(Number(m[2])).padStart(2, '0');
    let candidateIso = `${todayYear}-${mm}-${dd}`;
    if (!validDate(candidateIso) || candidateIso < today) {
      const nextYearIso = todayMonth >= 10 && Number(m[1]) <= 3 ? `${todayYear + 1}-${mm}-${dd}` : '';
      candidateIso = nextYearIso && validDate(nextYearIso) && nextYearIso >= today ? nextYearIso : '';
    }
    if (candidateIso && m.index >= lastDatePos && saidInConversation(m[0], text)) {
      startDate = candidateIso;
      dateQuote = m[0];
      lastDatePos = m.index;
    }
  }

  // 「这周六」「下周五」「周六入住」「这周末」：按今天换成日期；这周已经过去的那天顺延到下一个（周日说「这周六」就是下周六）。
  const WEEKDAYS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7, 末: 6 };
  const dayOf = iso => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7 + 1;
  const shift = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  for (const m of text.matchAll(/(这|本|下)?\s*个?(?:周|星期|礼拜)([一二三四五六日天末])(?:\s*(?:就|再)?\s*(入住|出发|动身|开始|走|去|飞|住))?/gu)) {
    if (!m[1] && m[3] === undefined) continue;
    const target = WEEKDAYS[m[2]];
    let iso = shift(today, target - dayOf(today) + (m[1] === '下' ? 7 : 0));
    if (iso < today) iso = shift(iso, 7);
    if (m.index >= lastDatePos && saidInConversation(m[0], text)) {
      startDate = iso;
      dateQuote = m[0];
      lastDatePos = m.index;
    }
  }

  // Pace and style the user stated in their own words. The latest statement wins,
  // so "轻松一点" followed later by "还是紧凑点吧" ends up 紧凑.
  const lastMatch = patterns => {
    let best = null;
    for (const [re, value] of patterns) {
      for (const m of text.matchAll(re)) {
        if (!best || m.index >= best.index) best = { index: m.index, value, quote: m[0] };
      }
    }
    return best;
  };
  const pace = lastMatch([
    [/(?<!不(?:要|用|想)?太?)(?:节奏)?轻松(?:一点|点|些|为主)?|慢慢(?:逛|玩|走)|别太(?:赶|累)|不(?:想)?赶(?!早)/gu, '轻松'],
    [/(?:节奏)?适中|正常节奏|不紧不慢/gu, '适中'],
    [/(?:节奏)?紧凑(?:一点|点|些)?|特种兵|多跑几(?:处|个)|能多看就多看/gu, '紧凑'],
  ]);
  const style = lastMatch([
    [/(?<!不|不想|不要|不用)(?:要能出片|想出片|适合拍照|想拍照|拍照出片)/gu, '拍照出片'],
    [/(?:冲着|奔着|就想|想)?[^，,。！？\n]{0,12}打卡|经典(?:路线|景点)|热门(?:景点|经典)/gu, '经典打卡'],
    [/(?<!不|不想|不要|不用|别|不是)(?:以美食为主|主要想吃(?:当地菜|小吃|美食)?|想吃(?:当地菜|当地美食|美食|小吃)|美食之旅|想去探店)/gu, '当地美食'],
    [/人少(?:一点|点|些)?|清静|安静(?:一点|点|些)?|避开人(?:流|群)?|小众/gu, '人少体验好'],
  ]);

  return {
    startDate,
    dayCount,
    intensity: pace?.value ?? null,
    style: style?.value ?? null,
    quotes: {
      ...(startDate ? { startDate: dateQuote } : {}),
      ...(dayCount != null ? { dayCount: dayQuote } : {}),
      ...(pace ? { intensity: pace.quote } : {}),
      ...(style ? { style: style.quote } : {}),
    },
  };
}

// conversationText: every user message of this chat, current one included.
export function planningBrief(profile, conversationText, today = todayInChina(), { inferFromText = false } = {}) {
  const list = Array.isArray(profile?.entries) ? profile.entries : [];
  const entries = new Map(list.map(entry => [entry?.key, entry]));
  const brief = { origin: null, startDate: null, dayCount: null, style: null, intensity: null, missing: [], notes: [] };
  for (const [key, spec] of Object.entries(BRIEF_FIELDS)) {
    const entry = entries.get(key);
    const normalized = entry ? normalizeBriefValue(key, entry.value) : null;
    let usable = Boolean(normalized?.value);
    if (usable && spec.perTrip && !saidInConversation(entry.quote, conversationText)) {
      usable = false;
      brief.notes.push(`档案里的${spec.label}属于上一段行程，这趟新行程需要重新问，不要沿用上一趟的值`);
    }
    if (usable && key === 'trip.start_date' && normalized.value < today) {
      usable = false;
      brief.notes.push(`档案里的出发日期 ${normalized.value} 已经过去，需要重新问`);
    }
    if (usable) brief[spec.field] = spec.field === 'dayCount' ? Number(normalized.value) : normalized.value;
    else brief.missing.push(spec.label);
  }
  if (inferFromText) {
    const spoken = extractSpokenBrief(conversationText, today);
    const origin = spokenOrigin(conversationText);
    if (origin) {
      brief.origin = origin.city;
      brief.missing = brief.missing.filter(item => item !== '出发地');
    }
    if (spoken.startDate) {
      brief.startDate = spoken.startDate;
      brief.missing = brief.missing.filter(item => item !== '出发日期');
      brief.notes = brief.notes.filter(note => !note.includes('出发日期'));
    }
    if (spoken.dayCount != null) {
      brief.dayCount = spoken.dayCount;
      brief.missing = brief.missing.filter(item => item !== '天数');
      brief.notes = brief.notes.filter(note => !note.includes('天数'));
    }
    // Said again in this chat but not saved (or saved earlier with an old quote):
    // the user's own words this time still count for this trip.
    if (spoken.intensity) {
      brief.intensity = spoken.intensity;
      brief.missing = brief.missing.filter(item => item !== '旅行强度');
      brief.notes = brief.notes.filter(note => !note.includes('旅行强度'));
    }
    if (spoken.style && (!brief.style || !entries.get('trip.style')?.quote || conversationText.lastIndexOf(spoken.quotes.style) > conversationText.lastIndexOf(entries.get('trip.style').quote))) {
      brief.style = spoken.style;
      brief.missing = brief.missing.filter(item => item !== '旅行风格');
      brief.notes = brief.notes.filter(note => !note.includes('旅行风格'));
    }
  }
  const companionEntry = list.findLast(entry => {
    const key = String(entry?.key || '');
    return (key === 'companions' || key.startsWith('companions.') || key === 'trip.companions')
      && typeof entry?.value === 'string' && entry.value.trim()
      && saidInConversation(entry.quote, conversationText);
  });
  if (companionEntry) brief.companions = companionEntry.value.trim().slice(0, 40);
  return brief;
}

// User words since the last reply that delivered a draft: a new trip starts
// there, so its date and length must be said again.
export function userTextSinceLastDraft(messages, currentInput) {
  const rows = Array.isArray(messages) ? messages.filter(message => message && typeof message.text === 'string') : [];
  let start = 0;
  rows.forEach((message, index) => { if (message.role === 'agent' && message.draftProposed === true) start = index + 1; });
  return [...rows.slice(start).filter(message => message.role === 'user').map(message => message.text), currentInput].join('\n');
}

export function conversationUserText(history, currentInput) {
  return [...history.filter(message => message.role === 'user').map(message => messageText(message.content)), currentInput].join('\n');
}

// Problems that block propose_itinerary. Empty means the draft may proceed.
export function briefProblems(brief, args) {
  if (brief.missing.length) return [`还缺少${brief.missing.join('、')}`];
  const problems = [];
  if (args.dayCount !== brief.dayCount) problems.push(`用户确认的是${brief.dayCount}天，提案写了${args.dayCount}天`);
  if (args.startDate != null && args.startDate !== brief.startDate) problems.push(`用户确认的出发日期是${brief.startDate}，提案写了${args.startDate}`);
  return problems;
}

// What the chat's tag row shows ("厦门 · 11/28–29 · 独自 · 轻松 · 性价比"). Only
// facts already known are returned — unknown items are left out, never filled
// with placeholders. The page prefers the draft's own city, date and length.
export function displayBrief(brief, profile, travelPreferences = {}, destination = '') {
  const entries = new Map((Array.isArray(profile?.entries) ? profile.entries : []).map(entry => [entry?.key, entry]));
  const saved = key => {
    const value = entries.get(key)?.value;
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, 40) : null;
  };
  const shown = {
    destination: typeof destination === 'string' && destination.trim() ? destination.trim().slice(0, 40) : null,
    origin: brief?.origin ?? null,
    startDate: brief?.startDate ?? null,
    dayCount: brief?.dayCount ?? null,
    style: brief?.style ?? null,
    intensity: brief?.intensity ?? null,
    companions: brief?.companions ?? null,
    budget: saved('budget.level') || (travelPreferences?.lowBudget === true ? '省钱' : null),
  };
  return Object.fromEntries(Object.entries(shown).filter(([, value]) => value !== null && value !== ''));
}
