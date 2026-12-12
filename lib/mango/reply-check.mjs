// Checks the model's own reply for a new itinerary against the final cards the
// code produced. An empty list means the reply can be shown as written; any
// conflict means the code-written description is shown instead. Only claims
// that can be read reliably from text are checked; silence is never a conflict.
import { isLunch } from './meal-planning.mjs';
import { deferredPlaceNameVariants, sameScheduledPlace, placeWithinArea } from './trip-feasibility.mjs';

const NUMERAL = '[0-9一二两三四五六七八九十]{1,3}';
export function ticketSelfServiceHandoff(value) {
  return String(value || '').split(/[，,。！？!?；;\n]/).some(clause => {
    // An offer by Tuantuan to continue checking is the desired alternative.
    if (/(?:不用|不需要|无需)(?:你|您)|(?:我|团团)(?:来|会|再|可以|帮你|帮您|替你|替您|继续|去)/.test(clause)) return false;
    return /(?:你|您)[^。！？\n]{0,12}(?:自己|自行)[^。！？\n]{0,24}(?:查|筛|搜|确认|核对)/.test(clause)
      || /去比一下/.test(clause)
      || /(?:订票|购票|买票|买|出票)(?:之前|前|时|的时候)[^。！？\n]{0,16}(?:看|查|核对|确认|比)/.test(clause)
      || /(?:去|到|在|打开)[^。！？\n]{0,10}(?:12306|飞猪|官网|官方|正式渠道|站内|购票页面|订票页面|订票软件|购票软件|订票平台|购票平台)[^。！？\n]{0,24}(?:看|查|筛|搜|核对|确认|比)/.test(clause)
      || /(?:你|您)[^。！？\n]{0,16}(?:订票软件|购票软件|订票平台|购票平台)[^。！？\n]{0,24}(?:查|筛|搜|看|比)/.test(clause);
  });
}
const originQuestionPattern = /(?:从哪(?:儿|里|边)?|(?:从|在)哪(?:个|座)城市)\s*(?:\/|\s|或|还是)*(?:出发|飞|坐车|坐高铁|坐火车|坐动车|乘机|动身|启程)|从哪(?:儿|里)\s*(?:飞|坐车|坐高铁|坐火车)?\s*过去|出发(?:地|城市)是哪(?:儿|里|个|座)?/;
export function asksKnownOrigin(reply, origin, userInput = '') {
  if (!origin || !String(origin).trim()) return false;
  if (/从哪|出发地|出发城市/.test(String(userInput || ''))) return false;
  return originQuestionPattern.test(String(reply || ''));
}
const DIGITS = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function toNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  if (value.includes('十')) { const [a, b] = value.split('十'); return (a ? DIGITS[a] : 1) * 10 + (b ? DIGITS[b] : 0); }
  return DIGITS[value];
}
const DAY_MS = 86400000;
const clock = minute => [`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`];
const sentences = text => text.split(/[。！？!?\n；;]/).filter(Boolean);

// 0-based day index of "M月D日" relative to the trip start, trying the next
// year only when the trip starts in Nov/Dec and the date is in Jan/Feb across New Year.
function dayOfDate(startDate, month, day) {
  const start = Date.parse(startDate + 'T00:00:00Z'), year = Number(startDate.slice(0, 4));
  const startMonth = Number(startDate.slice(5, 7));
  const sameYearIdx = Math.round((Date.UTC(year, month - 1, day) - start) / DAY_MS);
  if (sameYearIdx >= 0) return sameYearIdx;
  if (startMonth >= 11 && month <= 2) {
    const nextYearIdx = Math.round((Date.UTC(year + 1, month - 1, day) - start) / DAY_MS);
    if (nextYearIdx >= 0) return nextYearIdx;
  }
  return sameYearIdx;
}

function hasScopeBreak(between) {
  if (/\n\s*\n/.test(between)) return true;
  const lines = between.split('\n').slice(1);
  return lines.some(line => line.trim() && !/^\s*(?:[-•*·]|\d+[.)、]|(?:早上|上午|中午|午后|下午|傍晚|晚上|晚间))/.test(line));
}

