import { canUseVenueExecution } from './fact-subject.mjs';
// Shared by evidence ingestion and the read-only itinerary review. This module
// only validates explicit source text; it does not supply holiday calendars.
export function executionDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? value : null;
}
// Whitespace normalization is identical for source passages and both quote levels.
// It never joins separate passages or changes their punctuation/words.
export const executionQuote = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
const datePart = value => typeof value === 'string' ? executionDate(value.slice(0, 10)) : null;
const words = ['一', '二', '三', '四', '五', '六', '日'];
const dayNumber = word => word === '天' ? 7 : words.indexOf(word) + 1;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const sameDays = (a, b) => a.length === b.length && a.every((day, index) => day === b[index]);
const closureTerms = {
  venue: /闭馆|閉館|休馆|休館|闭园|閉園|暂停(?:对外)?开放|暂停营业|停止(?:对外)?开放|停止营业|场馆关闭|景区关闭|公园关闭/,
  access: /封路|封山|道路封闭|禁止通行|暂停通行/,
};
const reopeningTerms = {
  venue: /恢复(?:对外)?开放|正常开放|恢复营业|正常营业|照常开放|正常开馆/,
  access: /恢复通行|正常通行|解除(?:道路)?封闭|解除封路/,
};
const negatedClosure = /(?:不|未|不会|不再|无需|无须).{0,4}(?:闭馆|閉館|闭园|休馆|关闭|封路|封山|封闭|禁止通行|暂停开放)/;
const negatedReopening = /(?:未|尚未|暂不|不再|不会).{0,4}(?:恢复(?:对外)?开放|正常开放|恢复营业|正常营业|恢复通行|正常通行|照常开放)/;

