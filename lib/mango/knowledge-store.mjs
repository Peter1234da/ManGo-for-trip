import { createHash } from 'node:crypto';
import { TripError } from './trip-document.mjs';
import { normalizeExecution, executionQuote } from './execution.mjs';
import { normalizeFactSubject, factSubjectKey, canUseVenueExecution } from './fact-subject.mjs';
import { createKnowledgeCatalog } from './knowledge-catalog.mjs';
import { KNOWLEDGE_INDEX_VERSION } from './knowledge-index.mjs';
import { createScenicProfileService } from './scenic-profile-store.mjs';

const kinds = new Set(['opening_hours', 'price', 'closure', 'crowding', 'best_time', 'pitfall', 'transport', 'weather', 'identity', 'features']);
const text = (value, limit = 1000) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
const now = () => new Date().toISOString();
const hash = value => createHash('sha256').update(value).digest('hex');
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

  const scenic = createScenicProfileService({ db, catalog });
  return { searchKnowledgePlaces: catalog.searchPlaces, upsertKnowledgePlaces: catalog.upsertPlaces,
    resolveKnowledgePlace: catalog.resolvePlace, ...scenic,
    reindex: async () => ({ status: 'ok', sources: 0, chunks: 0, complete: true, nextCursor: null,
      note: '当前检索仅使用独立静态模板；旧全文索引保全归档，不再回填到当前读取路径。' }),
    rememberTravelSources, importSources };
}