function isNonVisitReference(text, at, placeName) {
  const beforeClause = text.slice(Math.max(0, at - 20), at).split(/[，,。！？!?；;\n]/).at(-1) || '';
  if (/(?:从|由|自|回|返回|回到|住在?|住进|入住|下榻|落脚|安顿|歇脚|留在|前一天在?|昨天在?|比|相比|比起|不如|不像|替代|代替|换成|接机[^，,。！？；;\n]{0,8}(?:到|去|往|回|送)?|送机)/.test(beforeClause)) return true;
  const afterClause = text.slice(at + placeName.length, at + placeName.length + 24).split(/[，,。！？!?；;\n]/)[0] || '';
  const locMod = '(?:周边|附近|一带|外围|边上|旁(?:边)?|门口|口|外)';
  if (new RegExp(`^${locMod}?的?(?:客栈|酒店|民宿|宾馆|住处|落脚点)`).test(afterClause)) return true;
  if (new RegExp(`^${locMod}?(?:出发|动身|启程|往返|住(?:下|一晚|宿|处|进)?|办(?:理)?入住|入住|落脚|安顿|过夜|歇脚|休整|放行李|拿行李|取行李|寄存行李|接机|送机)`).test(afterClause)) return true;
  if (/(?:备选|备用|候补|先不排|留给下次)/.test(beforeClause + afterClause)) return true;
  return new RegExp(`^${locMod}(?:找[^，,。！？；;\\n]{0,6})?(?:吃(?:饭|晚饭|早饭|午饭|餐|点东西|口热乎|宵夜)?|用餐|觅食|解决(?:晚饭|午饭|早饭|吃饭|晚餐|午餐))`).test(afterClause);
}

// Positions in the reply where a "第N天" or a date starts talking about days.
// Multi-day overview transitions reset single-day scoping (days: null).
function dayMarkers(reply, startDate, dayCount) {
  const markers = [];
  for (const match of reply.matchAll(new RegExp(`第(${NUMERAL})天?(?:\\s*[—–\\-~至到、和及]\\s*第?(${NUMERAL}))?\\s*天`, 'g'))) {
    const from = toNumber(match[1]) - 1, until = match[2] ? toNumber(match[2]) - 1 : from;
    markers.push({ at: match.index, end: match.index + match[0].length, text: match[0], days: Array.from({ length: Math.max(1, until - from + 1) }, (_, i) => from + i) });
  }
  if (Number.isInteger(dayCount) && dayCount > 0) {
    for (const match of reply.matchAll(/最后一天/g)) {
      markers.push({ at: match.index, end: match.index + match[0].length, text: match[0], days: [dayCount - 1] });
    }
  }
  if (startDate) for (const match of reply.matchAll(/(\d{1,2})月(\d{1,2})[日号](?:\s*[—–\-~至到]\s*(?:(\d{1,2})月)?(\d{1,2})[日号])?/g)) {
    const subBefore = reply.slice(Math.max(0, match.index - 28), match.index).split(/[，,。！？!?\n；;]/).at(-1) || '';
    const subAfter = reply.slice(match.index + match[0].length, match.index + match[0].length + 24).split(/[，,。！？!?\n；;]/)[0] || '';
    const sentBefore = reply.slice(Math.max(0, match.index - 50), match.index).split(/[。！？!?\n；;]/).at(-1) || '';
    const sentAfter = reply.slice(match.index + match[0].length, match.index + match[0].length + 40).split(/[。！？!?\n；;]/)[0] || '';
    if (/(?:预约|放号|放票|开售|起售|抢票?|开抢|蹲|买票|购票|订票|退票|退改|小程序|公众号|提前|之前|以前|今天|现在|目前|当前|近期|近几天|眼下|这几天|截至|截止|预报|天气|更新到|覆盖到|出到|看到|报到|公布到|发布到|查到|能查|能看|只到|有效期)/.test(subBefore + subAfter)) continue;
    if (/(?:提前\s*[0-9一二两三四五六七八九十]+\s*天|放号|放票|开售|抢票|天气预报|预报范围)/.test(sentBefore + sentAfter)) continue;
    const from = dayOfDate(startDate, Number(match[1]), Number(match[2]));
    const until = match[4] ? dayOfDate(startDate, Number(match[3] || match[1]), Number(match[4])) : from;
    const days = until >= from && from >= 0 ? Array.from({ length: until - from + 1 }, (_, i) => from + i) : [from];
    markers.push({ at: match.index, end: match.index + match[0].length, text: match[0], days });
  }
  for (const match of reply.matchAll(/(?:后面|后|接下来|剩下|其余)\s*[0-9一二两三四五六七八九十几]+\s*天|(?:后面|接下来|其余)几天|整趟|全程|整体(?:上|来说|看)?|总的来说/g)) {
    markers.push({ at: match.index, end: match.index + match[0].length, text: match[0], days: null });
  }
  markers.sort((a, b) => a.at - b.at || (b.end - b.at) - (a.end - a.at));
  const deduplicated = [];
  for (const marker of markers) {
    const prev = deduplicated.at(-1);
    if (prev && marker.at < prev.end) continue;
    deduplicated.push(marker);
  }
  for (const match of reply.matchAll(/次日|隔天/g)) {
    const prev = deduplicated.filter(entry => entry.at < match.index && entry.days?.length === 1 && !hasScopeBreak(reply.slice(entry.end, match.index))).at(-1);
    deduplicated.push({ at: match.index, end: match.index + match[0].length, text: match[0], days: prev ? [prev.days[0] + 1] : null });
  }
  return deduplicated.sort((a, b) => a.at - b.at);
}