function enumeratedDates(quote) {
  const result = new Set();
  // The year is explicit at the start of this date list. Following dates may
  // inherit it only across adjacent enumeration separators, never from a title
  // or publication timestamp. Non-listed dates are not filled in.
  const weekday = String.raw`(?:\s*[（(](?:周|星期)[一二三四五六日天][）)])?`;
  const listedDate = String.raw`(?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})日`;
  const sequence = new RegExp(String.raw`\d{4}年\d{1,2}月\d{1,2}日${weekday}(?:\s*[、,，]\s*(?:\d{4}年)?(?:\d{1,2}月)?\d{1,2}日${weekday})+`, 'g');
  for (const list of quote.matchAll(sequence)) {
    let year, month;
    for (const item of list[0].matchAll(new RegExp(listedDate, 'g'))) {
      year = item[1] ? Number(item[1]) : year;
      month = item[2] ? Number(item[2]) : month;
      const date = `${year}-${String(month).padStart(2, '0')}-${item[3].padStart(2, '0')}`;
      if (executionDate(date)) result.add(date);
    }
  }
  return result;
}
function quotedDate(quote, value) {
  const [year, month, day] = value.split('-');
  return new RegExp(`(?:^|[^\\d])${year}(?:[-/]0?${Number(month)}[-/]0?${Number(day)}|年0?${Number(month)}月0?${Number(day)}日?)(?!\\d)`).test(quote) || enumeratedDates(quote).has(value);
}
function quotedRange(quote, from, until) {
  if (from > until || !quotedDate(quote, from)) return false;
  if (from === until) return true;
  const full = value => {
    const [year, month, day] = value.split('-').map(Number);
    return `(?:${year}[-/]0?${month}[-/]0?${day}|${year}年0?${month}月0?${day}日?)`;
  };
  if (new RegExp(`${full(from)}\\s*(?:起?至|到|[-—–~～])\\s*${full(until)}(?!\\d)`).test(quote)) return true;
  // Inherit the year/month only inside an explicit range in the same quote.
  // No year ever comes from today's date, publication time, or the travel date.
  const [fy, fm, fd] = from.split('-').map(Number), [uy, um, ud] = until.split('-').map(Number);
  if (fy !== uy) return false;
  const start = `${fy}年0?${fm}月0?${fd}日?`;
  const end = fm === um ? `(?:0?${um}月)?0?${ud}日` : `0?${um}月0?${ud}日`;
  return new RegExp(`${start}\\s*(?:至|到|[-—–~～])\\s*${end}(?!\\d)`).test(quote);
}
const clockPattern = String.raw`(?:(?:AM|PM)\.?\s*)?\d{1,2}(?:[:：]\d{2}|[时点](?:\d{1,2}分?)?)`;
function clockMinute(token) {
  const match = /^(?:(AM|PM)\.?\s*)?(\d{1,2})(?:[:：](\d{2})|[时点](?:(\d{1,2})分?)?)$/i.exec(token);
  if (!match) return null;
  let hour = Number(match[2]); const minute = Number(match[3] || match[4] || 0);
  if (minute > 59 || hour > 24 || (hour === 24 && minute)) return null;
  const marker = match[1]?.toUpperCase();
  if (marker === 'AM' && hour === 12) hour = 0;
  else if (marker === 'AM' && hour > 12) return null;
  else if (marker === 'PM' && hour >= 1 && hour < 12) hour += 12;
  // Some official pages use PM.16:30. Preserve that explicit 24-hour value.
  else if (marker === 'PM' && (hour === 0 || hour === 24)) return null;
  return hour * 60 + minute;
}
function quotedWindow(quote, window) {
  const range = new RegExp(String.raw`(?<!\d)(${clockPattern})\s*(?:[-—–~～]|至|到)\s*(${clockPattern})(?!\d)`, 'gi');
  return [...quote.matchAll(range)].some(match => clockMinute(match[1]) === window.startMinute && clockMinute(match[2]) === window.endMinute);
}
function quotedLastEntry(quote, minute) {
  // Admission stops at this time. Ticket sales and venue closing are different
  // facts, so neither can supply this cutoff.
  const stop = new RegExp(String.raw`(?<!\d)(${clockPattern})\s*(?:后|起)?\s*(?:停止|不再)(?:入馆|入園|入园|入場|入场|入館)`, 'gi');
  return [...quote.matchAll(stop)].some(match => clockMinute(match[1]) === minute);
}
function quotedWeekdays(quote) {
  const days = new Set();
  let remaining = quote.replace(/(?:每周|周|星期|礼拜)([一二三四五六日天])\s*(?:至|到|[-—–~～])\s*(?:每周|周|星期|礼拜)?([一二三四五六日天])/g, (_match, first, last) => {
    let day = dayNumber(first), end = dayNumber(last);
    for (let count = 0; count < 7; count++, day = day % 7 + 1) { days.add(day); if (day === end) break; }
    return '';
  });
  remaining = remaining.replace(/(?:每周|周|星期|礼拜)([一二三四五六日天](?:[、,，及和][一二三四五六日天])+)/g, (_match, list) => {
    [...list].filter(word => /[一二三四五六日天]/.test(word)).forEach(word => days.add(dayNumber(word))); return '';
  });
  for (const match of remaining.matchAll(/(?:每周|周|星期|礼拜)([一二三四五六日天])/g)) days.add(dayNumber(match[1]));
  if (/每日|每天/.test(quote)) for (let day = 1; day <= 7; day++) days.add(day);
  return [...days].sort((a, b) => a - b);
}
function sourceContext(quote, sources) {
  return sources.flatMap(source => {
    const index = source.excerpt.indexOf(quote); if (index < 0) return [];
    const left = source.excerpt.slice(0, index).search(/[^。；;]*$/);
    const after = source.excerpt.slice(index + quote.length), end = after.search(/[。；;]/);
    return [source.excerpt.slice(left < 0 ? index : left, index + quote.length + (end < 0 ? after.length : end))];
  }).join('；');
}
function conditions(quote, sources, weekdays, fields) {
  const context = sourceContext(quote, sources) || quote, result = [];
  if (/节假日|節假日|法定假日|假期|节日除外/.test(context)) result.push('holiday');
  if (/视天气|視天氣|恶劣天气|恶劣气候|遇.{0,10}(?:降雨|降雪|台风|大风|暴雨)|根据天气/.test(context)) result.push('weather');
  if (/夏季|冬季|春季|秋季|旺季|淡季|每年|(?:^|[^年\d])\d{1,2}月\d{1,2}日?\s*(?:至|到|[-—–~～])/.test(context)) result.push('seasonal');
  if (/另行通知|另行公告|特殊情况|特殊情況|临时调整|臨時調整/.test(context)) result.push('notice');
  if ((fields.openingWindows || fields.lastEntryMinute !== undefined) && weekdays?.length) {
    for (const match of context.matchAll(/(?:每周|周|星期)([一二三四五六日天]).{0,8}(?:闭馆|閉館|休馆|闭园)/g)) {
      if (weekdays.includes(dayNumber(match[1]))) result.push('weekly_exception');
    }
  }
  return [...new Set(result)];
}
function fieldsFor(value, kind, scope, quote) {
  const result = {};
  if (value.openingWindows !== undefined) {
    if (kind !== 'opening_hours' || scope !== 'venue' || !Array.isArray(value.openingWindows) || !value.openingWindows.length || value.openingWindows.length > 8) return null;
    if (value.openingWindows.some(window => !Number.isInteger(window?.startMinute) || !Number.isInteger(window?.endMinute) || window.startMinute < 0 || window.endMinute > 1440 || window.endMinute <= window.startMinute || !quotedWindow(quote, window))) return null;
    result.openingWindows = value.openingWindows.map(({ startMinute, endMinute }) => ({ startMinute, endMinute }));
  }
  if (value.lastEntryMinute !== undefined) {
    if (kind !== 'opening_hours' || scope !== 'venue' || !Number.isInteger(value.lastEntryMinute) || value.lastEntryMinute < 0 || value.lastEntryMinute > 1440 || !quotedLastEntry(quote, value.lastEntryMinute)) return null;
    result.lastEntryMinute = value.lastEntryMinute;
  }
  if (value.closed !== undefined) {
    if (kind !== 'closure' || typeof value.closed !== 'boolean') return null;
    const opens = reopeningTerms[scope].test(quote), closes = closureTerms[scope].test(quote.replace(reopeningTerms[scope], ''));
    // Keep distinct closure and reopening clauses separate, otherwise dates
    // from one sentence could be attached to the opposite status in another.
    if (value.closed ? !closes || opens || negatedClosure.test(quote) : !opens || closes || negatedReopening.test(quote)) return null;
    if (scope === 'venue' && /道路|通道|封路|封山|交通管制/.test(quote) && !/闭馆|閉館|休馆|闭园|景区关闭|场馆关闭|公园关闭/.test(quote)) return null;
    result.closed = value.closed;
  }
  if (value.reservationRequired !== undefined) {
    if (kind !== 'opening_hours' || scope !== 'venue' || typeof value.reservationRequired !== 'boolean') return null;
    const no = /(?:无需|无须|不用|不必|不需要|免).{0,4}预约/, yes = /(?:须|需|必须|应|实行|提前).{0,12}预约|预约后|预约方可/;
    if (value.reservationRequired ? !yes.test(quote) || no.test(quote) : !no.test(quote)) return null;
    result.reservationRequired = value.reservationRequired;
  }
  return result;
}

