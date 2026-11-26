// Local lexical RAG. The corpus and index stay in D1/SQLite; no embedding API.
// Query expansion helps recall, never creates facts or changes source excerpts.
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const hanOnly = /^\p{Script=Han}+$/u;
const stop = new Set(['的', '了', '在', '和', '与', '是', '有', '我', '想', '去', '可以', '哪些', '什么', '怎么', '是否', '适合', '推荐', '地方', '旅游', '旅行', '帮我', '一下', '帮', '找', '找找', '哪里', '我们', '你', '请', '一些', '有没有', '玩', '游玩', '安排', '行程', '计划', '规划']);
const expansions = [
  ['轻松', '慢游', '散步', '漫步', '休闲', '步行'],
  ['父母', '老人', '长辈', '老年人', '老年', '银发', '适老'],
  ['少走', '少走路', '少步行', '省力', '轻松', '平缓', '短程', '休闲'],
  ['高海拔', '高原', '高山', '海拔', '高反', '高原反应'],
  ['安静', '清静', '宁静', '人少'],
  ['预约', '预订', '预约入馆'],
  ['门票', '票价', '费用', '价格', '免费'],
  ['开放', '营业', '开馆', '闭馆'],
  ['亲子', '儿童', '孩子', '小孩', '带娃', '家庭', '科普', '研学'],
];
// ICU can split common travel topics such as 门票 into single characters.
// Keep these phrases atomic in both stored postings and incoming questions.
const travelWords = new Set(['门票', '票价', '预约', '预订', '开放', '交通', '路线', '攻略', '索道', '游船', '观光车', '退票', '退款', '改期', '入园', '闭园', '停检', '末班车']);
for (const group of expansions) for (const word of group) travelWords.add(word);
const travelWordPattern = new RegExp(`(${[...travelWords].sort((a, b) => b.length - a.length).join('|')})`, 'gu');
export function terms(value) {
  const result = [];
  const normalized = String(value || '').normalize('NFKC').toLowerCase();
  for (const part of normalized.split(travelWordPattern)) {
    if (travelWords.has(part)) result.push(part);
    else for (const { segment, isWordLike } of segmenter.segment(part)) {
      if (isWordLike && !isStopPhrase(segment)) result.push(segment);
    }
  }
  // Count each ICU word occurrence once. Cross-word bigrams used to invent
  // matches such as “去大”, and doubled every two-character word's frequency.
  // ICU may still split nouns (for example 博物/馆); this is lexical retrieval.
  return result;
}
// 我想去, 帮我找: a segment that is nothing but stop words run together carries no topic either.
const stopLengths = [...new Set([...stop].map(word => word.length))].sort((a, b) => b - a);
function isStopPhrase(segment) {
  if (stop.has(segment)) return true;
  if (!hanOnly.test(segment)) return false;
  let at = 0;
  while (at < segment.length) {
    const length = stopLengths.find(size => stop.has(segment.slice(at, at + size)));
    if (!length) return false;
    at += length;
  }
  return true;
}
const singletonHan = term => /^\p{Script=Han}$/u.test(term);
export function queryTerms(query) {
  // Trip length is a planning constraint, not a word a place's profile must
  // contain: 丽江玩两天怎么安排 should still retrieve the city's templates.
  const topic = String(query || '').replace(/(?:\d+|[一二两三四五六七八九十]+)\s*(?:天|日|晚)(?:的)?/g, ' ');
  const all = new Set(terms(topic));
  // Place and city names remain query evidence, even with an explicit filter.
  const scoped = [...all];
  const stronger = scoped.filter(term => !singletonHan(term));
  // Do not let a noun fragment such as 馆 earn topic coverage alongside 预约.
  // Retain all-singleton queries, including standalone meaningful words like 茶.
  const original = new Set(stronger.length ? stronger : scoped);
  const expanded = new Set(original);
  for (const group of expansions) if (group.some(word => {
    const parts = terms(word);
    return parts.length && parts.every(part => original.has(part));
  })) {
    for (const word of group) for (const term of terms(word)) {
      if (!singletonHan(term) || original.has(term)) expanded.add(term);
    }
  }
  // Synonyms may replace one concept, never hide an unmatched topic noun.
  const allowExpansionOnly = original.size > 0 && original.size <= 2 && expansions.some(group => {
    const groupTerms = new Set(group.flatMap(terms));
    return [...original].every(term => groupTerms.has(term));
  });
  return { original, expanded, allowExpansionOnly };
}

const nameText = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

// Match actual catalog names/aliases before retrieval. Longer overlapping names
// win (沈阳故宫 over 故宫); distinct mentions in one question are all retained.
export function matchPlaceMentions(query, places) {
  const text = nameText(query), mentions = [];
  for (const place of places) {
    const names = new Set([place.name, ...(place.aliases || [])].map(nameText));
    for (const name of names) {
      if (name.length < 2 || name === nameText(place.city) || name === nameText(place.province)) continue;
      let start = text.indexOf(name);
      while (start >= 0) {
        mentions.push({ place, name, start, end: start + name.length });
        start = text.indexOf(name, start + name.length);
      }
    }
  }
  const longest = mentions.filter(a => !mentions.some(b => b.start <= a.start && b.end >= a.end && b.name.length > a.name.length));
  const groups = new Map();
  for (const mention of longest) {
    const key = `${mention.start}:${mention.end}`;
    const group = groups.get(key) || [];
    group.push(mention); groups.set(key, group);
  }
  const matches = [], ambiguous = [];
  for (const group of groups.values()) {
    const inCity = group.filter(({ place }) => place.city && text.includes(nameText(place.city)));
    const candidates = [...new Map((inCity.length ? inCity : group).map(m => [m.place.id, m])).values()];
    if (candidates.length > 1) ambiguous.push(...candidates.map(m => m.place));
    else matches.push(...candidates);
  }
  return { matches: [...new Map(matches.map(m => [m.place.id, m])).values()],
    ambiguous: [...new Map(ambiguous.map(place => [place.id, place])).values()] };
}