// "每天都留了午饭" has to survive edits, deferred stops and time changes.
export function promisesMissingLunch(reply, trip) {
  if (!/(?:每天|每一天|天天|每个中午)[^。！？\n]{0,22}(?:午[饭餐]|中午[^。！？\n]{0,12}(?:吃|用餐))/.test(reply)) return false;
  const days = new Set(trip.items.filter(isLunch).map(item => item.day));
  return days.size !== trip.dayCount;
}

// A shifted stop's old time can still be correct for another day or another
// stop. Exclude only the verified leading time of an unambiguous card.
// Other clock mentions, even later on the same line, still need checking.
function unverifiedClocks(text, trip, markerAt) {
  const remaining = text.replace(/^[ \t]*·[ \t]*([^｜|\n]+?)[ \t]*[｜|][ \t]*(?:建议|大概|大约|约)?[ \t]*(\d{1,2}[:：]\d{2})(?:[ \t]*[–—-][ \t]*(\d{1,2}[:：]\d{2}))?(?!\d)/gm,
    (prefix, name, start, end, at) => {
      const days = markerAt(at)?.days;
      if (days?.length !== 1) return prefix;
      const stops = trip.items.filter(item => item.day === days[0] && item.name === name);
      const timing = stops.length === 1 && stops[0].timing;
      if (!Number.isInteger(timing?.startMinute) || !clock(timing.startMinute).includes(start.replace('：', ':'))) return prefix;
      if (end && (!Number.isInteger(timing.durationMinutes) ||
          !clock(timing.startMinute + timing.durationMinutes).includes(end.replace('：', ':')))) return prefix;
      return '';
    });
  return new Set([...remaining.matchAll(/(?<!\d)\d{1,2}[:：]\d{2}(?!\d)/g)].map(m => m[0].replace('：', ':')));
}