export function normalizeExecution(value, { kind, quote, matched, validFrom, validUntil, backed }) {
  quote = executionQuote(quote);
  matched = matched.map(source => ({...source, excerpt:executionQuote(source.excerpt)}));
  if (!backed || !record(value) || !['venue', 'access'].includes(value.scope)) return null;
  const official = matched.filter(source => ['official', 'operator'].includes(source.sourceType) && source.isCurrent !== false && source.knowledgeCategory !== 'static_profile' && !/^ks[p]?-/.test(source.knowledgeSourceId || source.id || '') && source.excerpt?.includes(quote) && datePart(source.queriedAt));
  if (!official.length) return null;
  const from = datePart(validFrom), until = datePart(validUntil);
  if (from && until && from > until) return null;
  const datedSource = from && until && official.some(source => datePart(source.validFrom) && datePart(source.validUntil) && from >= datePart(source.validFrom) && until <= datePart(source.validUntil));
  if (from && until ? !datedSource && !quotedRange(quote, from, until)
    : (from && !quotedDate(quote, from) && !official.some(source => datePart(source.validFrom) === from)) || (until && !quotedDate(quote, until) && !official.some(source => datePart(source.validUntil) === until))) return null;
  const flat = fieldsFor(value, kind, value.scope, quote); if (!flat) return null;
  const weekly = [], exceptions = [];
  const validQuote = leaf => typeof leaf === 'string' && leaf.length >= 4 && leaf.length <= 500 && quote.includes(leaf);
  if (value.weekly !== undefined) {
    if (!Array.isArray(value.weekly) || !value.weekly.length || value.weekly.length > 7) return null;
    for (const rule of value.weekly) {
      if (!record(rule)) return null;
      const ruleQuote = executionQuote(rule.quote);
      if (!validQuote(ruleQuote) || !Array.isArray(rule.weekdays) || !rule.weekdays.length || rule.weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7)) return null;
      const weekdays = [...new Set(rule.weekdays)].sort((a, b) => a - b);
      if (!sameDays(weekdays, quotedWeekdays(kind === 'opening_hours' ? ruleQuote.replace(/[（(](?:每周|周|星期)[一二三四五六日天](?:全天|例行)?(?:闭馆|閉館|休馆|闭园)[^）)]*[）)]/g, '') : ruleQuote))) return null;
      const fields = fieldsFor(rule, kind, value.scope, ruleQuote); if (!fields || !Object.keys(fields).length) return null;
      weekly.push({ weekdays, quote: ruleQuote, ...fields, unresolvedConditions: conditions(ruleQuote, official, weekdays, fields).filter(reason => reason !== 'seasonal' || !(from && until)) });
    }
  }
  if (value.exceptions !== undefined) {
    if (!Array.isArray(value.exceptions) || !value.exceptions.length || value.exceptions.length > 16) return null;
    for (const rule of value.exceptions) {
      if (!record(rule)) return null;
      const ruleQuote = executionQuote(rule.quote);
      if (!validQuote(ruleQuote) || !executionDate(rule.from) || !executionDate(rule.until) || !quotedRange(ruleQuote, rule.from, rule.until)) return null;
      const fields = fieldsFor(rule, kind, value.scope, ruleQuote); if (!fields || !Object.keys(fields).length) return null;
      // Explicit dates settle holiday-calendar ambiguity, not weather or a
      // condition that still says a later notice is needed.
      exceptions.push({ from: rule.from, until: rule.until, quote: ruleQuote, ...fields,
        unresolvedConditions: conditions(ruleQuote, official, null, fields).filter(reason => !['holiday', 'seasonal'].includes(reason)) });
    }
  }
  if (!weekly.length && !exceptions.length && !(from && until)) return null;
  if (Object.keys(flat).length && !(from && until)) return null;
  if (!Object.keys(flat).length && !weekly.length && !exceptions.length) return null;
  // A legacy flat window must not flatten a weekday/holiday qualifier.
  const flatConditions = Object.keys(flat).length ? conditions(quote, official, null, flat).filter(reason => reason !== 'seasonal' || !(from && until)) : [];
  if (Object.keys(flat).length && /每周|周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天]/.test(quote) && !(from === until && quotedDate(quote, from))) flatConditions.push('weekly_exception');
  return { scope: value.scope, basis: from && until || !weekly.length ? 'dated' : 'published_rule', ...flat,
    ...(weekly.length ? { weekly } : {}), ...(exceptions.length ? { exceptions } : {}), unresolvedConditions: [...new Set(flatConditions)] };
}

