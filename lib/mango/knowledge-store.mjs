import { catalogCity } from './place-identity.mjs';
import { createHash } from 'node:crypto';
import { TripError } from './trip-document.mjs';
import { normalizeExecution, executionForDate, executionQuote } from './execution.mjs';
import { normalizeFactSubject, factSubjectKey, canUseVenueExecution } from './fact-subject.mjs';
import { createKnowledgeCatalog } from './knowledge-catalog.mjs';
import { indexSource, searchKnowledgeIndex, KNOWLEDGE_INDEX_VERSION } from './knowledge-index.mjs';
import { createScenicProfileService } from './scenic-profile-store.mjs';

const kinds = new Set(['opening_hours', 'price', 'closure', 'crowding', 'best_time', 'pitfall', 'transport', 'weather', 'identity', 'features']);
const volatile = new Set(['opening_hours', 'price', 'closure', 'transport', 'weather']);
const text = (value, limit = 1000) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
const now = () => new Date().toISOString();
const hash = value => createHash('sha256').update(value).digest('hex');
const cityName = value => catalogCity(text(value, 60));
const empty = (status, error, extra = {}) => ({ status, error, results: [], sources: [], facts: [], missing: [], ...extra });
const filename = (id, pdf) => `${id}.${pdf ? 'pdf' : 'txt'}`;

function canonicalKnowledgeUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new TripError(400, '资料需要有效的公开来源链接。'); }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !host.includes('.') || host.includes(':') || /^\d+(\.\d+){3}$/.test(host) || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host)) throw new TripError(400, '只接受公开网站来源。');
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (/^(utm_.+|fbclid|gclid|spm)$/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.href;
}
function sourceView(row, placeIds, queriedAt = now()) {
  return {
    id: row.id, knowledgeSourceId: row.id, url: row.canonical_url, title: row.title,
    excerpt: row.content.slice(0, 2400), publishedAt: row.published_at, collectedAt: row.collected_at,
    queriedAt, originalQueriedAt: row.queried_at, sourceType: row.source_type, author: row.author,
    provider: 'knowledge', siteName: new URL(row.canonical_url).hostname, provenance: row.provenance,
    documentType: row.document_type, placeIds, version: row.version, isCurrent: Boolean(row.is_current),
    validFrom: row.valid_from, validUntil: row.valid_until,
  };
}