export function replyConflicts(reply, trip, summary, weather = []) {
  const text = String(reply || '');
  const conflicts = [];
  const dayCount = trip.dayCount;

  // 1. Total length: "3天行程", "两天一晚".
  for (const match of text.matchAll(new RegExp(`(?<![第每前后提])(${NUMERAL})\\s*天(?=\\s*(?:${NUMERAL}\\s*晚|的?(?:行程|旅行|旅程|游|安排|草稿|路线)))`, 'g'))) {
    if (toNumber(match[1]) !== dayCount) conflicts.push(`回复说“${match[0]}”，行程是${dayCount}天`);
  }

  // 2. Nights: a total or one city's share must match the computed nights.
  const allowedNights = new Set([summary.nightsBetweenDays, ...Object.values(summary.nightsByCity || {})]);
  for (const match of text.matchAll(new RegExp(`(?:住|跨夜|天)\\s*(${NUMERAL})\\s*晚(?![上饭餐间])`, 'g'))) {
    if (!allowedNights.has(toNumber(match[1]))) conflicts.push(`回复说“${match[0]}”，草稿是跨夜${summary.nightsBetweenDays}晚`);
  }

  // 3. Days that do not exist, dates outside the trip, and places told on the
  // wrong day. A place mentioned before any day marker or in a separate summary paragraph is not checked.
  const markers = dayMarkers(text, summary.startDate, dayCount);
  const markerAt = at => markers.findLast(entry => entry.at < at && !hasScopeBreak(text.slice(entry.end, at)));
  for (const marker of markers) {
    if (marker.days?.some(day => day < 0 || day >= dayCount)) conflicts.push(`回复提到“${marker.text}”，不在这趟${dayCount}天的行程里`);
  }
  // In the day-block layout (“· 地点｜一句话”) the stop is the bullet's title, and the title starts with
  // the place: a place named inside another stop's sentence (“沿洱海走到才村”) or inside a longer
  // title (“· 窗边看西湖暮色”) is scenery, not a visit.
  const bulleted = /^\s*·\s*[^｜|\n]+[｜|]/m.test(text);
  const inBulletTitle = at => {
    const lineStart = text.lastIndexOf('\n', at - 1) + 1;
    return /^\s*·\s*$/.test(text.slice(lineStart, at));
  };
  const places = trip.items.filter(item => item.type === 'place' && item.name.length >= 2);
  for (const place of places) {
    for (let at = text.indexOf(place.name); at !== -1; at = text.indexOf(place.name, at + place.name.length)) {
      if (bulleted && !inBulletTitle(at)) continue;
      const marker = markerAt(at);
      if (!marker || !marker.days || isNonVisitReference(text, at, place.name)) continue;
      const title = bulleted ? text.slice(at).match(/^([^｜|\n]+?)[ \t]*[｜|]([^\n]*)/) : null;
      // A longer title must itself be on this day. “西湖边家常菜” is not a second visit to 西湖.
      if (title && title[1] !== place.name && trip.items.some(item =>
          marker.days.includes(item.day) && item.name === title[1])) continue;
      const clause = title?.[1] === place.name ? title[2] : '';
      const scheduled = marker.days.some(day => trip.items.some(item => item.day === day && item.name === place.name &&
        (item.type === 'place' ||
          item.type === 'rest' && /休息|歇脚|歇会|歇一|住处|落脚|回房|入住|午睡/.test(clause || '') && !/参观|游览|打卡|逛一圈/.test(clause))));
      if (!scheduled) conflicts.push(`回复把“${place.name}”说在${marker.text}，卡片上是第${place.day + 1}天`);
    }
  }

  // 4. Places the code moved to the stash must not be told as scheduled.
  const deferredCueRe = /备选|备用|候补|可选|移出|移入|放到|移到|挪到|先不排|没排|留给下次|机动加|临时加/;
  const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const item of summary.deferredItems || []) {
    if (trip.items.some(it => it.type === 'place' && it.day === (item.dayNumber ?? 1) - 1 && sameScheduledPlace(it, item))) continue;
    const variants = deferredPlaceNameVariants(item);
    if (!variants.some(v => text.includes(v))) continue;
    const listedAsStopBullet = variants.some(v => new RegExp(`^\\s*[·•・\\-]\\s*${escapeRe(v)}(?:\\s*[（(][^）)\\n]*[)）])?(?:\\s*[｜|：:]|$)`, 'mu').test(text));
    // A whole area (玉龙雪山) moved to the stash while a part of it (蓝月谷) stays that day:
    // naming the area in passing is how people talk about the part, so it is not a
    // contradiction. Listing the area as its own stop still is.
    if (!listedAsStopBullet && trip.items.some(it => it.type === 'place' && it.day === (item.dayNumber ?? 1) - 1 && placeWithinArea(it, item, trip.cityName || trip.city))) continue;
    const hasDeferredExplanation = sentences(text).some(sentence => deferredCueRe.test(sentence) && variants.some(v => sentence.includes(v)));
    if (listedAsStopBullet || !hasDeferredExplanation) {
      // Tell the reviser what stays that day, so it can rewrite the stop instead of guessing.
      const partsKept = trip.items.filter(it => it.type === 'place' && it.day === (item.dayNumber ?? 1) - 1
        && placeWithinArea(it, item, trip.cityName || trip.city)).map(it => it.name);
      conflicts.push(partsKept.length
        ? `“${item.name}”整体已移入备选区，第${item.dayNumber}天只保留了其中的“${partsKept.join('、')}”：删掉单列的“${item.name}”那一站，把当天写成去${partsKept.join('、')}，并用一句话说明${item.name}的其余部分（如大索道）放在备选区`
        : `“${item.name}”已移入备选区，回复仍把它当作当天安排`);
    }
  }

  // 5. Clock times the code pushed back.
  const adjustments = summary.timingReview?.adjustments || [];
  const clocks = adjustments.length ? unverifiedClocks(text, trip, markerAt) : null;
  for (const adjustment of adjustments) {
    const before = clock(adjustment.originalTiming.startMinute), after = clock(adjustment.timing.startMinute);
    if (before.some(label => !after.includes(label) && clocks.has(label))) {
      conflicts.push(`“${adjustment.name}”的时刻已顺延到${after[0]}，回复仍写${before[0]}`);
    }
  }

  // 6. Temperatures must come from a forecast that was actually fetched.
  const temperatures = new Set(weather.flatMap(result => result.status === 'ok'
    ? [result.current?.tempC, result.current?.feelsLikeC, ...(result.days || []).flatMap(day => [day.minC, day.maxC])]
    : []).filter(Number.isFinite).map(Math.round));
  for (const match of text.matchAll(/(?<!\d)(-?\d{1,2})\s*(?:℃|°C|°|度(?![数]))/g)) {
    const prefix = text.slice(Math.max(0, match.index - 14), match.index);
    if (/(?:温差|均温|均值|平均气温|平均温度|常年|往年|历年|北纬|南纬|东经|西经|坡度|角度)[^，,。；;\n]*$/.test(prefix)) continue;
    if (!temperatures.has(Number(match[1]))) conflicts.push(`回复里的气温“${match[0]}”不在查到的预报里`);
  }

  // 6b. A flight or train number found on Feizhu is what the user asked for: the reply has to name it.
  const names = new Map(trip.items.map(item => [item.id, item.name]));
  for (const leg of trip.extras?.connections || []) {
    const number = leg.schedule?.trainNo;
    if (number && !text.toUpperCase().includes(number.toUpperCase())) {
      conflicts.push(`回复没写${names.get(leg.fromId) || '出发地'}→${names.get(leg.toId) || '目的地'}的班次号 ${number}，在这一行写上班次号和时刻`);
    }
  }

  if (promisesMissingLunch(text, trip)) conflicts.push('有些天没有午餐安排，不能承诺每天都排了午饭。');

  // 7. Nothing is saved or booked until the user confirms in the interface.
  const claimed = text.match(/已(?:经)?(?:帮你)?(?:保存|存好|订好|预订|订了|预约好|买好)/);
  if (claimed) conflicts.push(`回复声称“${claimed[0]}”，草稿还没有确认，也没有任何预订`);

  // 8. Do not promise late morning departures across the whole trip when an early flight/train violates it without warning.
  const zhDayWord = ['', '一', '(?:二|两)', '三', '四', '五', '六', '七', '八', '九', '十'][dayCount] || String(dayCount);
  const allDaysRe = new RegExp(`(?:每天|全程|天天|(?:这\\s*)?(?:${dayCount}|${zhDayWord})\\s*天都)[^。！？\\n]{0,14}(?:从\\s*)?(?:十点|10[:：]?00|10点|九点半|9[:：]?30)(?:以后|之后|后)?(?:再)?(?:出门|出发)`);
  for (const warning of summary?.feasibility?.earlyDepartureWarnings || []) {
    const claimsAllDaysLate = allDaysRe.test(text);
    const promisesLateStart = /(?:十点|10[:：]?00|10点|九点半|9[:：]?30)(?:以后|之后|后)?(?:再)?(?:出门|出发)|不用早起|不赶早|睡到自然醒/.test(text);
    const acknowledgesEarlyAndLaterOption = /(?:早起|早点(?:起|出发|动身)|没法.*十点|赶不上|冲突)/.test(text)
      && /(?:改(?:成|选|换)?|换(?:成|一班)?|挑)[^。！？\n]{0,16}(?:下午|傍晚|晚一点|更晚|午后|晚班)/.test(text);
    if (claimsAllDaysLate || (promisesLateStart && !acknowledgesEarlyAndLaterOption)) {
      conflicts.push(`${warning.message}，正文不能笼统承诺每天十点后出门，需点明早起冲突并建议改晚班`);
    }
  }

  return [...new Set(conflicts)];
}