export const conditionMessages = {
  holiday: '原文含节假日例外，但未提供该日的明确安排，不使用推测的节假日表。',
  weather: '原文含天气条件，仍需核对当天情况。',
  seasonal: '原文含季节或年度范围，尚不能映射为这次到访的完整日期范围。',
  notice: '原文仍要求另行公告或特殊情况确认。',
  weekly_exception: '原文还包含每周例外，当前结构不足以覆盖它。',
};

/** Returns only source-validated clauses relevant to the requested date. */
export function executionForDate(fact, sources, date) {
  if (!canUseVenueExecution(fact.subject)) return {
    clauses: [], pending: [fact.subject?.type === 'part' ? `本条仅适用于${fact.subject.name}，不能据此核实整个景点。` : '本条包含多个适用对象，需分别核对。'], blocked: [], normalized: null,
  };
  const matched = sources.filter(source => fact.sourceIds?.includes(source.id) && typeof fact.quote === 'string' && fact.quote.length >= 6 && executionQuote(source.excerpt).includes(executionQuote(fact.quote)) && (!date || !datePart(source.validFrom) || date >= datePart(source.validFrom)) && (!date || !datePart(source.validUntil) || date <= datePart(source.validUntil)));
  const normalized = normalizeExecution(fact.execution, { kind: fact.kind, quote: fact.quote, matched, validFrom: fact.validFrom, validUntil: fact.validUntil, backed: ['sourced', 'published_rule'].includes(fact.status) });
  if (!normalized || !executionDate(date)) return { clauses: [], pending: [], blocked: [], normalized };
  const from = datePart(fact.validFrom), until = datePart(fact.validUntil);
  if ((from && date < from) || (until && date > until)) return { clauses: [], pending: [], blocked: [], normalized };
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7 + 1;
  const pending = [], clauses = [], blocked = [];
  const add = (rule, priority, basis) => {
    if (rule.unresolvedConditions?.length) { pending.push(...rule.unresolvedConditions.map(reason => conditionMessages[reason])); blocked.push({scope:normalized.scope,fields:['openingWindows','lastEntryMinute','closed','reservationRequired'].filter(key=>rule[key]!==undefined),conditions:rule.unresolvedConditions}); return; }
    const { openingWindows, lastEntryMinute, closed, reservationRequired } = rule;
    if (openingWindows || lastEntryMinute !== undefined || closed !== undefined || reservationRequired !== undefined) clauses.push({ scope: normalized.scope, priority, basis, quote: rule.quote || fact.quote,
      ...(openingWindows ? { openingWindows } : {}), ...(lastEntryMinute !== undefined ? { lastEntryMinute } : {}), ...(closed !== undefined ? { closed } : {}), ...(reservationRequired !== undefined ? { reservationRequired } : {}) });
  };
  const exceptions = (normalized.exceptions || []).filter(rule => date >= rule.from && date <= rule.until);
  exceptions.forEach(rule => add(rule, 2, 'dated'));
  // An exception overrides only fields it actually supplies. Retain other
  // applicable clauses so the consumer can choose per-field specificity.
  for (const rule of normalized.weekly || []) if (rule.weekdays.includes(weekday)) {
    const fields = ['openingWindows', 'lastEntryMinute', 'closed', 'reservationRequired'].filter(key => rule[key] !== undefined);
    if (fields.every(key => exceptions.some(exception => exception[key] !== undefined && !exception.unresolvedConditions.length))) continue;
    add(rule, 0, normalized.basis);
  }
  add(normalized, 1, normalized.basis);
  return { clauses, pending: [...new Set(pending)], blocked, normalized };
}
