import { executionDate, executionForDate, executionQuote, conditionMessages, type ExecutionDetails, type ExecutionClause } from '@/lib/mango/execution.mjs';
import { canUseVenueExecution, type FactSubject } from '@/lib/mango/fact-subject.mjs';
import { addDays } from '@/lib/mango/calendar-date.mjs';
import { buildTripTiming, connectionSignature, isMapLocation, type CanvasConstraint, type EditorSnapshot } from './CanvasKit';

type ReviewState = 'missing' | 'reference' | 'planned' | 'warning' | 'conflict';
type ExecutionFact = {
  subject?: FactSubject;
  kind?: string; text?: string; quote?: string; status?: string; sourceIds?: readonly string[];
  validFrom?: string | null; validUntil?: string | null; applicableOn?: string | null;
  execution?: ExecutionDetails;
};
type ReviewSource = {
  id: string; title: string; url: string; sourceType: string; excerpt: string;
  publishedAt: string | null; queriedAt: string | null; validFrom: string | null; validUntil: string | null;
  isCurrent: boolean;
};
type ReviewCheck = { basis?: 'dated'|'published_rule'; key: string; label: string; state: ReviewState; message: string; facts?: string[]; sources?: ReviewSource[] };
type ItemReview = { id: string; name: string; day: number; date: string | null; checks: ReviewCheck[] };
type FeasibilityReview = {
  title: string; dayCount: number; startDate: string | null; items: ItemReview[];
  constraints: Record<string, CanvasConstraint>; minimumBufferMinutes: number;
  /** Condition counts remain available for expanded detail, not completion totals. */
  missingCount: number; warningCount: number; conflictCount: number;
  pendingItemCount: number; conflictItemCount: number;
};
type FeasibilityOptions = {
  /** Planning margin only, never a promise made by a transport provider. */
  minimumBufferMinutes?: number;
  /** Optional structured records from the same verified source contract. */
  structuredFacts?: Record<string, readonly ExecutionFact[]>;
};
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const minute = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1440 ? value : null;
function datePart(value: unknown) { return typeof value === 'string' ? executionDate(value.slice(0, 10)) : null; }
function sourcesFor(value: unknown): ReviewSource[] {
  const evidence = object(value);
  return (Array.isArray(evidence.sources) ? evidence.sources : []).flatMap(entry => {
    const source = object(entry); let url: URL;
    try { url = new URL(text(source.url)); } catch { return []; }
    if (!text(source.id) || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return [];
    return [{ id: text(source.id), title: text(source.title) || url.hostname, url: url.href,
      sourceType: text(source.sourceType), excerpt: executionQuote(source.excerpt), publishedAt: text(source.publishedAt) || null,
      queriedAt: text(source.queriedAt) || null, validFrom: datePart(source.validFrom), validUntil: datePart(source.validUntil), isCurrent: source.isCurrent !== false }];
  });
}
function factsFor(value: unknown): ExecutionFact[] {
  const evidence = object(value);
  return (Array.isArray(evidence.facts) ? evidence.facts : []).filter(value => value && typeof value === 'object') as ExecutionFact[];
}
function references(fact: ExecutionFact, sources: ReviewSource[]) { return sources.filter(source => fact.sourceIds?.includes(source.id)); }
function applicability(fact: ExecutionFact, sources: ReviewSource[], date: string | null): 'conflict' | 'expired' | 'unknown' | 'applicable' | 'published_rule' {
  if (fact.status === 'conflict') return 'conflict';
  const refs = references(fact, sources);
  if (fact.status === 'expired' || (refs.length > 0 && refs.every(source => !source.isCurrent))) return 'expired';
  if (!date || !['sourced', 'published_rule'].includes(fact.status || '') || !refs.length) return 'unknown';
  const from = datePart(fact.validFrom), until = datePart(fact.validUntil);
  if ((from && date < from) || (until && date > until)) return 'expired';
  if (refs.every(source => !source.isCurrent || (source.validFrom && date < source.validFrom) || (source.validUntil && date > source.validUntil))) return 'expired';
  if (!canUseVenueExecution(fact.subject)) return 'unknown';
  const evaluated=executionForDate(fact,refs,date);
  if(evaluated.clauses.some(clause=>clause.priority===2&&clause.basis==='dated'))return 'applicable';
  if(evaluated.normalized?.basis==='published_rule')return 'published_rule';
  // applicableOn is only a lookup target, never an effective-date window.
  return from&&until?'applicable':'unknown';
}
function evidenceCheck(key: string, label: string, facts: ExecutionFact[], sources: ReviewSource[], date: string | null, missing: string): ReviewCheck {
  const states = facts.map(fact => applicability(fact, sources, date));
  const refs = new Map(facts.flatMap(fact => references(fact, sources)).map(source => [source.id, source]));
  const recurring=states.includes('published_rule');
  const state: ReviewState = states.includes('conflict') ? 'conflict' : states.includes('expired') || recurring ? 'warning' : states.includes('applicable') ? 'reference' : 'missing';
  const message = !facts.length ? missing : state === 'conflict' ? '资料有冲突，需要重新核对，不能自行选一条当成确定条件。'
    : states.includes('expired') ? '包含已过适用期、历史版本或不覆盖到访日期的资料，请重新核实。'
    : recurring ? '这是查询时公开的每周规则，原文未给完整有效起止日。可按到访日星期检查计划，但出发前仍需复核临时安排。'
    : state === 'reference' ? '有适用日期内的来源片段；引用不等于当天仍营业、还有名额或已完成预约。'
    : !date ? '缺少明确到访日期，暂不能判断资料是否适用。'
    : facts.length && facts.every(fact => !canUseVenueExecution(fact.subject)) ? '现有资料只说明局部区域或多个未拆分对象，整个景点的条件仍需单独核对。'
    : '当前资料缺少可追溯来源或明确适用区间，仍待核实。';
  return { key, label, state, message, ...(recurring?{basis:'published_rule' as const}:{}), facts: facts.map(fact => text(fact.text)).filter(Boolean), sources: [...refs.values()] };
}
type EvaluatedFact = ExecutionFact & {execution: ExecutionClause};
function strongest(facts: EvaluatedFact[]) {
  const priority=Math.max(-1,...facts.map(fact=>fact.execution.priority));
  return facts.filter(fact=>fact.execution.priority===priority);
}
function windowsFor(fact: ExecutionFact) {
  const windows = fact.execution?.openingWindows;
  if (!Array.isArray(windows) || !windows.length || windows.some(window => !Number.isInteger(window.startMinute) || !Number.isInteger(window.endMinute) || minute(window.startMinute) === null || minute(window.endMinute) === null || window.endMinute <= window.startMinute)) return null;
  return [...windows].sort((a, b) => a.startMinute - b.startMinute);
}
function sourceIdFor(fact: ExecutionFact, sources: ReviewSource[], date: string) { return references(fact, sources).find(source => source.isCurrent && ['official', 'operator'].includes(source.sourceType) && source.excerpt.includes(executionQuote(fact.quote)) && (!source.validFrom || date >= source.validFrom) && (!source.validUntil || date <= source.validUntil))?.id; }
const clock = (value: number) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(Math.round(value % 60)).padStart(2, '0')}`;
const located = (item: EditorSnapshot['trip']['items'][number]) => isMapLocation(item.location);
function needsVenueReview(item: EditorSnapshot['trip']['items'][number]) {
  // A missing POI never exempts a real attraction, meal, cafe, or accommodation.
  if (item.type === 'place' || item.type === 'food' || item.activityKind === 'stay' || item.activityKind === 'coffee' || item.accommodation === true) return true;
  if (item.type === 'wake' || item.type === 'arrive' || item.type === 'leave' || item.routeRole === 'context') return false;
  return item.type === 'rest' && !!item.location;
}
function countReviewItems(items: readonly ItemReview[]) {
  return {
    pendingItemCount: items.filter(item => item.checks.some(check => ['missing', 'warning', 'conflict'].includes(check.state))).length,
    conflictItemCount: items.filter(item => item.checks.some(check => check.state === 'conflict')).length,
  };
}

type ReviewStop = EditorSnapshot['trip']['items'][number];
function venueRules(item: ReviewStop, startDate: string | null, options: FeasibilityOptions) {
  const expectedDate = startDate ? addDays(startDate, item.day) : null, explicitDate = executionDate(item.date);
  const dateConflict = !!(expectedDate && explicitDate && expectedDate !== explicitDate);
  const date = dateConflict ? null : explicitDate || expectedDate;
  const sources = sourcesFor(item.evidence), facts = [...factsFor(item.evidence), ...(options.structuredFacts?.[item.id] || [])];
  const venueActivity = needsVenueReview(item);
  const evaluations=facts.map(fact=>({fact,result:executionForDate(fact,sources,date)}));
  const structured:EvaluatedFact[]=evaluations.flatMap(({fact,result})=>result.clauses.map(execution=>({...fact,execution})));
  const windows = strongest(structured.filter(fact => venueActivity && fact.kind === 'opening_hours' && fact.execution.scope === 'venue' && windowsFor(fact)));
  const closures = strongest(structured.filter(fact => venueActivity && fact.kind === 'closure' && fact.execution.scope === 'venue' && typeof fact.execution.closed === 'boolean'));
  const windowVersions = new Set(windows.map(fact => JSON.stringify(windowsFor(fact))));
  const closureVersions = new Set(closures.map(fact => fact.execution.closed));
  const contradictory = venueActivity && (facts.some(fact => ['opening_hours', 'closure'].includes(fact.kind || '') && fact.execution?.scope !== 'access' && fact.status === 'conflict') || windowVersions.size > 1 || closureVersions.size > 1);
  const basis = closures.find(fact => fact.execution.closed) || windows[0] || closures[0];
  const constraint: CanvasConstraint | null = date && basis && !contradictory
    ? { date, sourceId: sourceIdFor(basis, sources, date), ...(windows[0] ? { openingWindows: windowsFor(windows[0])! } : {}), ...(closures[0] ? { closed: closures[0].execution.closed } : {}) } : null;
  return { expectedDate, explicitDate, dateConflict, date, sources, facts, venueActivity, evaluations, structured, windows, closures, contradictory, basis, constraint };
}

// Canvas redraws only need the applicable opening windows, not a second full
// layout, route geometry, review messages, or source lists for every stop.
export function canvasConstraints(trip: EditorSnapshot['trip']) {
  const startDate = executionDate(trip.startDate) || executionDate(trip.departureDate) || executionDate(trip.date);
  const constraints: Record<string, CanvasConstraint> = {};
  for (const item of trip.items) {
    if (!needsVenueReview(item) || !item.evidence || (!startDate && !item.date)) continue;
    const { constraint } = venueRules(item, startDate, {});
    if (constraint) constraints[item.id] = constraint;
  }
  return constraints;
}

/** Pure review: never fetches, books, edits, saves, or upgrades a cloud service. */
export function buildFeasibilityReview(snapshot: EditorSnapshot, options: FeasibilityOptions = {}): FeasibilityReview {
  const trip = snapshot.trip, startDate = executionDate(trip.startDate) || executionDate(trip.departureDate) || executionDate(trip.date);
  const minimumBufferMinutes = minute(options.minimumBufferMinutes) ?? 15;
  const constraints: Record<string, CanvasConstraint> = {};
  const lastEntryFacts: Record<string, EvaluatedFact[]> = {};
  const items: ItemReview[] = trip.items.map(item => {
    const { expectedDate, explicitDate, dateConflict, date, sources, facts, venueActivity, evaluations,
      structured, windows, closures, contradictory, basis, constraint } = venueRules(item, startDate, options);
    const opening = facts.filter(fact => fact.kind === 'opening_hours');
    const closure = facts.filter(fact => fact.kind === 'closure');
    const reservations = opening.filter(fact => fact.execution?.reservationRequired !== undefined || /预约|預約|预订|預訂/.test(text(fact.text) + text(fact.quote)));
    const checks: ReviewCheck[] = [
      { key: 'date', label: '到访日期', state: dateConflict ? 'conflict' : date ? 'planned' : 'missing', message: dateConflict ? `活动日期 ${explicitDate} 与行程推算日期 ${expectedDate} 不一致，请先确认。` : date ? `${date} · 第 ${item.day + 1} 天` : '尚未明确这一天的日历日期，不能用今天替代。' },
    ];
    if (venueActivity || located(item)) checks.push({ key: 'location', label: '地图地点', state: located(item) ? 'reference' : 'missing', message: located(item) ? `已绑定高德地点：${String(item.location?.name || item.name)}；坐标不证明开放与通行。` : '尚未确认具体地点与坐标，交通核对可能不完整。' });
    if (venueActivity) checks.push(
      evidenceCheck('opening', item.activityKind === 'stay' ? '接待与入住时段' : '开放时段', opening, sources, date, item.activityKind === 'stay' ? '尚无明确接待或入住时段，需核对计划到达时是否可以办理入住。' : '尚无开放时段资料，不能确定计划到达时是否开放。'),
      evidenceCheck('closure', '闭馆与通行', closure, sources, date, '尚无到访日期内的闭馆、道路与季节封闭核对；没有查到不等于没有关闭。'),
      evidenceCheck('reservation', item.activityKind === 'stay' ? '预订与入住要求' : '预约要求', reservations, sources, date, item.activityKind === 'stay' ? '尚未核实预订、入住要求和当天房源；行程中的住宿安排不代表已经订房。' : '尚未核实是否需要预约、提前量和到访当天名额；本应用没有代为预约。'),
    );
    else {
      // Context activities do not invent venue requirements. Preserve actual
      // access evidence when available without interpreting it as venue closure.
      const accessEvidence = closure.filter(fact => fact.execution?.scope === 'access' || (['sourced', 'published_rule', 'expired', 'conflict'].includes(fact.status || '') && (text(fact.quote) || text(fact.text))));
      if (accessEvidence.length) checks.push(evidenceCheck('access-evidence', '通行资料', accessEvidence, sources, date, '通行条件仍待核实。'));
    }
    const exact=structured.filter(fact=>fact.execution.priority===2);
    const pendingRules=evaluations.map(({fact,result})=>({fact,pending:result.blocked.filter(block=>!(block.conditions.every(reason=>['holiday','seasonal','weekly_exception'].includes(reason))&&block.fields.length&&block.fields.every(field=>exact.some(candidate=>candidate.execution.scope===block.scope&&candidate.execution[field]!==undefined)))).flatMap(block=>block.conditions.map(reason=>conditionMessages[reason]))})).filter(row=>row.pending.length);
    if(pendingRules.length)checks.push({key:'calendar-exceptions',label:'例外与适用条件',state:'warning',message:[...new Set(pendingRules.flatMap(row=>row.pending))].join(' '),sources:[...new Map(pendingRules.flatMap(({fact})=>references(fact,sources)).map(source=>[source.id,source])).values()]});
    if (contradictory) checks.push({ key: 'constraint', label: '自动时段核对', state: 'conflict', message: '同一优先级的开放或关闭条件互相冲突，本项没有套用自动时段约束。' });
    else if (constraint) {
      const recurring=[...windows,...closures].some(fact=>fact.execution.basis==='published_rule');
      constraints[item.id] = constraint;
      checks.push({ key: 'constraint', label: '自动时段核对', state: constraints[item.id].closed || recurring ? 'warning' : 'reference', basis:recurring?'published_rule':'dated', message: `${basis.execution.priority===2?'已优先采用明确日期的例外条款。':''}${constraints[item.id].closed ? '来源规则在到访日标记该场所关闭，需调整安排并再次确认。' : windows[0] ? `按${recurring?'每周公开规则':'结构化窗口'}核对：${windowsFor(windows[0])!.map(window => `${clock(window.startMinute)}–${clock(window.endMinute)}`).join('、')}。只用于发现计划冲突。` : '资料提供场所关闭状态；仍缺结构化开放窗口，不能据此判定计划可执行。'}${recurring?' 查询时公开规则缺少完整有效起止日，出发前仍需复核。':''}`, sources: [...new Map([...windows,...closures].flatMap(fact=>references(fact,sources)).map(source=>[source.id,source])).values()] });
    } else if (venueActivity) checks.push({ key: 'constraint', label: '自动时段核对', state: 'missing', message: '该到访日尚无可用的开放窗口或场所关闭条款；未命中每周规则也不等于当天开放。不会从文字猜出营业时间。' });
    const accessClosures=strongest(structured.filter(fact=>fact.kind==='closure'&&fact.execution.scope==='access'&&typeof fact.execution.closed==='boolean'));
    if(accessClosures.length){
      const conflicted=new Set(accessClosures.map(fact=>fact.execution.closed)).size>1,closed=accessClosures.some(fact=>fact.execution.closed),recurring=accessClosures.some(fact=>fact.execution.basis==='published_rule');
      checks.push({key:'access',label:'道路与季节封闭',state:conflicted?'conflict':closed||recurring?'warning':'reference',basis:recurring?'published_rule':'dated',message:conflicted?'该日道路关闭与恢复通行的资料互相冲突，请重新核实。':closed?'来源在该日标记道路或进入通道关闭；这与场所闭馆不同，需核对替代交通。':'来源在该日明确恢复通行；这不代表场所开放，也不保证出行当天道路状况。',facts:accessClosures.map(fact=>text(fact.text)),sources:[...new Map(accessClosures.flatMap(fact=>references(fact,sources)).map(source=>[source.id,source])).values()]});
    }
    const admission = strongest(structured.filter(fact => venueActivity && fact.kind === 'opening_hours' && fact.execution.scope === 'venue' && fact.execution.lastEntryMinute !== undefined));
    if (new Set(admission.map(fact => fact.execution.lastEntryMinute)).size > 1) checks.push({ key: 'admission', label: '停止入场', state: 'conflict', message: '同一优先级的停止入场时刻互相冲突，需要重新核实。', sources: [...new Map(admission.flatMap(fact => references(fact, sources)).map(source => [source.id, source])).values()] });
    else if (admission.length) lastEntryFacts[item.id] = admission;
    const reservationFacts = strongest(structured.filter(fact => venueActivity && fact.execution.scope === 'venue' && typeof fact.execution.reservationRequired === 'boolean'));
    if (new Set(reservationFacts.map(fact => fact.execution.reservationRequired)).size > 1) checks.push({ key: 'booking', label: '预约条件核对', state: 'conflict', message: '是否需要预约的结构化资料有冲突，需重新核实。' });
    else if (reservationFacts.length) checks.push({ key: 'booking', label: '预约条件核对', state: 'reference', message: reservationFacts[0].execution.reservationRequired ? '来源记载需要预约；尚未确认名额，也未完成任何预约。' : '来源记载无需预约；出发前仍需确认到访日政策。', sources: references(reservationFacts[0], sources) });
    return { id: item.id, name: item.name, day: item.day, date, checks };
  });
  const stops = new Map(trip.items.map(item => [item.id, item]));
  const usableConnections = snapshot.connections.map(connection => {
    const from = stops.get(connection.fromId), to = stops.get(connection.toId);
    const valid = from && to && located(from) && located(to) && connection.status === 'ready' && connection.mode !== 'unknown'
      && typeof connection.durationMinutes === 'number' && Number.isFinite(connection.durationMinutes) && connection.durationMinutes >= 0 && !!connection.source && !!connection.queriedAt && Number.isFinite(Date.parse(connection.queriedAt))
      && connection.signature === connectionSignature(trip, from, to, connection.mode);
    return valid ? connection : { ...connection, status: connection.status === 'ready' ? 'stale' as const : connection.status, durationMinutes: null };
  });
  const model = buildTripTiming({ trip, connections: usableConnections }, { constraints });
  const incomingById = new Map<string, typeof usableConnections[number]>();
  for (const leg of usableConnections) {
    if (!incomingById.has(leg.toId) || leg.category === 'road') incomingById.set(leg.toId, leg);
  }
  const conflicts = new Map<string, string[]>();
  for (const warning of model.warnings) {
    if (!warning.itemId || !['locked_time_conflict', 'day_overflow', 'venue_closed', 'opening_hours_conflict'].includes(warning.code)) continue;
    const messages = conflicts.get(warning.itemId) || [];
    messages.push(warning.message);
    conflicts.set(warning.itemId, messages);
  }
  for (const entry of items) {
    const item = stops.get(entry.id)!, timing = model.byId.get(entry.id)!;
    const incoming = incomingById.get(entry.id), previous = incoming && model.byId.get(incoming.fromId);
    entry.checks.push({ key: 'timing', label: '活动时间与停留', state: timing.startMinute === null || timing.durationMinutes === null ? 'missing' : 'planned', message: `${timing.label}${timing.durationMinutes === null ? '；未填写明确停留分钟数' : `；停留 ${timing.durationMinutes} 分钟`}。计划时刻不等于预约时段。` });
    const admission = lastEntryFacts[entry.id];
    if (admission?.length) {
      const cutoff = admission[0].execution.lastEntryMinute!, recurring = admission.some(fact => fact.execution.basis === 'published_rule');
      const late = timing.startMinute !== null && timing.startMinute >= cutoff;
      const sourceList = sourcesFor(item.evidence);
      entry.checks.push({ key: 'admission', label: '停止入场', state: late ? 'conflict' : timing.startMinute === null ? 'missing' : recurring ? 'warning' : 'reference', basis: recurring ? 'published_rule' : 'dated', message: `原文记载 ${clock(cutoff)} 停止入场；这是入场截止，不是闭馆时刻。${timing.startMinute === null ? '尚无明确到达时刻，无法核对。' : late ? `计划 ${clock(timing.startMinute)} 到达，已到或超过停止入场时刻，需提前安排。` : `计划 ${clock(timing.startMinute)} 到达，在此截止前；仍需预留排队与安检时间。`}${recurring ? ' 查询时公开规则缺少完整有效起止日，出发前复核。' : ''}`, sources: [...new Map(admission.flatMap(fact => references(fact, sourceList)).map(source => [source.id, source])).values()] });
    }
    const warnings = conflicts.get(entry.id);
    if (warnings) entry.checks.push({ key: 'schedule', label: '已发现的安排冲突', state: 'conflict', message: warnings.join(' ') });
    if (!incoming) entry.checks.push({ key: 'transport', label: '到达与衔接', state: 'missing', message: '这是行程首项；出发地到此处的交通未包含在相邻路段核对中。' });
    else if (incoming.kind === 'overnight') entry.checks.push({ key: 'transport', label: '跨日衔接', state: 'missing', message: '跨日移动不按同日驾车处理；需单独核实车次、航班或住宿衔接。' });
    else if (incoming.category === 'context' || incoming.category === 'same_place') entry.checks.push({ key: 'transport', label: '说明衔接', state: 'reference', message: incoming.category === 'same_place' ? '同一地点内安排，不作为独立道路查询。' : '无具体地点的行程说明，不作为独立道路；实际地点之间另列交通连接。' });
    else if (incoming.category === 'scheduled' && incoming.status !== 'ready') entry.checks.push({ key: 'transport', label: '班次交通', state: 'missing', message: '车站或码头仅为端点；具体班次、发到时刻及票务尚需确认，未预订。' });
    else if (incoming.mode === 'unknown') entry.checks.push({ key: 'transport', label: '前一段交通', state: 'missing', message: '尚未选择交通方式，耗时与衔接待核对。' });
    else if (incoming.status !== 'ready' || incoming.durationMinutes === null) entry.checks.push({ key: 'transport', label: '前一段交通', state: 'missing', message: incoming.status === 'stale' ? '路线或日期已改变，旧交通结果不能继续计算，请重新核对。' : '缺少有效的已查询交通耗时；地图直线距离不能替代道路时间。' });
    else entry.checks.push({ key: 'transport', label: '前一段交通', state: 'reference', message: `本次估算约 ${Math.round(incoming.durationMinutes)} 分钟，来源 ${incoming.source}，查询于 ${new Date(incoming.queriedAt!).toLocaleString('zh-CN')}。不保证出行当天路况。` });
    if (incoming?.kind === 'travel' && incoming.status === 'ready' && incoming.durationMinutes !== null && previous?.endMinute !== null && previous?.endMinute !== undefined && timing.startMinute !== null) {
      const buffer = timing.startMinute - previous.endMinute - incoming.durationMinutes;
      entry.checks.push({ key: 'buffer', label: '衔接余量', state: buffer < 0 ? 'conflict' : buffer < minimumBufferMinutes ? 'warning' : 'planned', message: `按当前停留与交通估算，${buffer < 0 ? `还差 ${Math.ceil(-buffer)} 分钟` : `剩余 ${Math.floor(buffer)} 分钟`}。预留 ${minimumBufferMinutes} 分钟仅为规划建议，不包括未知排队或安检时间。` });
    } else entry.checks.push({ key: 'buffer', label: '衔接余量', state: 'missing', message: '前后明确时间、停留或实际交通耗时不足，暂时不能计算缓冲。' });
    // Preserve the item's prose in the prompt, but never parse it as a clock.
    if (item.time && item.timing?.startMinute === undefined && item.timing?.durationMinutes === undefined) entry.checks.push({ key: 'prose', label: '安排备注', state: 'reference', message: `${item.time}（文字备注，未转换为精确时刻）` });
  }
  const all = items.flatMap(item => item.checks);
  return { title: trip.title, dayCount: trip.dayCount, startDate, items, constraints, minimumBufferMinutes, ...countReviewItems(items),
    missingCount: all.filter(check => check.state === 'missing').length, warningCount: all.filter(check => check.state === 'warning').length, conflictCount: all.filter(check => check.state === 'conflict').length };
}