export function stripMetaReferencePhrasing(value) {
  return String(value || '')
    .replace(/（(?:编辑建议|官方资料摘要|游客经验)）/g, '')
    .replace(/(?:编辑建议|官方资料摘要|游客经验)\s*[：:]\s*/g, '')
    .replace(/(?:根据|按照|依照|从|看)?(?:参考资料|库内资料|本地资料|检索资料|数据库资料|静态资料|现有资料|体验资料)(?:里|中|上)?(?:显示|记载|提到|介绍|说明|来看|看|写着|说)[，,：:\s]*/g, '')
    .replace(/(?:参考)?资料(?:里|中)(?:给出|给|标注|提到|列出|写)?的(?:整体)?游玩(?:时长|时间)?参考(?:是|为)?(?=约|大概|通常|一般|\d)/g, '整个景区逛下来')
    .replace(/(?:参考)?资料(?:里|中)(?:给出|给|标注|提到|列出|写)的(?=(?:参考|建议|游玩|步行|标准|典型|范围|时长|时间|路线|距离|里程))/g, '')
    .replace(/资料里?给([^，,。！？；;\n]{1,8}?)的建议/g, '给$1的建议')
    .replace(/(?:参考)?资料里?(?:给)?的建议(就?是)/g, '建议$1')
    .replace(/资料里(?:提到|写着|记载|显示|说)[，,：:\s]*/g, '');
}