export function createKnowledgeService({ db }) {
  const catalog = createKnowledgeCatalog(db);
  function requireDb() { if (!db) throw new TripError(503, '本地知识目录尚未就绪。'); }
  const rows = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
  async function sourceWithPlaces(row, queriedAt) {
    const placeIds = (await rows('SELECT place_id FROM knowledge_source_places WHERE source_id=?', row.id)).map(item => item.place_id);
    return sourceView(row, placeIds, queriedAt);
  }
  async function reindex(input = {}) {
    requireDb();
    const limit = Math.max(1, Math.min(20, Math.floor(Number(input.limit) || 10)));
    const cursor = text(input.cursor, 100);
    const page = await rows('SELECT id,content,title FROM knowledge_sources WHERE is_current=1 AND id>? ORDER BY id LIMIT ?', cursor, limit + 1);
    const sources = page.slice(0, limit);
    let chunks = 0;
    for (const source of sources) chunks += await indexSource(db, source);
    const nextCursor = page.length > limit ? sources.at(-1).id : null;
    return { status: 'ok', backend: 'local', sources: sources.length, chunks, nextCursor, complete: !nextCursor, indexVersion: KNOWLEDGE_INDEX_VERSION,
      note: '本批当前版本已重建分块和词索引；继续 nextCursor 直至 complete。原始资料保留。' };
  }
  async function localStatus() {
    const counts = await db.prepare(`SELECT COUNT(*) AS totalSourceCount,
      COALESCE(SUM(CASE WHEN length(trim(s.content))>0 THEN 1 ELSE 0 END),0) AS sourceCount,
      COALESCE(SUM(CASE WHEN length(trim(s.content))=0 THEN 1 ELSE 0 END),0) AS missingTextCount,
      COALESCE(SUM(CASE WHEN length(trim(s.content))>0
        AND EXISTS (SELECT 1 FROM knowledge_chunks c WHERE c.source_id=s.id)
        AND NOT EXISTS (SELECT 1 FROM knowledge_chunks c LEFT JOIN knowledge_search_documents d ON d.chunk_id=c.id AND d.index_version=? WHERE c.source_id=s.id AND d.chunk_id IS NULL)
        THEN 1 ELSE 0 END),0) AS indexedSourceCount
      FROM knowledge_sources s WHERE s.is_current=1`).bind(KNOWLEDGE_INDEX_VERSION).first();
    const indexed = await db.prepare(`SELECT COUNT(*) AS chunkCount,
      COALESCE(SUM(CASE WHEN d.chunk_id IS NOT NULL THEN 1 ELSE 0 END),0) AS indexedChunkCount
      FROM knowledge_chunks c JOIN knowledge_sources s ON s.id=c.source_id
      LEFT JOIN knowledge_search_documents d ON d.chunk_id=c.id AND d.index_version=? WHERE s.is_current=1`).bind(KNOWLEDGE_INDEX_VERSION).first();
    return { ...counts, ...indexed, status: counts.totalSourceCount === 0 ? 'empty' : counts.indexedSourceCount < counts.sourceCount ? 'needs_index' : counts.missingTextCount ? 'needs_text' : 'ready',
      method: 'local-bm25-indexed', indexVersion: KNOWLEDGE_INDEX_VERSION, embeddings: false };
  }
  function factCommands(source, sourceId, placeIds, content, registeredSource) {
    const commands = [];
    for (const fact of (Array.isArray(source.facts) ? source.facts : []).slice(0, 80)) {
      const kind = fact.kind || fact.field, placeId = fact.placeId || (placeIds.length === 1 ? placeIds[0] : null);
      const value = text(fact.text || fact.value, 1000), quote = text(fact.quote, 1000);
      const quoteMatches = fact.execution != null ? executionQuote(content).includes(executionQuote(quote)) : content.includes(quote);
      if (!kinds.has(kind) || !placeIds.includes(placeId) || !value || quote.length < 6 || !quoteMatches) {
        if (fact.execution != null) throw new TripError(400, '结构化执行规则需要准确景点、事实类型和原文逐字引文。');
        continue;
      }
      // A substring match only establishes provenance. Explicit uncertainty is
      // retained; execution rules must also pass the shared source validator.
      const verification = ['unverified', 'expired', 'conflict'].includes(fact.status) ? fact.status : 'sourced';
      const subject = normalizeFactSubject(fact.subject);
      if (fact.subject != null && !subject) throw new TripError(400, '事实适用对象需要 venue、mixed，或带准确名称的 part。');
      if (subject?.type === 'part' && !executionQuote(content).includes(subject.name)) throw new TripError(400, '分区名称必须在本条来源正文中出现，不能猜测适用对象。');
      const validFrom = iso(fact.validFrom) || registeredSource.validFrom || null;
      const validUntil = iso(fact.validUntil || fact.validTo) || registeredSource.validUntil || null;
      let execution = null;
      if (fact.execution != null) {
        if (!canUseVenueExecution(subject)) throw new TripError(400, '分区或混合事实不能作为整个景点的执行规则；请保留明确范围的文字事实。');
        if (quote.length > 500) throw new TripError(400, '执行规则引文最多 500 字，请按同一条规则摘录，不能拼接原文。');
        execution = normalizeExecution(fact.execution, { kind, quote, matched: [{ ...registeredSource, excerpt: content }], validFrom, validUntil, backed: verification === 'sourced' });
        if (!execution) throw new TripError(400, '执行规则未通过来源、逐字引文或日期核对；请修正 facts.execution，或仅保留待核实的文字事实。');
      }
      const subjectKey = factSubjectKey(subject);
      commands.push(db.prepare('INSERT OR IGNORE INTO knowledge_facts (id,source_id,place_id,kind,text,quote,valid_from,valid_until,verification,execution,subject) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(`kf-${hash(sourceId + placeId + kind + value + (subjectKey ? '\0' + subjectKey : '')).slice(0, 40)}`, sourceId, placeId, kind, value, quote, validFrom, validUntil, verification, execution ? JSON.stringify(execution) : null, subject ? JSON.stringify(subject) : null));
    }
    return commands;
  }
  async function status() {
    requireDb();
    const coverage = await rows('SELECT p.id,p.city,p.name,COUNT(DISTINCT s.id) AS sourceCount,COUNT(DISTINCT f.id) AS factCount FROM knowledge_places p LEFT JOIN knowledge_source_places sp ON sp.place_id=p.id LEFT JOIN knowledge_sources s ON s.id=sp.source_id AND s.is_current=1 LEFT JOIN knowledge_facts f ON f.source_id=s.id AND f.place_id=p.id GROUP BY p.id ORDER BY p.city,p.name LIMIT 100');
    const placeCount = (await db.prepare('SELECT COUNT(*) AS count FROM knowledge_places').first()).count;
    const historicalSourceCount = (await db.prepare('SELECT COUNT(*) AS count FROM knowledge_sources WHERE is_current=0').first()).count;
    const local = await localStatus();
    return { status: local.status, backend: 'local', local, coverage, placeCount,
      coverageTruncated: placeCount > coverage.length, historicalSourceCount,
      note: '本地资料与索引状态。ready 表示当前有正文的资料已建索引，不表示全部旅行事实已核实。' };
  }
  async function lookupPlaceFacts(input = {}) {
    requireDb();
    const match = await catalog.resolvePlace(input);
    if (!match.place) return empty(match.candidates.length ? 'ambiguous' : 'empty', match.error, { candidates: match.candidates });
    const requested = Array.isArray(input.fields) && input.fields.length ? [...new Set(input.fields.filter(kind => kinds.has(kind)))] : ['opening_hours', 'price', 'closure', 'identity', 'features'];
    const date = iso(input.date) || now().slice(0, 10), queryDate = date.slice(0, 10), queriedAt = now();
    const sourceRows = await rows('SELECT s.* FROM knowledge_sources s JOIN knowledge_source_places p ON p.source_id=s.id WHERE p.place_id=? AND s.is_current=1 ORDER BY s.collected_at DESC', match.place.id);
    const sources = await Promise.all(sourceRows.map(row => sourceWithPlaces(row, queriedAt)));
    const sourceById = new Map(sourceRows.map(row => [row.id, row]));
    const values = await rows('SELECT f.*,s.source_type,s.published_at FROM knowledge_facts f JOIN knowledge_sources s ON s.id=f.source_id WHERE f.place_id=? AND s.is_current=1', match.place.id);
    const factSources = new Map();
    const facts = values.filter(f => requested.includes(f.kind)).map(f => {
      const row = sourceById.get(f.source_id), source = { ...sourceView(row, [match.place.id], queriedAt), excerpt: row.content };
      const notYet = f.valid_from && f.valid_from.slice(0, 10) > queryDate;
      const expired = f.valid_until && f.valid_until.slice(0, 10) < queryDate;
      let storedExecution = null;
      if (f.execution) { try { storedExecution = JSON.parse(f.execution); } catch { /* Retain the text as unverified when a stored rule is unreadable. */ } }
      let subject = null;
      if (f.subject) { try { subject = normalizeFactSubject(JSON.parse(f.subject)); } catch { /* Unreviewed applicability stays unknown. */ } }
      const execution = canUseVenueExecution(subject) && storedExecution && normalizeExecution(storedExecution, {
        kind: f.kind, quote: f.quote, matched: [source], validFrom: f.valid_from, validUntil: f.valid_until, backed: f.verification === 'sourced',
      });
      const executionEvidence = ['official', 'operator'].includes(f.source_type) && f.valid_from && f.valid_until;
      const eligible = f.verification === 'sourced' && (!volatile.has(f.kind) || executionEvidence || execution) && (!f.execution || execution);
      const applicable = execution && executionForDate({ kind: f.kind, quote: f.quote, sourceIds: [f.source_id], validFrom: f.valid_from, validUntil: f.valid_until, status: 'sourced', execution }, [source], queryDate);
      const outsideDatedRule = execution?.basis === 'dated' && !applicable.clauses.length && !applicable.blocked.length;
      const endedDatedRule = outsideDatedRule && execution.exceptions?.length && execution.exceptions.every(rule => rule.until < queryDate);
      const fact = { kind: f.kind, text: f.text, quote: f.quote, sourceIds: [f.source_id], placeId: f.place_id,
        ...(subject ? { subject } : {}),
        validFrom: f.valid_from, validUntil: f.valid_until, applicableOn: queryDate,
        status: expired || endedDatedRule || f.verification === 'expired' ? 'expired' : f.verification === 'conflict' ? 'conflict' : notYet || !eligible || outsideDatedRule ? 'unverified' : execution?.basis === 'published_rule' ? 'published_rule' : 'sourced',
        ...(execution ? { execution } : {}),
      };
      factSources.set(fact, source);
      return fact;
    });
    // Compare only facts explicitly describing the same object. A park gate,
    // an exhibition and a visitor centre do not share one opening schedule.
    for (const kind of requested.filter(kind => volatile.has(kind))) {
      const applicable = facts.filter(f => f.kind === kind && f.status !== 'expired' && (!f.validFrom || f.validFrom.slice(0, 10) <= queryDate) && (!f.validUntil || f.validUntil.slice(0, 10) >= queryDate));
      const subjects = new Map();
      for (const fact of applicable) {
        const key = factSubjectKey(fact.subject) || (fact.execution ? 'venue' : null);
        if (!key || key === 'mixed') {
          if (fact.status !== 'conflict') fact.status = 'unverified';
          fact.comparisonNote = key === 'mixed' ? '一条文字包含多个适用对象，需拆分后核对。' : '适用对象尚未核对，不能仅因文字不同判断冲突。';
          continue;
        }
        const group = subjects.get(key) || [];
        group.push(fact); subjects.set(key, group);
      }
      for (const group of subjects.values()) {
        // Different prose may describe complementary fares, concessions or
        // transport options. It is not evidence of contradictory rules.
        // Keep explicit conflicts, and leave unstructured comparisons pending.
        if (new Set(group.map(f => f.text)).size > 1) {
          for (const fact of group.filter(f => !f.execution)) {
            if (fact.status !== 'conflict') fact.status = 'unverified';
            fact.comparisonNote = '同一对象存在多条文字说明，尚未核对票种、资格或适用条件；文字不同不代表规则冲突。';
          }
        }
        const fields = new Map();
        // A prose companion must not suppress comparison of structured rules.
        for (const fact of group.filter(f => f.execution)) for (const clause of executionForDate(fact, [factSources.get(fact)], queryDate).clauses) {
          for (const field of ['openingWindows', 'lastEntryMinute', 'closed', 'reservationRequired']) {
            if (clause[field] === undefined) continue;
            const key = `${clause.scope}:${field}`, entries = fields.get(key) || [];
            const value = field === 'openingWindows' ? [...clause[field]].sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute) : clause[field];
            entries.push({ fact, priority: clause.priority, value: JSON.stringify(value) }); fields.set(key, entries);
          }
        }
        for (const entries of fields.values()) {
          const priority = Math.max(...entries.map(entry => entry.priority)), strongest = entries.filter(entry => entry.priority === priority);
          if (new Set(strongest.map(entry => entry.value)).size > 1) strongest.forEach(entry => { entry.fact.status = 'conflict'; });
        }
      }
    }
    const missing = requested.filter(kind => !facts.some(f => f.kind === kind && ['sourced', 'published_rule'].includes(f.status)));
    const needsReview = requested.filter(kind => !facts.some(f => f.kind === kind && f.status === 'sourced'));
    return { status: sources.length ? 'ok' : 'empty', place: match.place, date: queryDate, queryDate, sources, facts, results: facts, missing, needsReview,
      note: '精确命中只证明资料存在。published_rule 是查询时公开规则，可核对星期，出发前仍需复核；sourced 仅表示有适用原文，不保证当天开放、实时名额或预约成功。缺失、过期、冲突和条件未明的事项仍需核实。' };
  }
  async function importSources(input = {}) {
    requireDb();
    if (!Array.isArray(input.sources) || input.sources.length < 1 || input.sources.length > 40) throw new TripError(400, '每批导入 1 至 40 份公开资料。');
    const results = [];
    for (const source of input.sources) {
      if (source.contentFetched !== true || !['fetched_web_page', 'curated_public_source'].includes(source.provenance)) throw new TripError(400, '只能保存已经真实获取的公开来源正文或必要摘录。');
      const url = canonicalKnowledgeUrl(source.url);
      const content = text(source.content || source.text || source.excerpt, 200000);
      const pdf = source.pdfBase64 ? Buffer.from(source.pdfBase64, 'base64') : null;
      if (pdf && (pdf.length > 8 * 1024 * 1024 || pdf.subarray(0, 5).toString() !== '%PDF-')) throw new TripError(400, 'PDF 格式无效或超过 8 MB。');
      if (!content && !pdf) throw new TripError(400, '这份资料没有实际取得的正文或 PDF。');
      const collectedAt = iso(source.collectedAt) || iso(source.queriedAt);
      if (!collectedAt) throw new TripError(400, '资料缺少真实采集日期，不能用入库时间代替。');
      const associated = Array.isArray(source.placeIds) ? source.placeIds : input.placeId ? [input.placeId] : [];
      const placeIds = [...new Set(associated.map(id => typeof id === 'string' ? id.trim() : id))];
      if (!await catalog.hasPlaceIds(placeIds)) throw new TripError(400, '资料需要关联目录内的准确景点编号。');
      const contentHash = hash(pdf || content), id = `ks-${hash(url + '\0' + contentHash).slice(0, 40)}`;
      const existing = await db.prepare('SELECT * FROM knowledge_sources WHERE canonical_url=? AND content_hash=?').bind(url, contentHash).first();
      if (existing) {
        // Dedup never promotes an older historical version back to current.
        const correction = source.replaceFacts === true && source.provenance === 'curated_public_source';
        const links = placeIds.map(placeId => db.prepare('INSERT OR IGNORE INTO knowledge_source_places (source_id,place_id) VALUES (?,?)').bind(existing.id, placeId));
        if (correction) {
          // Explicit curated correction replaces derived statements, never the
          // original capture time or historical body versions.
          links.push(db.prepare('DELETE FROM knowledge_facts WHERE source_id=?').bind(existing.id));
          links.push(db.prepare('UPDATE knowledge_sources SET title=?,source_type=?,author=?,published_at=?,valid_from=?,valid_until=? WHERE id=?')
            .bind(text(source.title, 240) || existing.title, ['official', 'operator', 'experience', 'other'].includes(source.sourceType) ? source.sourceType : existing.source_type,
              text(source.author, 160) || null, iso(source.publishedAt), iso(source.validFrom), iso(source.validUntil || source.validTo), existing.id));
        }
        const registeredSource = sourceView(existing, placeIds, existing.queried_at);
        if (correction) Object.assign(registeredSource, {
          sourceType: ['official', 'operator', 'experience', 'other'].includes(source.sourceType) ? source.sourceType : existing.source_type,
          validFrom: iso(source.validFrom), validUntil: iso(source.validUntil || source.validTo),
        });
        links.push(...factCommands(source, existing.id, placeIds, existing.content, registeredSource));
        // Metadata, facts and their derived title/body index change together.
        links.push(db.prepare('UPDATE knowledge_sources SET is_current=0 WHERE id=?').bind(existing.id));
        await db.batch(links);
        const chunkCount = 0, localStatus = 'historical';
        results.push({ sourceId: existing.id, duplicate: true, version: existing.version, isCurrent: Boolean(existing.is_current),
          status: localStatus, localStatus, chunkCount });
        continue;
      }
      const previous = await db.prepare('SELECT MAX(version) AS version FROM knowledge_sources WHERE canonical_url=?').bind(url).first();
      const version = (previous?.version || 0) + 1, created = now();
      const sourceType = ['official', 'operator', 'experience', 'other'].includes(source.sourceType) ? source.sourceType : 'other';
      // cloud_filename is a required legacy column; retain its local filename without remote operations.
      const commands = [
        db.prepare('UPDATE knowledge_sources SET is_current=0 WHERE canonical_url=?').bind(url),
        db.prepare('INSERT INTO knowledge_sources (id,canonical_url,content_hash,version,is_current,title,content,document_type,source_type,author,published_at,collected_at,queried_at,valid_from,valid_until,provenance,created_at,cloud_filename) VALUES (?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(id, url, contentHash, version, text(source.title, 240) || new URL(url).hostname, content, pdf ? 'pdf' : 'text', sourceType, text(source.author, 160) || null, iso(source.publishedAt), collectedAt, iso(source.queriedAt) || collectedAt, iso(source.validFrom), iso(source.validUntil || source.validTo), source.provenance, created, filename(id, pdf)),
        ...placeIds.map(placeId => db.prepare('INSERT INTO knowledge_source_places (source_id,place_id) VALUES (?,?)').bind(id, placeId)),
      ];
      commands.push(...factCommands(source, id, placeIds, content, {
        id, sourceType, queriedAt: iso(source.queriedAt) || collectedAt, isCurrent: false,
        validFrom: iso(source.validFrom), validUntil: iso(source.validUntil || source.validTo),
      }));
      if (pdf) {
        const encoded = pdf.toString('base64');
        for (let offset = 0, part = 0; offset < encoded.length; offset += 262144, part++) commands.push(db.prepare('INSERT INTO knowledge_file_parts (source_id,part,data) VALUES (?,?,?)').bind(id, part, encoded.slice(offset, offset + 262144)));
      }
      await db.batch(commands);
      const chunkCount = 0, localStatus = 'historical';
      results.push({ sourceId: id, duplicate: false, version, isCurrent: false, status: localStatus, localStatus, chunkCount });
    }
    // A later item in this batch may supersede an earlier version of one URL.
    for (const result of results) {
      const current = await db.prepare('SELECT is_current FROM knowledge_sources WHERE id=?').bind(result.sourceId).first();
      result.isCurrent = Boolean(current?.is_current);
      if (!result.isCurrent) result.status = result.localStatus = 'historical';
    }
    return { status: 'archived', backend: 'local', local: await localStatus(), results,
      added: results.filter(item => !item.duplicate).length, duplicates: results.filter(item => item.duplicate).length,
      note: '原始资料仅作历史归档，不进入当前静态检索或执行规则；静态资料由审阅后的六字段模板单独合并。' };
  }
  async function rememberTravelSources(input) {
    const place = await catalog.resolvePlace(input);
    if (!place.place) return empty('empty', place.error);
    const sources = (input.sources || []).map(source => {
      if (source.provenance !== 'fetched_web_page' || source.contentFetched !== true) throw new TripError(400, '对话积累只接受本轮实际读取的网页来源。');
      const body = `${source.title || ''}\n${source.content || source.text || source.excerpt || ''}`;
      if (![place.place.name, ...place.place.aliases].some(name => body.includes(name)) || !body.includes(place.place.city)) {
        throw new TripError(400, `来源正文或标题未同时说明${place.place.city}和${place.place.name}，请先取得能确认景点归属的资料。`);
      }
      return { ...source, placeIds: [place.place.id], facts: [] };
    });
    return { status: 'session_only', saved: 0, sources: [], results: sources.map(source => ({ sourceId: source.id, localStatus: 'session_only' })),
      note: '本轮实时网页只用于当前答复或行程查询记录，不写入长期静态知识。' };
  }
  async function searchTravelKnowledge(input = {}, signal) {
    requireDb();
    signal?.throwIfAborted();
    const query = text(input.query, 800);
    if (!query) throw new TripError(400, '请提供知识检索问题。');
    const city = cityName(input.city);
    const place = input.placeId ? (await catalog.resolvePlace(input)).place : null;
    if (input.placeId && !place) return empty('empty', '指定景点未匹配当前城市目录。', { backend: 'local' });
    const ranked = await searchKnowledgeIndex(db, { query, city, placeId: place?.id, sourceType: input.sourceType,
      limit: input.limit, contextTerms: [...(city ? [city, `${city}市`] : []), ...(place ? [place.name, ...place.aliases] : [])] });
    const method = ranked.method || 'local-bm25-indexed';
    const sourceIds = [...new Set(ranked.chunks.map(chunk => chunk.source_id))];
    const sources = sourceIds.length ? await rows('SELECT * FROM knowledge_sources WHERE is_current=1 AND id IN (SELECT value FROM json_each(?))', JSON.stringify(sourceIds)) : [];
    const byId = new Map(sources.map(source => [source.id, source]));
    const results = await Promise.all(ranked.chunks.filter(chunk => byId.has(chunk.source_id)).map(async chunk => ({
      ...await sourceWithPlaces(byId.get(chunk.source_id)), id: chunk.id, sourceId: chunk.source_id,
      excerpt: chunk.content, content: chunk.content, offset: chunk.offset, endOffset: chunk.end_offset,
      score: chunk.score, matchedTerms: chunk.matchedTerms, matchedOriginalTerms: chunk.matchedOriginalTerms,
      matchedExpansionTerms: chunk.matchedExpansionTerms, queryCoverage: chunk.queryCoverage, matchType: chunk.matchType, retrieval: method,
    })));
    return { status: results.length ? 'ok' : 'empty', backend: 'local', provider: 'local', method, query, results, sources: results, facts: [], missing: [],
      searchedSources: ranked.searchedSources ?? null, searchedChunks: ranked.searchedChunks ?? null, candidateCount: ranked.candidateCount,
      indexVersion: ranked.indexVersion, queryTerms: ranked.queryTerms, unmatchedQueryTerms: ranked.unmatchedQueryTerms || [],
      note: '本地预建词索引/BM25检索，不是向量相似度；仅检索已完成当前版本索引的正文，缺失索引需管理端回填。queryCoverage 是词项覆盖率，不是可信度；expanded 仅命中扩展词。引用用片段 id，读取资料用 sourceId。内容可能含整理摘要，不能当成来源逐字原话。执行条件仍需精确核对，无结果只代表已收录并建索引的范围未命中。' };
  }
  async function readKnowledgeSource(input = {}, signal) {
    requireDb();
    const row = await db.prepare('SELECT * FROM knowledge_sources WHERE id=?').bind(text(input.sourceId, 100)).first();
    if (!row) return empty('empty', '没有找到该资料版本。');
    signal?.throwIfAborted();
    const source = await sourceWithPlaces(row);
    const offset = Math.max(0, Math.floor(Number(input.offset) || 0));
    const maxLength = Math.max(100, Math.min(12000, Math.floor(Number(input.maxLength) || 5000)));
    const pattern = text(input.pattern, 200);
    const position = pattern ? row.content.indexOf(pattern, offset) : offset;
    const patternFound = pattern ? position >= 0 : null;
    const contextLength = Math.min(200, Math.floor(maxLength / 4));
    const readOffset = pattern && position >= 0 ? Math.max(offset, position - contextLength) : offset;
    const content = row.content.slice(readOffset, readOffset + maxLength);
    const matches = pattern && position >= 0 ? [{ start_char: position, end_char: position + pattern.length, content }] : [];
    const resultSource = { ...source, id: `${source.id}-r${readOffset}-${hash(pattern + content).slice(0, 8)}`, sourceId: source.id, excerpt: content, content };
    const missing = [...(!content ? ['该位置没有可读正文'] : []), ...(patternFound === false ? ['未在已保存资料中找到该关键词；返回的是指定偏移的资料内容'] : [])];
    return { status: content ? 'ok' : 'empty', source: resultSource, sources: content ? [resultSource] : [], results: content ? [resultSource] : [], facts: [],
      content, matches, pattern: pattern || null, patternFound, mode: 'local', offset: readOffset, endOffset: readOffset + content.length,
      nextOffset: readOffset + content.length < row.content.length ? readOffset + content.length : null, missing,
      note: '读取本地已保存资料，可能包含标明的整理摘要。patternFound=false 表示未找到关键词，不能用返回内容声称关键词已命中；逐字引用应使用原文摘录部分。' };
  }

  const scenic = createScenicProfileService({ db, catalog });
  return { searchKnowledgePlaces: catalog.searchPlaces, upsertKnowledgePlaces: catalog.upsertPlaces,
    resolveKnowledgePlace: catalog.resolvePlace, ...scenic,
    reindex: async () => ({ status: 'ok', sources: 0, chunks: 0, complete: true, nextCursor: null,
      note: '当前检索仅使用独立静态模板；旧全文索引保全归档，不再回填到当前读取路径。' }),
    rememberTravelSources, importSources };
}
