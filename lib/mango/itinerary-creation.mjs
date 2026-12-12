import { splitCityDays } from './planning-brief.mjs';
import { randomUUID } from 'node:crypto';
import { calculateBudget } from './agent-execution.mjs';
import { weatherDescZh } from './weather.mjs';
import { addDays } from './calendar-date.mjs';
import { alreadyMentionsDeferred, sameScheduledPlace } from './trip-feasibility.mjs';

const numeral = '[0-9一二两三四五六七八九十]{1,3}';
const normalizeCity = value => String(value || '').trim().replace(/市$/, '');
function number(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (value.includes('十')) { const [a, b] = value.split('十'); return (a ? digits[a] : 1) * 10 + (b ? digits[b] : 0); }
  return digits[value];
}

// Only the explicit per-day food / per-room-night form becomes code-owned.
// Unknown prices and other currencies are not inferred from the destination.
function requestedBudget(input, dayCount) {
  if (!dayCount || /美元|港元|港币|日元|欧元|台币|人民币以外/.test(input)) return null;
  const stay = input.match(/住宿(?:暂)?(?:按|为)?\s*([0-9]{1,2})晚\s*每间\s*([0-9]+(?:\.[0-9]{1,2})?)元/);
  const food = input.match(/餐饮[^，,。；;]{0,12}每(?:天|日)(?:共|合计)?\s*([0-9]+(?:\.[0-9]{1,2})?)元/);
  // Do not rewrite a partially understood budget or a per-person rate.
  if (!stay || !food || /每人|人均/.test(food[0])) return null;
  const roomMatch = input.match(/(?:住宿|房间)[^，,。；;]{0,8}?([0-9]+)间/);
  const rooms = roomMatch ? Number(roomMatch[1]) : 1;
  const nights = Number(stay[1]);
  const items = [
    { label: '住宿', unitAmountMinor: Math.round(Number(stay[2]) * 100), quantity: nights * rooms },
    { label: '餐饮', unitAmountMinor: Math.round(Number(food[1]) * 100), quantity: dayCount },
  ];
  if (items.some(item => !Number.isSafeInteger(item.unitAmountMinor) || item.unitAmountMinor < 0 || item.quantity < 1 || item.quantity > 10000)) return null;
  return { ...calculateBudget({ currency: 'CNY', items }), nights, rooms, days: dayCount,
    assumptions: roomMatch ? [] : ['房间数尚未明确，住宿先按1间房作参考'],
    note: '单价为用户给定的预算假设，不是酒店报价；只核算明确的住宿和餐饮，其他费用仍未知。' };
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const PERIOD_LABELS = ['上午', '下午', '傍晚'];
const LABEL_ANY_RE = /(?:编辑建议|官方资料摘要|游客经验)(?:\s*[：:])?\s*/gu;

function cleanNoParens(value) {
  return String(value || '')
    .replace(LABEL_ANY_RE, '')
    .replace(/（[^）]*）/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[（()）]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}


function monthDay(iso) {
  return `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
}

function weekdayZh(iso) {
  return WEEKDAYS[new Date(Date.parse(iso + 'T00:00:00Z')).getUTCDay()];
}

function headerDateRange(startDate, dayCount) {
  if (!startDate) return '';
  if (!dayCount || dayCount <= 1) return monthDay(startDate);
  const endIso = addDays(startDate, dayCount - 1);
  return startDate.slice(0, 7) === endIso.slice(0, 7)
    ? `${monthDay(startDate)}—${Number(endIso.slice(8, 10))}日`
    : `${monthDay(startDate)}—${monthDay(endIso)}`;
}

function shortenHighlight(raw, placeName = '') {
  let text = cleanNoParens(raw).split(/[。！？!?；;\n]/)[0].trim();
  if (!text) return '';
  if (placeName && text.startsWith(placeName) && text.length > placeName.length + 4) {
    text = text.slice(placeName.length).replace(/^[是为有以在于，,、\s]+/, '').trim();
  }
  text = text.replace(/^(?:已存报道提到|报道提到|官方介绍列有|官方介绍提到|核心看点包括|主要看点包括|主要看点为|看点包括|核心景观为)\s*/, '');
  const stripTail = s => s.replace(/[，,、：:。.；;]+$/, '').trim();
  text = stripTail(text);
  if (text.length <= 30) return text;
  const commaParts = text.split(/[，,]/).map(s => s.trim()).filter(Boolean);
  let acc = '';
  for (const part of commaParts) {
    const next = acc ? `${acc}，${part}` : part;
    if (next.length <= 30) acc = next;
    else break;
  }
  if (acc.length >= 4) return stripTail(acc);
  const enumParts = commaParts[0].split('、').map(s => s.trim()).filter(Boolean);
  let enumAcc = '';
  for (const part of enumParts) {
    const next = enumAcc ? `${enumAcc}、${part}` : part;
    if (next.length <= 30) enumAcc = next;
    else break;
  }
  if (enumAcc.length >= 4) return stripTail(enumAcc);
  return stripTail(text.slice(0, 30)).replace(/[的和与及在于]$/, '');
}

const asTipLine = line => {
  const s = String(line || '').trim();
  if (!s) return '';
  return s.startsWith('※') ? s.replace(/^※\s*/, '※ ') : `※ ${s}`;
};

function forecastNotes(weather = [], summary = null) {
  // 行程还没定出发日：眼下这几天的预报和出行无关，不往行程介绍里贴。
  if (summary && !summary.startDate) return [];
  const tripDates = summary?.startDate && summary?.dayCount
    ? new Set(Array.from({ length: summary.dayCount }, (_, i) => addDays(summary.startDate, i)))
    : null;
  let outOfRangeAdded = false;
  const lines = [];
  for (const result of weather) {
    const city = cleanNoParens(result?.city || '');
    if (result?.status !== 'ok' || !result.days?.length) {
      lines.push(asTipLine(`${city || '当地'}的天气这会儿没查到准信，临近出发再看一眼预报。`));
      continue;
    }
    const days = tripDates ? result.days.filter(day => tripDates.has(day.date)) : result.days;
    if (tripDates && !days.length) {
      if (!outOfRangeAdded) {
        outOfRangeAdded = true;
        lines.push(asTipLine('出发日还没进天气预报范围，临近出发再看一眼。'));
      }
      continue;
    }
    lines.push(asTipLine(
      `${city}天气预报：`
      + days.map(day => `${day.date.slice(5)} ${weatherDescZh(day.desc) || '天气未知'} ${day.minC ?? '未知'}${day.minC < 0 || day.maxC < 0 ? ' 到 ' : '—'}${day.maxC ?? '未知'}℃`).join('；')
      + '。',
    ));
  }
  return lines;
}

function extraBudgetNotes(summary, calculatedBudgets = []) {
  return summary?.budget ? [] : calculatedBudgets.map(budget => {
    const subtotal = budget.knownSubtotalMinor / 100;
    return `已知费用小计 ${subtotal} ${budget.currency}${budget.unknownItems.length ? '，另有部分项目金额待定' : '，其余吃住行另算'}。`;
  });
}

function spokenHighlightLead(highlight) {
  if (!highlight) return '';
  const focus = highlight.match(/^(.{2,16})可关注\s*(.+)$/);
  if (focus) return '想看' + focus[1] + '的话，可以留意' + focus[2];
  if (/^可关注\s*/.test(highlight)) return `可以重点看看${highlight.replace(/^可关注\s*/, '')}`;
  if (/^可看\s*/.test(highlight)) return `可以看看${highlight.replace(/^可看\s*/, '')}`;
  if (/^可(?:围绕|按)\s*/.test(highlight)) return `可以顺着${highlight.replace(/^可(?:围绕|按)\s*/, '')}`;
  // A bare stroll ("散步", "走走") is an activity, not a sight to look at.
  if (/^(?:散散?步|走走|溜达|转转|闲逛|随便逛逛?)/.test(highlight)) return `可以在这儿${highlight}`;
  if (/^(?:沿|顺着|绕|从|往|由)/.test(highlight)) return `可以${highlight}`;
  if (/^(?:看|逛|走|登|乘|坐|拍|听|吃|尝|泡|游|漫步|打卡|探访|参观|欣赏)/.test(highlight)) return `可以去${highlight}`;
  if (/(?:小吃|美食|米线|饵丝|餐馆|夜市)$/.test(highlight)) return `可以去尝尝${highlight}`;
  return /[，。]|适合|建议|可以|这里|记得|不妨/.test(highlight) ? highlight : `可以顺路看看${highlight}`;
}

export function placeProfileHighlight(item) {
  const name = cleanNoParens(item.name);
  const facts = (item.evidence?.facts || []).filter(fact => ['sourced', 'published_rule'].includes(fact?.status));
  const hit = facts.find(fact => fact.text?.includes(' · 看点（'));
  const rawHighlight = hit ? hit.text.replace(/^[^：:]+[：:]\s*/, '').trim() : '';
  let highlight = rawHighlight && !/^(?:未知|暂无|未说明)[。.]?$/.test(rawHighlight)
    ? shortenHighlight(rawHighlight, name)
    : '';
  if (!highlight) {
    const rawNote = String(item.time || '')
      .replace(/^【待核实】\s*/, '')
      .replace(/^\s*(?:建议\s*)?\d{1,2}:\d{2}(?:[–—-]\d{1,2}:\d{2})?(?:左右|前后)?[，,、\s]*/, '')
      .replace(/^(?:早上|清晨|上午|中午|午后|下午|傍晚|晚上|晚间)\s*/, '');
    const note = shortenHighlight(rawNote, name);
    if (note && note !== name) highlight = note;
  }
  const hours = item.planning?.visit?.typicalHours ?? item.planning?.visit?.minHours;
  const hasHours = Number.isFinite(hours) && hours > 0;
  const lead = spokenHighlightLead(highlight);
  let sentence;
  if (lead && hasHours) {
    sentence = `${lead}，留出${hours}小时左右慢慢逛就挺舒服。`;
  } else if (lead) {
    sentence = /(?:走一小段|逛一圈|转一圈|散散?步|走走|溜达|转转|闲逛|逛逛?)$/.test(lead)
      ? `${lead}，不用赶时间。`
      : `${lead}，按自己的步调慢慢逛就好。`;
  } else if (hasHours) {
    sentence = `到了那边留出${hours}小时左右慢慢逛一圈就好。`;
  } else {
    sentence = '到了那边按自己的节奏慢慢逛一圈就好。';
  }
  return { name, sentence: cleanNoParens(sentence) };
}

function inferCityFromHub(name) {
  const cleaned = cleanNoParens(name);
  const m = cleaned.match(/^([\p{Script=Han}]{2,5}?)(?:白云|三义|长水|宝安|虹桥|浦东|双流|天府|高崎|江北|萧山|禄口|大兴|首都)?(?:国际)?(?:机场|航站楼|[东南西北中]?站|火车站|高铁站|客运站|出发)$/u);
  return m ? normalizeCity(m[1]) : '';
}

function pairIntercityPhrase(leaveItem, arriveItem, proposal, isLastDay) {
  const fromCity = normalizeCity(leaveItem.cityName) || inferCityFromHub(leaveItem.name);
  const toCity = normalizeCity(arriveItem.cityName) || inferCityFromHub(arriveItem.name) || normalizeCity(proposal?.cityName);
  if (!fromCity || !toCity || fromCity === toCity) return '';
  const conn = (proposal?.extras?.connections || []).find(c => c.fromId === leaveItem.id && c.toId === arriveItem.id);
  const mode = conn?.mode || '';
  const blob = `${leaveItem.name || ''} ${arriveItem.name || ''} ${leaveItem.time || ''} ${arriveItem.time || ''}`;
  if (mode === 'flight' || /机场|飞|航班|航站楼/.test(blob)) return `${fromCity}飞${toCity}`;
  const tailVerb = isLastDay ? '回' : '去';
  if (mode === 'train' || /高铁|动车/.test(blob)) return `${fromCity}坐高铁${tailVerb}${toCity}`;
  if (/火车|站|列车/.test(blob)) return `${fromCity}坐火车${tailVerb}${toCity}`;
  if (mode === 'ferry' || /码头|轮渡|船/.test(blob)) return `${fromCity}坐船${tailVerb}${toCity}`;
  if (mode === 'bus' || mode === 'car') return `${fromCity}坐车${tailVerb}${toCity}`;
  return `${fromCity}${tailVerb}${toCity}`;
}

function singleTransitPhrase(item, fallbackCity) {
  const city = normalizeCity(item.cityName) || inferCityFromHub(item.name) || fallbackCity;
  if (/机场|航站楼|飞|航班/.test(item.name || '')) {
    return item.type === 'leave' ? (city ? `从${city}乘机出发` : '乘机出发') : (city ? `飞抵${city}` : '乘机抵达');
  }
  if (/站|高铁|火车|列车/.test(item.name || '')) {
    return item.type === 'leave' ? (city ? `从${city}坐车出发` : '坐车出发') : (city ? `抵达${city}` : '抵达');
  }
  return cleanNoParens(item.name);
}

function settleOrFoodClause(item) {
  const rawName = cleanNoParens(item.name);
  if (item.type === 'food') {
    if (!rawName || /^午餐$/.test(rawName)) return '中午简单吃口饭';
    if (item.period === 2 && !/^(?:傍晚|晚上|晚间|晚餐|晚饭)/.test(rawName) && /^(?:在|去|到)/.test(rawName)) {
      return `晚上${rawName}`;
    }
    return rawName;
  }
  if (item.type === 'rest') {
    if (!rawName || rawName === '休息日') return '在住处留白休息';
    if (rawName === '午后休息') return '下午留空歇息';
    return rawName;
  }
  return rawName;
}

function fallbackDayLines(proposal, dayCount, startDate = proposal?.startDate || null) {
  if (!proposal?.items?.length) return '';
  const fallbackCity = normalizeCity(proposal.cityName);
  return Array.from({ length: dayCount }, (_, day) => {
    const dayItems = proposal.items.filter(item => item.day === day);
    if (!dayItems.length) return '';
    const iso = startDate ? addDays(startDate, day) : null;
    const heading = iso ? `第${day + 1}天 · ${monthDay(iso)} ${weekdayZh(iso)}` : `第${day + 1}天`;

    const pairedIds = new Set();
    let intercityPhrase = '', intercityIndex = -1, intercityPeriod = 0;
    const leaveIdx = dayItems.findIndex(item => item.type === 'leave');
    const arriveIdx = leaveIdx >= 0 ? dayItems.findIndex((item, idx) => idx > leaveIdx && item.type === 'arrive') : -1;
    if (leaveIdx >= 0 && arriveIdx > leaveIdx) {
      const phrase = pairIntercityPhrase(dayItems[leaveIdx], dayItems[arriveIdx], proposal, day > 0 && day === dayCount - 1);
      if (phrase) {
        pairedIds.add(dayItems[leaveIdx].id);
        pairedIds.add(dayItems[arriveIdx].id);
        intercityPhrase = phrase;
        intercityIndex = leaveIdx;
        intercityPeriod = dayItems[leaveIdx].period ?? 0;
      }
    }

    const places = dayItems.filter(item => item.type === 'place');
    if (!places.length) {
      const clauses = [];
      dayItems.forEach((item, idx) => {
        if (idx === intercityIndex && intercityPhrase) clauses.push(intercityPhrase);
        if (pairedIds.has(item.id) || item.type === 'wake') return;
        const clause = ['leave', 'arrive'].includes(item.type)
          ? singleTransitPhrase(item, fallbackCity)
          : settleOrFoodClause(item);
        if (clause && !clauses.includes(clause)) clauses.push(clause);
      });
      const sentence = clauses.length ? `${clauses.join('，')}。` : '在住处附近轻松休整。';
      return `${heading}\n${sentence}`;
    }

    const firstPlaceIdx = dayItems.findIndex(item => item.type === 'place');
    const entries = [];
    if (intercityPhrase && intercityIndex < firstPlaceIdx) {
      entries.push({
        period: intercityPeriod ?? 0,
        subOrder: 0,
        stopLine: `· ${intercityPhrase}｜到了先去住处把行李放好，歇口气再出门。`,
      });
    }
    places.forEach((place, idx) => {
      const { name, sentence } = placeProfileHighlight(place);
      entries.push({
        period: place.period ?? 0,
        subOrder: 1,
        idx,
        stopLine: `· ${name}｜${sentence}`,
      });
    });
    if (intercityPhrase && intercityIndex > firstPlaceIdx) {
      const isReturn = day > 0 && day === dayCount - 1;
      entries.push({
        period: intercityPeriod ?? 2,
        subOrder: 2,
        stopLine: `· ${intercityPhrase}｜${isReturn ? '收拾好行李动身返程，不用匆匆忙忙赶路。' : '安顿好行李再继续后面的安排。'}`,
      });
    }
    entries.sort((a, b) => a.period - b.period || a.subOrder - b.subOrder || (a.idx ?? 0) - (b.idx ?? 0));
    const lines = [];
    let lastPeriodLabel = '';
    for (const entry of entries) {
      const periodLabel = PERIOD_LABELS[entry.period] || '上午';
      if (periodLabel !== lastPeriodLabel) {
        lines.push(periodLabel);
        lastPeriodLabel = periodLabel;
      }
      lines.push(entry.stopLine);
    }
    return `${heading}\n${lines.join('\n')}`;
  }).filter(Boolean).join('\n\n');
}

// New-plan dates and arithmetic come from structured results, not a second
// free-text retelling. Existing conversations and incremental edits stay prose.
export function creationReplyText(summary, weather = [], calculatedBudgets = [], proposal = null) {
  const cities = [...new Set([
    ...summary.days.flatMap(day => day.cities.length ? day.cities : day.overnightCity ? [day.overnightCity] : []),
    ...(proposal?.cityName ? [normalizeCity(proposal.cityName)] : []),
  ].map(cleanNoParens).filter(Boolean))];
  const cityText = cities.join('、') || '本次行程';
  const dateRange = headerDateRange(summary.startDate, summary.dayCount);
  const nightText = summary.nightsBetweenDays > 0
    ? `${summary.dayCount} 天 ${summary.nightsBetweenDays} 晚，住宿还没订。`
    : `${summary.dayCount} 天，当天往返。`;
  const header = `草稿排好了：${dateRange ? dateRange + '，' : ''}${cityText} ${nightText}`;
  const dayBlocks = fallbackDayLines(proposal, summary.dayCount, summary.startDate);

  const activeDeferredItems = (summary.deferredItems || []).filter(item =>
    !proposal?.items?.some(it => it.type === 'place' && it.day === item.dayNumber - 1 && sameScheduledPlace(it, item)),
  );
  const omittedUserPlaces = summary.feasibility?.omittedUserPlaces || [];
  const tipLines = [
    ...forecastNotes(weather, summary),
    ...(omittedUserPlaces.length
      ? omittedUserPlaces.map(item => `${cleanNoParens(item.reason)}。`)
      : []),
    ...(activeDeferredItems.length
      ? [`按每天可用游览时长核算，${activeDeferredItems.map(item => `第${item.dayNumber}天的${cleanNoParens(item.name)}${item.visitHours ? `约${item.visitHours}小时` : ''}`).join('、')}排进去会超时太赶，已先移入备选区，想换回来随时拖进日程。`]
      : []),
    ...(summary.feasibility?.earlyDepartureWarnings?.length
      ? summary.feasibility.earlyDepartureWarnings.map(w => `${cleanNoParens(w.message)}。`)
      : []),
    ...(summary.addedSlots?.length
      ? [`中间预留了 ${summary.addedSlots.length} 个午饭或休息空档，具体地点和时间随时再补。`]
      : []),
    ...(summary.timingReview?.adjustments?.length
      ? [`有 ${summary.timingReview.adjustments.length} 处时间撞上了，已顺延并留出 15 分钟机动。`]
      : []),
    ...(summary.timingReview?.conflicts?.length
      ? [`有 ${summary.timingReview.conflicts.length} 处时间凑得太紧，已先放空时刻并保留卡片。`]
      : []),
    ...(summary.unlocatedPlaces?.length
      ? [`${[...new Set(summary.unlocatedPlaces.map(item => cleanNoParens(item.name)))].join('、')}在地图上还没定好位，出发前我再帮你对一下具体位置。`]
      : []),
    ...(summary.budget ? [budgetNote(summary.budget)] : extraBudgetNotes(summary, calculatedBudgets)),
  ].filter(Boolean).map(line => asTipLine(cleanNoParens(line)));

  const closingLine = '觉得顺眼就点下面「确认」存下来，想改哪天直接说。';
  return [cleanNoParens(header), dayBlocks, tipLines.join('\n'), closingLine].filter(Boolean).join('\n\n');
}

// Deliberately bounded: only explicit forms in this request become hard rules.
// The model still handles conversational requirements, but cannot weaken these.
// "从广州出发去泉州玩" → "泉州": keep the place after the last travel verb and drop a trailing activity word.
export function creationRequirements(input, confirmedDays = null) {
  const text = String(input).normalize('NFKC');
  const datedStart = text.match(/(\d{4})年(\d{1,2})月(\d{1,2})日\s*(?:早上|上午|中午|下午|晚上)?\s*(?:到|抵达|出发|开始)/);
  const date = datedStart ? `${datedStart[1]}-${datedStart[2].padStart(2, '0')}-${datedStart[3].padStart(2, '0')}` : null;
  const startDate = date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date ? date : null;
  const total = text.match(new RegExp(`(${numeral})\\s*天(?:的)?(?:行程|旅行|旅程|游|草稿)`));
  const split = splitCityDays(text);
  const allocation = split && (!confirmedDays || split.days === confirmedDays) ? split.blocks : [];
  const cap = text.match(new RegExp(`每(?:天|日)[^，,。；;\\n]{0,8}(?:最多|不超过|至多)(${numeral})(?:个|处)?(?:主要|重点)?景点`));
  const positive = word => new RegExp(`(?:安排|保留|预留|留出|包含)[^，,。；;\\n]{0,12}(?:${word})`).test(text) && !new RegExp(`(?:不安排|不用|无需|不要)[^，,。；;\\n]{0,8}(?:${word})`).test(text);
  const restDays = [...text.matchAll(new RegExp(`第(${numeral})天[^，,。；;\\n]{0,5}(?:整天休息|只休息)`, 'g'))].map(match => number(match[1]));
  const dayCount = total ? number(total[1]) : allocation.length > 1 ? allocation.reduce((sum, block) => sum + block.days, 0) : null;
  // A single "泉州两天" is just the trip length; only a split across cities ("厦门两天，泉州一天") pins days to cities.
  return { dayCount: dayCount >= 1 && dayCount <= 21 ? dayCount : null, startDate, cityDays: allocation.length > 1 ? allocation : [],
    budget: requestedBudget(text, confirmedDays ?? dayCount), maxPlacesPerDay: cap ? number(cap[1]) : null, lunch: positive('午餐|午饭'), rest: positive('休息|午休'), restDays,
    note: '这里只列当前用户原话中明确识别的规则，未列出的条件仍须遵守。城市天数按出现顺序分段，跨城交通可从前一城市出发。' };
}

function invalid(messages) {
  const error = new Error('新行程未通过创建检查：' + messages.join('；') + '。请只修正这些安排后重新提交。');
  error.status = 502; error.code = 'ITINERARY_CONSTRAINT'; throw error;
}
const textOf = item => `${item.name} ${item.time}`;
const lunchItem = item => /午餐(?!后)|午饭(?!后)/.test(textOf(item)) && ['food', 'rest'].includes(item.type);
const restItem = item => item.type === 'rest';

// A planning allowance, never a claimed route duration. Only new/full-replan
// drafts use this policy; locked bookings and partial edits keep their times.
const ADJUSTMENT_BUFFER_MINUTES = 15;
const minuteLabel = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

function orderPlanTimes(trip, changes) {
  for (const item of trip.items) {
    const start = item.timing?.startMinute;
    if (start == null) continue;
    const period = start < 720 ? 0 : start < 1080 ? 1 : 2;
    if (item.period !== period) { changes.push({ itemId: item.id, kind: 'period', from: item.period, to: period }); item.period = period; }
  }
  trip.items.sort((a, b) => a.day - b.day || a.period - b.period);
  // Unknown-time stops remain order barriers within their period.
  for (let start = 0; start < trip.items.length;) {
    const first = trip.items[start];
    if (first.timing?.startMinute == null) { start++; continue; }
    let end = start + 1;
    while (end < trip.items.length && trip.items[end].day === first.day && trip.items[end].period === first.period && trip.items[end].timing?.startMinute != null) end++;
    const run = trip.items.slice(start, end).sort((a, b) => a.timing.startMinute - b.timing.startMinute);
    trip.items.splice(start, end - start, ...run); start = end;
  }
}

function adjustedTimeText(item, originalStart) {
  const start = item.timing.startMinute, end = start + item.timing.durationMinutes;
  // Keep the activity description, but not its superseded clock/period. The
  // full original text is retained in the adjustment record for review.
  const description = String(item.time || '').replaceAll(minuteLabel(originalStart), minuteLabel(start))
    .replace(/^\s*(?:建议\s*)?\d{1,2}:\d{2}(?:[–—-]\d{1,2}:\d{2})?(?:左右|前后)?[，,、\s]*/, '')
    .replace(/^(?:早上|上午|中午|午后|下午|傍晚|晚上|晚间)/, '');
  return `建议${minuteLabel(start)}–${minuteLabel(end)}，${description.slice(0, 100)}（自动顺延；前段预留${ADJUSTMENT_BUFFER_MINUTES}分钟机动，交通待核实）`;
}

function normalizePlanTimes(trip) {
  const changes = [], conflicts = [], adjustments = [];
  orderPlanTimes(trip, changes);
  const defer = (item, previous, next, reason) => {
    conflicts.push({ dayNumber: item.day + 1, itemId: item.id, name: item.name,
      previousItemId: previous.id, nextItemId: next.id, originalTiming: { ...item.timing }, reason });
    delete item.timing.startMinute; delete item.timing.locked;
    item.time = `${item.time.slice(0, 160)}（建议时刻有重叠，具体时刻待调整）`;
  };
  for (let day = 0; day < trip.dayCount; day++) {
    const timed = trip.items.filter(item => item.day === day && item.timing?.startMinute != null)
      .sort((a, b) => a.timing.startMinute - b.timing.startMinute);
    const scheduled = [];
    for (let index = 0; index < timed.length; index++) {
      const item = timed[index], timing = item.timing;
      let previous = scheduled.at(-1);
      if (timing.locked) {
        while (previous && previous.timing.startMinute + previous.timing.durationMinutes > timing.startMinute) {
          if (previous.timing.locked) invalid([`第${day + 1}天的${previous.name}与${item.name}固定时刻重叠`]);
          defer(previous, previous, item, '不能顺延到已锁定活动之后');
          scheduled.pop(); previous = scheduled.at(-1);
        }
      } else if (previous && previous.timing.startMinute + previous.timing.durationMinutes > timing.startMinute) {
        if (timing.durationMinutes == null) {
          defer(item, previous, item, '停留时长未知，无法自动安排新时段');
          continue;
        }
        const start = previous.timing.startMinute + previous.timing.durationMinutes + ADJUSTMENT_BUFFER_MINUTES;
        const nextLocked = timed.slice(index + 1).find(next => next.timing.locked);
        const latestEnd = nextLocked ? nextLocked.timing.startMinute - ADJUSTMENT_BUFFER_MINUTES : 1440;
        if (start + timing.durationMinutes > latestEnd) {
          defer(item, previous, item, nextLocked ? '顺延会挤占后续锁定时刻' : '顺延会超过当天');
          continue;
        }
        const originalTiming = { ...timing }, originalTime = item.time;
        timing.startMinute = start;
        item.time = adjustedTimeText(item, originalTiming.startMinute);
        adjustments.push({ dayNumber: day + 1, itemId: item.id, name: item.name, previousItemId: previous.id,
          originalTiming, timing: { ...timing }, originalTime, bufferMinutes: ADJUSTMENT_BUFFER_MINUTES, bufferBasis: 'planning_allowance' });
      }
      // A fixed start still constrains prior activities when its end is unknown.
      if (timing.durationMinutes != null) scheduled.push(item);
    }
  }
  orderPlanTimes(trip, changes);
  return { changes, adjustments, conflicts,
    note: '自动顺延只消除已知活动时段重叠，保持停留时长；15分钟是规划机动量，不是查询到的交通耗时。未定位、交通和营业限制仍需核实。' };
}

// Adds editable, unlocated planning slots, never a fabricated restaurant/hotel.
function slot(day, cityName, kind) {
  return { id: `item-${randomUUID()}`, day, period: 1, cityName, type: kind === 'lunch' ? 'food' : 'rest',
    activityKind: kind, routeRole: 'context', name: kind === 'lunch' ? '午餐（餐厅待选）' : '午后休息（地点待定）',
    time: kind === 'lunch' ? '预留午餐时间，具体时刻待定' : '午餐后预留休息，具体时长待定', evidence: { sources: [], claims: [] } };
}

// Use a real, timed gap. A drink or an explicit rest stays a rest.
// No restaurant, opening hours, travel time or reservation is inferred.
export function suggestMealInGap(trip, words) {
  if (/不(?:用|想|需要|要|必)?(?:给我|帮我)?(?:安排|排|吃|推荐)?.{0,6}(?:餐|吃|晚饭|美食)|(?:吃饭|餐饮|三餐|晚饭|晚餐).{0,5}(?:不用|不排|自理|自带|自己|随意)|不排别的|只要景点|只排景点|不加别的|留白|断食|禁食/.test(words)) return;
  for (let day = 1; day < trip.dayCount - 1 && trip.items.length < 210; day++) {
    const items = trip.items.filter(item => item.day === day);
    const visits = items.filter(item => item.type === 'place');
    if (visits.length !== 1 || items.some(item => !['place', 'rest'].includes(item.type) ||
        !Number.isFinite(item.timing?.startMinute) || !Number.isFinite(item.timing?.durationMinutes) ||
        item.cityName !== visits[0].cityName || /酒店|旅馆|民宿|住宿|留白|自由活动/.test(item.name))) continue;
    items.sort((a, b) => a.timing.startMinute - b.timing.startMinute);
    const ends = items.map(({ timing }) => timing.startMinute + timing.durationMinutes);
    if (ends.some((end, i) => i + 1 < items.length && end > items[i + 1].timing.startMinute)) continue;
    const notes = items.map(textOf).join(' ');
    // Leave at least half an hour on each side. Never shift a visit to fit a meal.
    const lunchAt = ends.findIndex((end, index) => {
      const start = Math.max(720, end + 30);
      return start <= 810 && items[index + 1]?.timing.startMinute >= start + 90;
    });
    const lunch = lunchAt >= 0 && !/午饭|午餐|中饭|中午.{0,7}吃/.test(notes);
    const end = ends.at(-1);
    if (!lunch && (end < 900 || end > 1200 || /晚餐|晚饭|晚宴|夜宵/.test(notes))) continue;
    const startMinute = lunch ? Math.max(720, ends[lunchAt] + 30) : Math.max(1080, end + 30);
    trip.items.push({
      id: 'item-' + randomUUID(), day, period: lunch ? 1 : 2, cityName: visits[0].cityName, type: 'food', routeRole: 'context',
      name: lunch ? '就近吃午饭' : '逛完吃晚饭',
      time: lunch ? '就在上午逛的地方附近找家小馆子，吃完歇会儿，下午再接着走。' : '玩够了就在回去的路上找家小馆子坐下来吃，别为了赶饭点提前走。',
      timing: { startMinute, durationMinutes: 60 }, evidence: { facts: [], sources: [] },
    });
  }
}

export function compileItineraryCreation(proposal, requirements, existingStash = []) {
  const trip = structuredClone(proposal), issues = [], added = [], deferred = [];
  const timingReview = normalizePlanTimes(trip);
  if (requirements.startDate) {
    if (trip.startDate && trip.startDate !== requirements.startDate) issues.push(`出发日期应为${requirements.startDate}`);
    else trip.startDate = requirements.startDate;
  }
  if (requirements.dayCount && trip.dayCount !== requirements.dayCount) issues.push(`用户要求${requirements.dayCount}天，当前为${trip.dayCount}天`);
  const expected = requirements.cityDays.flatMap(block => Array(block.days).fill(block.city));
  if (expected.length && expected.length !== trip.dayCount) issues.push(`城市分段共${expected.length}天，与行程${trip.dayCount}天不一致`);
  for (let day = 0; day < trip.dayCount; day++) {
    const scheduledPlaces = trip.items.filter(item => item.day === day && item.type === 'place');
    const limit = requirements.restDays.includes(day + 1) ? 0 : requirements.maxPlacesPerDay;
    if (limit !== null) {
      const seenGroups = [];
      const overflow = [];
      for (const placeItem of scheduledPlaces) {
        const matchGroup = seenGroups.find(g => sameScheduledPlace(g, placeItem));
        if (matchGroup) continue;
        if (seenGroups.length < limit) {
          seenGroups.push(placeItem);
        } else {
          overflow.push(...scheduledPlaces.filter(cand => sameScheduledPlace(cand, placeItem)));
        }
      }
      const uniqueOverflow = [];
      const ids = new Set(overflow.map(item => item.id));
      for (const item of overflow) {
        if (!uniqueOverflow.some(prev => sameScheduledPlace(prev, item))) uniqueOverflow.push(item);
      }
      trip.items = trip.items.filter(item => !ids.has(item.id));
      deferred.push(...uniqueOverflow);
    }
    if (requirements.restDays.includes(day + 1) && !trip.items.some(item => item.day === day && item.type === 'rest')) {
      const item = slot(day, expected[day] || scheduledPlaces[0]?.cityName || trip.cityName, 'rest');
      item.name = '休息日'; item.time = '整天留白休息，不安排景点'; item.period = 0;
      trip.items.push(item); added.push({ itemId: item.id, dayNumber: day + 1, name: item.name });
    }
    const items = trip.items.filter(item => item.day === day), places = items.filter(item => item.type === 'place');
    if (!items.length) { issues.push(`第${day + 1}天没有安排，休息日也要保留休息卡片`); continue; }
    if (expected[day] && places.some(item => normalizeCity(item.cityName) !== expected[day])) issues.push(`第${day + 1}天的景点应在${expected[day]}`);
    // Do not shuffle fixed bookings or add a meal after a final departure.
    // A missing slot near a fixed clock needs the model to reconcile the plan.
    const missing = [requirements.lunch && !items.some(lunchItem) ? 'lunch' : null,
      requirements.rest && !items.some(restItem) ? 'rest' : null].filter(Boolean);
    if (!missing.length) continue;
    const afternoon = items.find(item => item.period >= 1 && !['arrive', 'wake'].includes(item.type));
    const before = afternoon || items.at(-1);
    const terminalLeave = before.type === 'leave' && before === items.at(-1);
    const position = trip.items.indexOf(before) + (!afternoon && !terminalLeave ? 1 : 0);
    const cityName = before.cityName || expected[day] || '';
    if (items.some(item => item.timing?.startMinute != null) || (terminalLeave && before.period === 0)) {
      issues.push(`第${day + 1}天缺少${missing.map(kind => kind === 'lunch' ? '午餐' : '休息').join('、')}，请结合已有固定时刻/离开时间补齐`); continue;
    }
    const additions = missing.map(kind => slot(day, cityName, kind));
    trip.items.splice(position, 0, ...additions); added.push(...additions.map(item => ({ itemId: item.id, dayNumber: day + 1, name: item.name })));
  }
  if (trip.items.length > 210) issues.push('补齐后超过210张卡片');
  if (existingStash.length + deferred.length > 210) issues.push('备选区已满，不能安全保留超额景点');
  if (issues.length) invalid(issues);
  trip.items.sort((a, b) => a.day - b.day || a.period - b.period);
  if (deferred.length) trip.extras = { schemaVersion: 1, stash: structuredClone([...existingStash, ...deferred]) };
  const days = Array.from({ length: trip.dayCount }, (_, day) => {
    const items = trip.items.filter(item => item.day === day), last = items.at(-1);
    // A last departure can mean overnight transit; do not count it as a hotel.
    const overnightCity = day < trip.dayCount - 1 && last.type !== 'leave' ? normalizeCity(last.cityName) || null : null;
    return { dayNumber: day + 1, cities: [...new Set(items.filter(item => item.type === 'place').map(item => normalizeCity(item.cityName)).filter(Boolean))],
      placeCount: items.filter(item => item.type === 'place').length, lunch: items.some(lunchItem), rest: items.some(restItem), overnightCity };
  });
  const nightsByCity = {};
  for (const day of days) if (day.overnightCity) nightsByCity[day.overnightCity] = (nightsByCity[day.overnightCity] || 0) + 1;
  const nights = Math.max(0, trip.dayCount - 1), knownNights = Object.values(nightsByCity).reduce((sum, n) => sum + n, 0);
  const summary = { dayCount: trip.dayCount, startDate: trip.startDate || null, checkedRequirements: requirements,
    nightsBetweenDays: nights, nightsByCity, unknownNights: nights - knownNights, days, addedSlots: added,
    deferredItems: deferred.map(item => ({ itemId: item.id, dayNumber: item.day + 1, name: item.name })),
    timingReview, budget: requirements.budget,
    unlocatedPlaces: trip.items.filter(item => item.type === 'place' && !item.location).map(item => ({ itemId: item.id, name: item.name, dayNumber: item.day + 1 })),
    note: '晚数由每日最后安排推算，跨夜交通未确定时保留未知；不代表酒店已订。占位餐饮/休息没有地点和固定时间，路线及营业仍待核实。' };
  return { proposal: trip, creationSummary: summary };
}

function budgetNote(budget) {
  if (!budget) return '';
  const amount = minor => String(minor / 100);
  return `预算按给定单价估算：住宿 ${budget.nights} 晚 × ${budget.rooms} 间 × ${amount(budget.lines[0].unitAmountMinor)} 元 = ${amount(budget.lines[0].totalMinor)} 元，餐饮 ${budget.days} 天 × ${amount(budget.lines[1].unitAmountMinor)} 元 = ${amount(budget.lines[1].totalMinor)} 元，两项合计 ${amount(budget.knownSubtotalMinor)} 元${budget.assumptions.length ? '，住宿暂按 1 间房估算' : ''}，其余花销另算。`;
}

// What the code itself changed after the model wrote its reply. The model
// could not know these, so they are always told, whoever wrote the reply.
function changeNoteLines(summary, modelReply = '', proposal = null) {
  const replyStr = String(modelReply || '');
  const activeDeferred = (summary.deferredItems || []).filter(item =>
    !proposal?.items?.some(it => it.type === 'place' && it.day === item.dayNumber - 1 && sameScheduledPlace(it, item)),
  );
  const unmentionedDeferred = activeDeferred.filter(item => !alreadyMentionsDeferred(replyStr, item));
  const unmentionedOmitted = (summary.feasibility?.omittedUserPlaces || []).filter(item => {
    const terms = [...(item.matchAny || []), item.name, item.trigger].filter(Boolean);
    return !terms.some(t => replyStr.includes(t));
  });
  const mentionsAlternative = /(?:早起|早点(?:起|出发|动身)|赶不上)/.test(replyStr)
    && /(?:改(?:成|选|换)?|换(?:成|一班)?)[^。！？\n]{0,16}(?:下午|傍晚|晚一点|更晚|午后|晚班)/.test(replyStr);
  const unmentionedEarlyWarnings = mentionsAlternative ? [] : summary.feasibility?.earlyDepartureWarnings || [];
  return [
    ...unmentionedOmitted.map(item => `${cleanNoParens(item.reason)}。`),
    summary.addedSlots.length ? `中间顺手留了 ${summary.addedSlots.length} 个午饭或休息的空档，具体吃哪家和几点之后随时补。` : '',
    unmentionedDeferred.length ? `按每天游览时长上限核算，${unmentionedDeferred.map(item => `第${item.dayNumber}天的${cleanNoParens(item.name)}`).join('、')}排进去太赶，我先挪到备选区里了，想换回来随时拖进日程。` : '',
    ...unmentionedEarlyWarnings.map(w => `另外提醒一句：${cleanNoParens(w.message)}。`),
    summary.unlocatedPlaces.length ? `${[...new Set(summary.unlocatedPlaces.map(item => cleanNoParens(item.name)))].join('、')}在地图上还没定好位，出发前我再帮你对一下具体位置。` : '',
    summary.timingReview.adjustments?.length ? `有 ${summary.timingReview.adjustments.length} 处时间本来撞上了，我帮你往后顺延了一下，中间留了 ${ADJUSTMENT_BUFFER_MINUTES} 分钟机动。` : '',
    summary.timingReview.conflicts.length ? `有 ${summary.timingReview.conflicts.length} 处的时间凑得太紧撞上了，我先把时刻放空了，卡片都给你留着，咱们再一起挪。` : '',
  ].filter(Boolean);
}

function changeSentences(summary, modelReply = '') {
  return changeNoteLines(summary, modelReply).join('');
}

export function creationChangeNotes(summary, weather = [], calculatedBudgets = [], modelReply = '', proposal = null) {
  const hasForecastInReply = /(?<!\d)-?\d{1,2}\s*(?:℃|°C)|预报范围|查不到.*天气|临近出发再看.*(?:天气|预报)/.test(String(modelReply || ''));
  const forecasts = hasForecastInReply ? [] : forecastNotes(weather, summary);
  return [
    ...changeNoteLines(summary, modelReply, proposal),
    budgetNote(summary.budget),
    ...extraBudgetNotes(summary, calculatedBudgets),
    ...forecasts,
  ].filter(Boolean).map(asTipLine).join('\n');
}

const CLOSING_CONFIRM_RE = /确认[^]*?(?:保存|存下来|存好|存上|存起来|收好)|(?:点|按)[^。！？!?\n]{0,14}(?:下方|下面)[^。！？!?\n]{0,14}确认/;

export function insertCreationChangeNotes(reply, notes) {
  const base = String(reply || '').trimEnd();
  const normalizedNotes = String(notes || '')
    .split('\n')
    .map(asTipLine)
    .filter(Boolean)
    .join('\n');
  if (!normalizedNotes) return base;
  if (!base) return normalizedNotes;

  const lines = base.split('\n');
  let closingIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('※') || /^[·•・\-]\s/.test(trimmed) || /^第\s*[0-9一二三四五六七八九十两]+\s*天/.test(trimmed)) {
      break;
    }
    if (CLOSING_CONFIRM_RE.test(trimmed)) {
      closingIdx = i;
    }
  }

  if (closingIdx === -1) {
    const lastNonEmpty = [...lines].reverse().find(l => l.trim());
    return lastNonEmpty?.trim().startsWith('※') ? `${base}\n${normalizedNotes}` : `${base}\n\n${normalizedNotes}`;
  }

  const targetLine = lines[closingIdx].trim();
  const sentences = targetLine.split(/(?<=[。！？!?])\s*/).filter(Boolean);
  const confirmSentIdx = sentences.findIndex(s => CLOSING_CONFIRM_RE.test(s));
  const leadOnSameLine = confirmSentIdx > 0 ? sentences.slice(0, confirmSentIdx).join('') : '';
  const closingFirstLine = confirmSentIdx > 0 ? sentences.slice(confirmSentIdx).join('') : targetLine;

  const beforeLines = lines.slice(0, closingIdx);
  if (leadOnSameLine) beforeLines.push(leadOnSameLine);
  while (beforeLines.length && !beforeLines.at(-1).trim()) beforeLines.pop();

  const afterText = [closingFirstLine, ...lines.slice(closingIdx + 1)].join('\n').trim();
  if (!beforeLines.length) return `${normalizedNotes}\n\n${afterText}`;

  const beforeText = beforeLines.join('\n');
  const prevEndsWithTip = beforeLines.at(-1).trim().startsWith('※');
  const sepBefore = prevEndsWithTip ? '\n' : '\n\n';
  return `${beforeText}${sepBefore}${normalizedNotes}\n\n${afterText}`;
}

export function buildDraftSuggestions(summary, existingSuggestions = [], isCodeReply = false) {
  const existing = Array.isArray(existingSuggestions) ? existingSuggestions.filter(Boolean) : [];
  const omitted = summary?.feasibility?.omittedUserPlaces || [];
  const deferred = summary?.deferredItems || [];

  if (omitted.length > 0) {
    const firstOmitted = omitted[0];
    const addBackChip = `多加一天，把${firstOmitted.name}排上`;
    const alreadyOffers = existing.some(s => (firstOmitted.matchAny || [firstOmitted.name]).some(m => s.includes(m)) || (firstOmitted.trigger && s.includes(firstOmitted.trigger)));
    if (!existing.length || isCodeReply) {
      return [addBackChip, `节奏紧凑一点，把${firstOmitted.name}加进来`];
    }
    if (!alreadyOffers) {
      return [addBackChip, ...existing].slice(0, 3);
    }
    return existing;
  }

  if (!existing.length || isCodeReply) {
    if (deferred.length > 0) {
      return [`把备选区的${cleanNoParens(deferred[0].name)}换进来`, '就这样，先按这版走'];
    }
    return [`多加一天慢慢逛`, '就这样，先按这版走'];
  }
  return existing;
}

export function creationSummaryText(summary) {
  const allocated = Object.entries(summary.nightsByCity).map(([city, nights]) => `${city}${nights}晚`).join('、');
  const budgetText = budgetNote(summary.budget);
  return budgetText + (budgetText ? '\n\n' : '') + `这版草稿一共 ${summary.dayCount} 天、${summary.nightsBetweenDays} 晚` +
    (allocated ? `（落脚城市暂按 ${allocated}` : '') + (summary.unknownNights ? `${allocated ? '，' : '（'}另有 ${summary.unknownNights} 晚住哪待定` : '') + (allocated || summary.unknownNights ? '）' : '') + '，还没订住宿。' +
    changeSentences(summary);
}