const closingUserPattern = /^(?:(?:好[的吧呀啦]?|行[吧呀]?|可以|收到|明白[了]?|懂了|谢谢[你啦]?|多谢|谢啦|先这样[吧]?|先不[^，,。！？\n]{0,8}|(?:暂时)?不用了|没别的事了?|拜拜|再见)[，,、！!。.~～\s]*)+$/;
const nextStepTailPattern = /[？?]|要不要|要我|需要我|想让我|跟我说|告诉我|说一声|说个|倾向哪种|选哪个|定下来|我(?:就|直接|再|可以|来)[^。！？\n]{0,24}(?:排|铺开|接起来|顺一顺|安排)/;

export function ensureNextStepOption(reply, suggestions = [], userInput = '', hasItinerary = false) {
  const text = String(reply || '').trim();
  // Saving is the page's own 保存这个行程 button; the model cannot save, so a chip asking it to only earns an apology.
  const chips = (Array.isArray(suggestions) ? [...suggestions] : []).filter(chip => !hasItinerary || !/保存/.test(String(chip)));
  if (!text || closingUserPattern.test(String(userInput || '').trim())) return { reply: text, suggestions: chips };
  // An itinerary is already on screen: offering to "排成完整行程" again reads as if the model forgot it.
  if (hasItinerary) return { reply: text, suggestions: chips };
  const paragraphs = text.split(/\n+/).map(line => line.trim()).filter(Boolean);
  // The offer may sit in the last paragraph or the one before a short closing remark.
  const tail = paragraphs.slice(-2).join('\n');
  if (nextStepTailPattern.test(tail)) {
    if (!chips.length && /(?:排|拼|理|顺|做)(?:一版|成|个|份|进)?[^。！？\n]{0,14}(?:行程|走法|路线|计划)/.test(tail)) {
      chips.push('好，帮我排成完整行程');
    }
    return { reply: text, suggestions: chips };
  }
  if (!chips.length) chips.push('好，帮我接着排成完整行程');
  const prompt = /(?:热门|打卡).*(?:小众|人少)|(?:小众|人少).*(?:热门|打卡)/.test(chips[0])
    ? '你想走经典热门打卡的路子，还是更想要人少舒服的体验？定下来我就接着帮你排成完整行程。'
    : '要不要我接着按这个思路帮你排成完整行程？';
  return { reply: `${text}\n\n${prompt}`, suggestions: chips };
}
