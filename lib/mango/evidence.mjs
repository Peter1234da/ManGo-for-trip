import { normalizeExecution, executionQuote } from './execution.mjs';
import { normalizeFactSubject, factSubjectKey, canUseVenueExecution } from './fact-subject.mjs';
// Evidence belongs to facts, not to a model's confidence in its own answer.
const kinds = new Set(['opening_hours', 'price', 'closure', 'crowding', 'best_time', 'pitfall', 'transport', 'weather', 'identity', 'features']);
const operationalKinds = new Set(['opening_hours', 'price', 'closure']);
// Execution conditions remain execution conditions even when a model labels
// them features/pitfall/transport. Classification cannot bypass source rules.
const executionPatterns = {
  opening_hours: /营业|營業|开放|開放|开门|開門|闭馆|閉館|闭园|閉園|闭门|關門|预约|預約|售票|营业时段|入园时间|入館時間/,
  price: /门票|門票|票价|票價|收费|收費|免费|免費|价格|價格|\d+(?:\.\d+)?\s*(?:元|\/人)|[¥￥]/,
  closure: /封路|封山|封闭|封閉|禁行|禁入|限行|交通管制|道路施工|暂停通行|暫停通行|(?:禁止|不准|不让|不讓|不能|不可).{0,16}(?:通行|进入|進入|入内|入內|停车|停車|骑行|騎行)|(?:车辆|車輛|汽车|汽車|单车|單車|摩托|機車).{0,12}(?:禁入|禁止|不准|不能|不得)/,
};
const experienceScopes = [
  /人少|人多|游客多|遊客多|游客少|遊客少|拥挤|擁擠|人流|排队|排隊|客流|安静|安靜|清静|清靜|清幽|清净|清淨/,
  /平缓|平緩|平坦|无障碍|無障礙|轻松步行|輕鬆步行|适合慢走|適合慢走|好走|少走路/,
];
function executionFields(value) { return Object.entries(executionPatterns).filter(([, pattern]) => pattern.test(value)).map(([kind]) => kind); }
const pendingStatuses = new Set(['expired', 'conflict', 'unverified']);
const tags = new Set(['quiet', 'busy', 'free', 'easy_walk', 'few_transfers']);
const tagEvidence = {
  quiet: [['crowding', 'best_time'], /人少|清静|清幽|清净|错峰|避开高峰|少有游客/],
  busy: [['crowding', 'best_time'], /拥挤|人多|客流高峰|排队/],
  free: [['price'], /免费|免门票|门票[：: ]*0元/],
  easy_walk: [['transport', 'pitfall'], /平坦|平缓|无障碍|步行.{0,6}轻松/],
  few_transfers: [['transport'], /直达|无需换乘|不用换乘|步行可达/],
};
const clean = (value, max = 600) => executionQuote(value).slice(0, max);
const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
export function classificationLabel(classification, { staticTitle = false } = {}) {
  if (classification === 'ugc') return '游客经验';
  if (classification === 'editorial') return '编辑建议';
  if (classification === 'official') return staticTitle ? '官方资料静态整理' : '官方资料摘要';
  return '未知';
}
export function normalizeSource(value) {
  if (!value || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.id || '')) return null;
  let url;
  try { url = new URL(value.url); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  const queriedAt = date(value.queriedAt);
  if (!queriedAt) return null;
  const classification = ['official', 'editorial', 'ugc', 'unknown'].includes(value.classification) ? value.classification : null;
  const rawTitle = clean(value.title, 240) || url.hostname;
  const title = classification === 'ugc'
    ? (rawTitle.includes('游客经验') ? rawTitle : rawTitle.replace(/｜官方资料(?:静态整理|摘要)$/, '') + (rawTitle.includes('｜') ? '｜游客经验' : ''))
    : rawTitle;
  const sourceType = classification === 'ugc'
    ? 'experience'
    : ['official', 'operator', 'experience', 'other'].includes(value.sourceType)
      ? value.sourceType
      : /(^|\.)gov\.cn$/i.test(url.hostname) ? 'official' : 'other';
  const source = { id: value.id, title, url: url.href,
    publishedAt: date(value.publishedAt), collectedAt: date(value.collectedAt), queriedAt, originalQueriedAt: date(value.originalQueriedAt), provider: clean(value.provider, 40),
    sourceType,
    author: clean(value.author, 100), validFrom: date(value.validFrom), validUntil: date(value.validUntil),
    version: Number.isInteger(value.version) && value.version > 0 ? value.version : null,
    documentType: value.documentType === 'pdf' ? 'pdf' : 'text',
    // Legacy raw captures remain readable in the archive, never as current claims.
    isCurrent: value.isCurrent !== false && !/^ks-/.test(value.knowledgeSourceId || value.id),
    knowledgeCategory: value.knowledgeCategory === 'static_profile' || /^ksp-/.test(value.knowledgeSourceId || value.id) ? 'static_profile' : null,
    classification,
    classificationLabel: classification ? classificationLabel(classification) : null,
    contentKind: value.contentKind === 'summary' ? 'summary' : null,
    sourceUrls: (Array.isArray(value.sourceUrls) ? value.sourceUrls : []).filter(url => typeof url === 'string' && /^https?:\/\//.test(url)).slice(0, 20),
    note: clean(value.note, 1000),
    knowledgeSourceId: /^[a-zA-Z0-9_-]{1,100}$/.test(value.knowledgeSourceId || '') ? value.knowledgeSourceId : null,
    provenance: ['fetched_web_page', 'curated_public_source'].includes(value.provenance) ? value.provenance : null,
    placeIds: (Array.isArray(value.placeIds) ? value.placeIds : []).filter(id => /^[a-zA-Z0-9_-]{1,100}$/.test(id)).slice(0, 14),
    factChecks: (Array.isArray(value.factChecks) ? value.factChecks : []).filter(fact => kinds.has(fact?.kind)).slice(0, 20).map(fact => ({ kind: fact.kind, subject: normalizeFactSubject(fact.subject), status: ['sourced', 'published_rule', ...pendingStatuses].includes(fact.status) ? fact.status : 'unverified', quote: clean(fact.quote, 500), execution: fact.execution, validFrom: date(fact.validFrom), validUntil: date(fact.validUntil), applicableOn: date(fact.applicableOn) })),
    siteName: clean(value.siteName, 100) || url.hostname,
    excerpt: clean(value.excerpt || value.content || value.summary || value.snippet, 2400) };
  source.factChecks = source.factChecks.map(check => {
    const execution = canUseVenueExecution(check.subject) && normalizeExecution(check.execution, { kind: check.kind, quote: check.quote, matched: [source], validFrom: check.validFrom, validUntil: check.validUntil, backed: check.quote.length >= 6 && ['sourced', 'published_rule'].includes(check.status) });
    return { ...check, execution: execution || undefined, status: check.status === 'published_rule' && execution?.basis !== 'published_rule' ? 'unverified' : check.status };
  });
  return source;
}

export function normalizeEvidence(value) {
  const sources = [...new Map((Array.isArray(value?.sources) ? value.sources : []).slice(0, 40).map(normalizeSource).filter(Boolean).map(source => [source.id, source])).values()];
  const ids = new Set(sources.map(source => source.id));
  const facts = (Array.isArray(value?.facts) ? value.facts : []).slice(0, 32).filter(fact => kinds.has(fact?.kind) && clean(fact.text)).map(fact => {
    const sourceIds = [...new Set((Array.isArray(fact.sourceIds) ? fact.sourceIds : []).filter(id => ids.has(id)))].slice(0, 4);
    const quote = clean(fact.quote, 500);
    const factText = clean(fact.text);
    const execution = new Set([...executionFields(factText + ' ' + quote), ...(operationalKinds.has(fact.kind) ? [fact.kind] : [])]);
    const matched = quote.length >= 6 ? sourceIds.map(id => sources.find(source => source.id === id)).filter(source => source?.isCurrent !== false && source?.excerpt.includes(quote)) : [];
    const checks = matched.flatMap(source => source.factChecks.filter(check => check.quote === quote && (check.kind === fact.kind || execution.has(check.kind))));
    const checkedSubjects = checks.map(check => check.subject).filter(Boolean);
    const claimedSubject = normalizeFactSubject(fact.subject);
    const subject = checkedSubjects[0] || claimedSubject;
    const subjectConflict = new Set(checkedSubjects.map(factSubjectKey)).size > 1 || Boolean(claimedSubject && checkedSubjects.length && factSubjectKey(claimedSubject) !== factSubjectKey(subject));
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const validFrom = date(fact.validFrom) || checks.find(check => check.validFrom)?.validFrom || matched.find(source => source.validFrom)?.validFrom || null;
    const validUntil = date(fact.validUntil) || checks.find(check => check.validUntil)?.validUntil || matched.find(source => source.validUntil)?.validUntil || null;
    const applicableOn = date(fact.applicableOn) || checks.find(check => check.applicableOn)?.applicableOn || (execution.size ? null : today);
    const expired = applicableOn && validUntil && validUntil.slice(0, 10) < applicableOn.slice(0, 10);
    const notYetValid = applicableOn && validFrom && validFrom.slice(0, 10) > applicableOn.slice(0, 10);
    const restricted = pendingStatuses.has(fact.status) ? fact.status : checks.find(check => pendingStatuses.has(check.status))?.status;
    const official = matched.some(source => ['official', 'operator'].includes(source.sourceType));
    // RAG snippets cannot certify opening, prices or closures. Those require an
    // applicable exact fact or explicit applicability dates from the source.
    const publishedCheck = checks.find(check => check.kind === fact.kind && check.status === 'published_rule' && check.execution?.basis === 'published_rule');
    const knowledgeNeedsCheck = execution.size > 0 && matched.some(source => source.knowledgeSourceId) && !checks.some(check => check.status === 'sourced' && execution.has(check.kind)) && !publishedCheck && !(validFrom && validUntil);
    const expandedExperience = experienceScopes.some(pattern => pattern.test(factText) && !pattern.test(quote));
    const backed = matched.some(source => source.isCurrent !== false) && !subjectConflict && !restricted && !expired && !notYetValid && !knowledgeNeedsCheck && !expandedExperience && (!execution.size || (applicableOn && official && !matched.some(source => source.knowledgeCategory === 'static_profile')));
    const executionDetails = canUseVenueExecution(subject) && normalizeExecution(fact.execution || publishedCheck?.execution, { kind: fact.kind, quote, matched, validFrom, validUntil, backed });
    const executionRejected = fact.execution != null && !executionDetails;
    return { kind: fact.kind, text: factText, sourceIds, quote, ...(subject ? { subject } : {}),
      status: restricted || (expired ? 'expired' : backed && !executionRejected ? executionDetails?.basis === 'published_rule' ? 'published_rule' : 'sourced' : 'unverified'),
      validFrom, validUntil, applicableOn, ...(executionDetails ? { execution: executionDetails } : {}),
      tags: backed && !executionRejected ? (Array.isArray(fact.tags) ? fact.tags : []).filter(tag => tags.has(tag) && tagEvidence[tag][0].includes(fact.kind) && tagEvidence[tag][1].test(quote)).slice(0, 4) : [] };
  });
  return { sources, facts };
}
export function buildEvidence(claims, registry, previous, required = false) {
  const old = normalizeEvidence(previous);
  const values = Array.isArray(claims) ? claims.slice(0, 16) : [];
  const fresh = values.map(claim => ({ ...claim, sourceIds: (Array.isArray(claim?.sourceIds) ? claim.sourceIds : []).filter(id => registry.has(id)) }));
  const factGroup = fact => `${fact.kind}:${factSubjectKey(fact.subject) || 'unknown'}`;
  const replaced = new Set(fresh.map(factGroup));
  const facts = [...old.facts.filter(fact => !replaced.has(factGroup(fact))), ...fresh];
  if (required) for (const [kind, label] of [['opening_hours', '开放时间与预约规则'], ['price', '门票与费用'], ['closure', '临时关闭与封路']]) {
    if (!facts.some(fact => fact.kind === kind)) facts.push({ kind, text: `${label}尚未查证`, sourceIds: [], status: 'unverified' });
  }
  const used = new Set(facts.flatMap(fact => fact.sourceIds || []));
  return normalizeEvidence({ facts, sources: [...old.sources, ...[...registry.values()].map(normalizeSource).filter(Boolean)].filter(source => used.has(source.id)) });
}
const explicitVerificationPattern = /待核实|待查证|未核实|未查证|未查到|没查到|没找着|尚未查|还没查|没看到.{0,6}(?:准信|确认)|没法确认|没法核实|无法确认|无法核实|准信|免得跑空|别跑空|怕跑空|以免跑空|省得跑空|别.{0,4}扑空|以.{0,6}(?:现场|店里|店内|景区|馆方|园方|官方|平台|当天|当日|实际|公告|通知|公众号|小程序).{0,4}为准|实际以.{0,8}为准|需.{0,12}(?:核实|复核|确认|核对)|尚未.{0,8}(?:核实|确认|查证)|还没.{0,8}(?:核实|确认|查证)|(?:出发|出门|去之|去|临行|动身)前.{0,10}(?:核实|核对|复核|再核)|核实一下|核对一下|复核一下|再核一下|(?:看一眼|瞄一眼|扫一眼|查一下|查一眼|确认一下|确认下|留意一下|注意一下).{0,8}(?:官方|公众号|小程序|公告|通知|订单页)/;
const venueVerificationPattern = /免得跑空|别跑空|怕跑空|以免跑空|省得跑空|别.{0,4}扑空|以.{0,6}(?:现场|店里|店内|景区|馆方|园方|官方|平台|当天|当日|实际|公告|通知|公众号|小程序).{0,4}为准|实际以.{0,8}为准|(?:出发|出门|去之|去|临行|动身)前.{0,10}(?:核实|核对|复核|再核)|(?:还没|未)看到官方确认|(?:看一眼|瞄一眼|扫一眼|查一下|查一眼|确认一下|确认下|留意一下|注意一下).{0,8}(?:官方|公众号|小程序|公告|通知|订单页)/;
const nonOperationalTopicPattern = /天气|天氣|气温|氣溫|温度|溫度|预报|預報|下雨|降雨|带伞|帶傘|穿衣|穿搭|衣服|外套|防晒|防曬|紫外线|紫外線|保暖|海拔|高反|高原反应|拍照|机位|人少|人多|拥挤|排队|客流|石板路|平缓|平坦/;
const concreteAssertionPattern = /\d+(?:\.\d+)?\s*(?:元|\/人|点|时)|[¥￥]\s*\d+|\d{1,2}[:：]\d{2}|周[一二三四五六日天].{0,4}(?:闭馆|闭园|休息)|免费|免費/;
const caveatTopicTerms = {
  opening_hours: '营业|營業|开放|開放|开门|開門|关门|關門|开不开门|闭馆|閉館|闭园|閉園|闭门|预约|預約|售票|入园|入館|入馆|入场|末班|停止入|具体时间',
  price: '门票|門票|票价|票價|收费|收費|免费|免費|价格|價格|费用|費用|票务|票務|多少钱',
  closure: '关闭|關閉|封路|封山|封闭|封閉|禁行|禁入|限行|限流|交通管制|道路施工|暂停|暫停|停运|停運|检修|檢修|路况|路況|通行',
};
const checkVerbSource = '看一眼|瞄一眼|扫一眼|查一下|查一眼|问一嘴|问一下|确认一下|确认下';
const uncertaintyPattern = /不确定|说不准|不太准|不一定|不好说/;
const caveatTopicPatterns = Object.fromEntries(Object.entries(caveatTopicTerms).map(([kind, terms]) => [kind, {
  topic: new RegExp(terms),
  targetedCheck: new RegExp(`(?:${checkVerbSource})[^，,。！？；;\\n]{0,10}(?:${terms})|(?:${terms})[^，,。！？；;\\n\\d]{0,12}(?:${checkVerbSource})(?:[哈呀吧哦呢啦]|就行|就好|即可|更稳妥|更放心|更踏实|最稳妥)*[。！？；;）)\\s]*$`),
  softAttention: new RegExp(`(?:留意一下|注意一下)[^，,。！？；;\\n\\d]{0,10}(?:${terms})`),
}]));
const allOperationalKinds = ['opening_hours', 'price', 'closure'];
const isBackedFact = fact => ['sourced', 'published_rule'].includes(fact?.status);

function coveredKindsInClause(part, { allowImplicitAll = false } = {}) {
  if (/(?:价格|票价|报价)[^，,。！？\n]{0,14}(?:没显示|未显示|没拿到|未返回|没查到)|(?:没拿到|未返回|没查到)[^，,。！？\n]{0,14}(?:价格|票价|报价)/.test(part)
    && !concreteAssertionPattern.test(part)) return ['price'];
  const hasConcrete = concreteAssertionPattern.test(part);
  const hasNonOperational = nonOperationalTopicPattern.test(part);
  const topics = Object.entries(caveatTopicPatterns).filter(([, { topic }]) => topic.test(part)).map(([kind]) => kind);
  if (explicitVerificationPattern.test(part)) {
    if (hasConcrete && hasNonOperational) return [];
    if (topics.length) return topics;
    if (!hasNonOperational && (allowImplicitAll || venueVerificationPattern.test(part))) return allOperationalKinds;
    return [];
  }
  const checked = Object.entries(caveatTopicPatterns).filter(([, { targetedCheck, softAttention }]) =>
    targetedCheck.test(part) || (!hasConcrete && !hasNonOperational && softAttention.test(part))
  ).map(([kind]) => kind);
  if (checked.length) return checked;
  if (uncertaintyPattern.test(part) && topics.length && !hasNonOperational) return topics;
  return [];
}

function sentenceCoveredKinds(sentence, allowImplicitAll) {
  return new Set(
    String(sentence || '')
      .split(/[，,；;（()）]/)
      .flatMap(part => coveredKindsInClause(part, { allowImplicitAll }))
  );
}

function hasClauseCaveat(part) {
  const fields = executionFields(part);
  if (!fields.length) return explicitVerificationPattern.test(part);
  const covered = new Set(coveredKindsInClause(part, { allowImplicitAll: true }));
  return fields.every(kind => covered.has(kind));
}

// A factual-sounding sentence without a matched claim is never presented as checked.
export function markUnattributed(value, evidence) {
  const facts = evidence?.facts || [];
  const supported = facts.filter(isBackedFact).map(fact => fact.text);
  return String(value || '').split(/(?<=[。！？；;\n])/u).map(sentence => {
    const remaining = supported.reduce((text, claim) => text.split(claim).join(''), sentence);
    const pieces = remaining.split(/[，,；;]/);
    const missing = pieces.some(part => (executionFields(part).length || experienceScopes.some(pattern => pattern.test(part)) || /最佳时段|避坑|入园|入馆|周[一二三四五六日天].{0,5}休息|\d+(?:\.\d+)?\s*(?:公里|千米|分钟)/.test(part)) && !hasClauseCaveat(part));
    return missing && !sentence.includes('【待核实】') ? sentence.replace(/^(\s*)/, '$1【待核实】') : sentence;
  }).join('');
}

const autoReminderPattern = /（(?:最新开放(?:、路况和费用|和路况)出发前(?:顺手)?再看一眼，免得跑空|具体票价出发前顺手看一眼官方消息哈|具体(?:开放)?时间(?:或费用)?出发前顺手再看一眼，免得跑空)）/;

// 「免费 Wi-Fi」「免费寄存」说的是服务，不是门票或票价，不补核实提醒。
const freebiePattern = /免费(?:的)?\s*(?:Wi-?Fi|无线网|网络|热水|充电|寄存|续杯|试吃|试喝)/gi;

// 「问一句是不是免费的」「先看价目牌」是叫用户自己去问、去看，不是团团在报价，不补核实提醒。
const askAdvicePattern = /问(?:一句|一下|问)|可以问|打电话(?:给|问)|先看(?:一眼)?价目|看价目牌/;

function reminderHintForKinds(kinds) {
  const unique = [...new Set(kinds)];
  if (unique.includes('closure') && unique.includes('price')) return '最新开放、路况和费用出发前顺手再看一眼，免得跑空';
  if (unique.includes('closure')) return '最新开放和路况出发前顺手再看一眼，免得跑空';
  if (unique.includes('price') && unique.length === 1) return '具体票价出发前顺手看一眼官方消息哈';
  if (unique.includes('opening_hours') && unique.length === 1) return '具体开放时间出发前顺手再看一眼，免得跑空';
  return '具体时间或费用出发前顺手再看一眼，免得跑空';
}

// Conversational chat replies may paraphrase backed claims naturally. Only
// hard operational assertions without a backed claim or nearby friendly caveat
// get a single deduplicated reminder after the last sentence that needs one.
export function remindUnverifiedReply(value, evidence) {
  const raw = String(value || '');
  if (!raw.trim() || autoReminderPattern.test(raw)) return raw;
  const facts = evidence?.facts || [];
  const backed = facts.filter(isBackedFact);
  const supported = backed.map(fact => fact.text);
  const backedKinds = new Set(backed.map(fact => fact.kind));
  const queryTimePrice = /(?:查询时|查询当时|本次查到|这次查到)[^。！？\n]{0,30}(?:价格|票价|报价|\d+(?:\.\d+)?\s*(?:元|块))|(?:价格|票价|报价|二等座|一等座|经济舱)[^。！？\n]{0,20}(?:查询时|查询当时)(?!余票)/.test(raw);
  const flyaiPrice = backed.some(fact => ['price', 'transport'].includes(fact.kind)
    && (fact.sourceIds || []).some(id => (evidence?.sources || []).some(source => source.id === id
      && source.provider === 'flyai' && source.isCurrent !== false
      && /(?:价格|票价|报价|最低价)[^\d。]{0,12}\d|\d+(?:\.\d+)?\s*(?:元|块)|[¥￥]\s*\d/.test(`${fact.text || ''} ${fact.quote || ''} ${source.excerpt || ''}`))));
  // A transport fact may carry its queried price without being classified as a price fact.
  if (queryTimePrice || flyaiPrice) backedKinds.add('price');
  const sentences = raw.split(/(?<=[。！？；;\n])/u);
  const globalVenueCovered = new Set(
    sentences
      .filter(sentence => venueVerificationPattern.test(sentence) && !nonOperationalTopicPattern.test(sentence))
      .flatMap(sentence => [...sentenceCoveredKinds(sentence, false)])
  );
  const perSentenceMissing = sentences.map((sentence, index) => {
    if (!sentence.trim()) return [];
    const remaining = supported.reduce((text, claim) => text.split(claim).join(''), sentence);
    const nextSentence = sentences.slice(index + 1).find(item => item.trim()) || '';
    const covered = new Set([
      ...backedKinds,
      ...globalVenueCovered,
      ...sentenceCoveredKinds(remaining, true),
      ...sentenceCoveredKinds(nextSentence, false),
    ]);
    return remaining.split(/[，,；;]/).flatMap(part =>
      askAdvicePattern.test(part) ? [] : executionFields(part.replace(freebiePattern, '')).filter(kind => !covered.has(kind))
    );
  });
  let lastIndex = -1;
  for (let i = perSentenceMissing.length - 1; i >= 0; i--) {
    if (perSentenceMissing[i].length) { lastIndex = i; break; }
  }
  if (lastIndex === -1) return raw;
  const hint = reminderHintForKinds(perSentenceMissing.flat());
  return sentences.map((sentence, index) => {
    if (index !== lastIndex) return sentence;
    const match = sentence.match(/^([\s\S]*?)([。！？；;\n]*)$/);
    return match ? `${match[1]}（${hint}）${match[2]}` : `${sentence}（${hint}）`;
  }).join('');
}
export function rankCards(cards, preferences) {
  const rules = [
    ['avoidCrowds', 'quiet', 3, '有避人流依据'], ['easyPace', 'easy_walk', 2, '有轻松步行依据'],
    ['lowBudget', 'free', 2, '有免费依据'], ['fewerMoves', 'few_transfers', 2, '有少换乘依据'],
  ];
  return cards.map((card, index) => {
    const supported = new Set((card.evidence?.facts || []).filter(fact => fact.status === 'sourced').flatMap(fact => fact.tags || []));
    const matched = rules.filter(([preference, tag]) => preferences[preference] && supported.has(tag));
    const score = matched.reduce((sum, rule) => sum + rule[2], 0) - (preferences.avoidCrowds && supported.has('busy') ? 3 : 0);
    return { ...card, fit: { score, reasons: matched.map(rule => rule[3]), basis: matched.length ? 'sourced' : 'unknown' }, index };
  }).sort((a, b) => b.fit.score - a.fit.score || a.index - b.index).map(({ index, ...card }) => card);
}