export function minimumOriginalMatches(originalCount) {
  // Dropping a weak fragment must not let one remaining topic satisfy two.
  return originalCount === 1 ? 1 : Math.max(2, Math.ceil(originalCount * 0.35));
}

function relevantMatch(originalCount, matchedOriginalCount, matchedExpansionCount, allowExpansionOnly = false) {
  // Coverage is a retrieval gate, never a claim-confidence score. Permit a
  // short same-concept query (including partial lexical hits), but do not satisfy a multi-topic query by one weak
  // expansion. Keep the same gate for the indexed and compatibility rankers.
  return matchedOriginalCount >= minimumOriginalMatches(originalCount) ||
    (allowExpansionOnly && originalCount <= 2 && matchedOriginalCount + matchedExpansionCount > 0);
}

export function selectChunks(ranked, { limit = 8, perSource = 2, coverQueryTerms = false } = {}) {
  const selected = [], counts = new Map(), covered = new Set(), remaining = [...ranked];
  while (remaining.length) {
    // Within one known place, give a still-unanswered topic a slot before
    // another high-scoring excerpt that repeats already represented topics.
    const next = coverQueryTerms ? remaining.findIndex(doc =>
      (doc.matchedOriginalTerms || []).some(term => !covered.has(term))) : 0;
    const [doc] = remaining.splice(Math.max(0, next), 1);
    const source = doc.source_id || doc.id;
    if ((counts.get(source) || 0) >= perSource) continue;
    if (selected.some(previous => (previous.source_id || previous.id) === source &&
      Math.max(0, Math.min(previous.end_offset, doc.end_offset) - Math.max(previous.offset, doc.offset)) >
      0.6 * Math.min(previous.end_offset - previous.offset, doc.end_offset - doc.offset))) continue;
    counts.set(source, (counts.get(source) || 0) + 1);
    selected.push(doc);
    for (const term of doc.matchedOriginalTerms || []) covered.add(term);
    if (selected.length >= limit) break;
  }
  return selected;
}
export function chunkText(content, size = 900, overlap = 160) {
  const chunks = [];
  for (let offset = 0; offset < content.length;) {
    let endOffset = Math.min(content.length, offset + size);
    if (endOffset < content.length) {
      const boundary = Math.max(content.lastIndexOf('\n', endOffset), content.lastIndexOf('。', endOffset));
      if (boundary > offset + size / 2) endOffset = boundary + 1;
    }
    const excerpt = content.slice(offset, endOffset);
    if (excerpt.trim()) chunks.push({ offset, endOffset, content: excerpt });
    if (endOffset === content.length) break;
    offset = endOffset - overlap;
  }
  return chunks;
}
export function rankDocuments(documents, query, { limit = 8, perSource = 2 } = {}) {
  const { original, expanded, allowExpansionOnly } = queryTerms(query);
  const indexed = documents.map(doc => {
    const tokens = terms(doc.content);
    const frequencies = new Map();
    for (const term of tokens) frequencies.set(term, (frequencies.get(term) || 0) + 1);
    const titleTerms = new Set(terms(doc.title));
    return { doc, frequencies, titleTerms, length: tokens.length };
  });
  const average = indexed.reduce((sum, doc) => sum + doc.length, 0) / (indexed.length || 1) || 1;
  const frequency = new Map([...expanded].map(term => [term, indexed.filter(doc => doc.frequencies.has(term) || doc.titleTerms.has(term)).length]));
  const ranked = indexed.map(({ doc, frequencies, titleTerms, length }) => {
    let score = 0;
    const matchedTerms = [];
    for (const term of expanded) {
      // A title match helps recall, but cannot outweigh repeated body evidence.
      const tf = (frequencies.get(term) || 0) + (titleTerms.has(term) ? 0.5 : 0);
      if (!tf) continue;
      const df = frequency.get(term);
      const idf = Math.log(1 + (indexed.length - df + 0.5) / (df + 0.5));
      score += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * length / average)) * (original.has(term) ? 1 : 0.35);
      matchedTerms.push(term);
    }
    const matchedOriginalTerms = matchedTerms.filter(term => original.has(term));
    const matchedExpansionTerms = matchedTerms.filter(term => !original.has(term));
    // 成都+亲子 must also accept 成都+儿童, without requiring the literal 亲子.
    // A synonym satisfies its own concept, never an unrelated topic such as skiing.
    const matchedSynonymTerms = [...original].filter(term => !matchedOriginalTerms.includes(term) &&
      expansions.some(group => group.includes(term) && group.some(word => matchedTerms.includes(word))));
    const queryCoverage = matchedOriginalTerms.length / (original.size || 1);
    score *= 0.5 + 0.5 * queryCoverage;
    return { ...doc, score, matchedTerms, matchedOriginalTerms, matchedExpansionTerms,
      matchedSynonymTerms, queryTerms: [...original], queryCoverage, matchType: matchedOriginalTerms.length ? 'lexical' : 'expanded' };
  }).filter(doc => doc.score > 0 && relevantMatch(original.size, doc.matchedOriginalTerms.length + doc.matchedSynonymTerms.length, doc.matchedExpansionTerms.length, allowExpansionOnly))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return selectChunks(ranked, { limit, perSource });
}
