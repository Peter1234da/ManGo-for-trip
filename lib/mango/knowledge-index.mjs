import { chunkText, terms, queryTerms, selectChunks, minimumOriginalMatches } from './local-retrieval.mjs';

export const KNOWLEDGE_INDEX_VERSION = 'zh-words-v4';
const rows = async (db, sql, params = []) => (await db.prepare(sql).bind(...params).all()).results || [];

// Derived data only. The caller owns the transaction that replaces old chunks;
// deleting them cascades through documents and postings. IDs and source text
// retain their existing contract for source readback and citations.
function buildSearchIndexCommands(db, { sourceId, title, chunks }) {
  const titleTerms = new Set(terms(title));
  const commands = [];
  for (const chunk of chunks) {
    const id = chunk.id || `${sourceId}-local-${chunk.offset}`;
    const tokens = terms(chunk.content), frequencies = new Map();
    for (const term of tokens) frequencies.set(term, (frequencies.get(term) || 0) + 1);
    const postings = [...new Set([...frequencies.keys(), ...titleTerms])].map(term => ({
      term, tf: frequencies.get(term) || 0, title_tf: titleTerms.has(term) ? 1 : 0,
    }));
    commands.push(db.prepare('INSERT INTO knowledge_search_documents (chunk_id,source_id,token_count,index_version) VALUES (?,?,?,?)')
      .bind(id, sourceId, tokens.length, KNOWLEDGE_INDEX_VERSION));
    // JSON avoids both one statement per term and D1's SQL parameter ceiling.
    if (postings.length) commands.push(db.prepare(`INSERT INTO knowledge_search_terms (term,chunk_id,tf,title_tf)
      SELECT json_extract(value,'$.term'),?,json_extract(value,'$.tf'),json_extract(value,'$.title_tf') FROM json_each(?)`)
      .bind(id, JSON.stringify(postings)));
  }
  return commands;
}

export async function indexSource(db, { id, content, title }, prefixCommands = []) {
  const chunks = chunkText(content);
  // Source metadata and its derived index succeed or roll back together.
  await db.batch([
    ...prefixCommands,
    db.prepare('DELETE FROM knowledge_chunks WHERE source_id=?').bind(id),
    ...chunks.map(chunk => db.prepare('INSERT INTO knowledge_chunks (id,source_id,offset,end_offset,content) VALUES (?,?,?,?,?)')
      .bind(`${id}-local-${chunk.offset}`, id, chunk.offset, chunk.endOffset, chunk.content)),
    ...buildSearchIndexCommands(db, { sourceId: id, title, chunks }),
  ]);
  return chunks.length;
}

function scope({ city, placeId, sourceType }) {
  const clauses = ['s.is_current=1', 'd.index_version=?'];
  const params = [KNOWLEDGE_INDEX_VERSION];
  if (city) {
    clauses.push('EXISTS (SELECT 1 FROM knowledge_source_places sp JOIN knowledge_places p ON p.id=sp.place_id WHERE sp.source_id=s.id AND p.city=?)');
    params.push(city);
  }
  if (placeId) {
    clauses.push('EXISTS (SELECT 1 FROM knowledge_source_places sp WHERE sp.source_id=s.id AND sp.place_id=?)');
    params.push(placeId);
    // A shared directory's source association does not locate a particular row.
    // When that place has an identity fact, keep chunks containing its saved
    // evidence or summary. Single-place sources and sources without a linked
    // identity fact retain their topic retrieval; stored data is unchanged.
    clauses.push(`(NOT EXISTS (
        SELECT 1 FROM knowledge_source_places other WHERE other.source_id=s.id AND other.place_id<>?
      ) OR NOT EXISTS (
        SELECT 1 FROM knowledge_facts identity_fact
        WHERE identity_fact.source_id=s.id AND identity_fact.place_id=? AND identity_fact.kind='identity'
      ) OR EXISTS (
        SELECT 1 FROM knowledge_chunks scoped_chunk
        JOIN knowledge_facts fact ON fact.source_id=scoped_chunk.source_id
        WHERE scoped_chunk.id=d.chunk_id AND fact.place_id=?
          AND (instr(scoped_chunk.content,fact.quote)>0 OR instr(scoped_chunk.content,fact.text)>0)
      ))`);
    params.push(placeId, placeId, placeId);
  }
  if (sourceType) { clauses.push('s.source_type=?'); params.push(sourceType); }
  return { where: clauses.join(' AND '), params };
}

export async function searchKnowledgeIndex(db, { query, city, placeId, sourceType, limit = 8, contextTerms = [] }) {
  const { original, expanded, allowExpansionOnly } = queryTerms(query, contextTerms);
  const { where, params } = scope({ city, placeId, sourceType });
  const count = await db.prepare(`SELECT COUNT(*) AS chunks,COUNT(DISTINCT d.source_id) AS sources,COALESCE(AVG(d.token_count),1) AS average
    FROM knowledge_search_documents d JOIN knowledge_sources s ON s.id=d.source_id WHERE ${where}`).bind(...params).first();
  const result = { chunks: [], queryTerms: [...original], searchedChunks: count?.chunks || 0,
    searchedSources: count?.sources || 0, candidateCount: 0, indexVersion: KNOWLEDGE_INDEX_VERSION, unmatchedQueryTerms: [...original] };
  if (!original.size || !count?.chunks) return result;
  const statistics = await rows(db, `SELECT t.term,COUNT(*) AS frequency FROM knowledge_search_terms t
    JOIN knowledge_search_documents d ON d.chunk_id=t.chunk_id JOIN knowledge_sources s ON s.id=d.source_id
    WHERE t.term IN (SELECT value FROM json_each(?)) AND ${where} GROUP BY t.term`, [JSON.stringify([...expanded]), ...params]);
  const weightedTerms = statistics.map(({ term, frequency }) => ({
    term, original: original.has(term) ? 1 : 0,
    weight: Math.log(1 + (count.chunks - frequency + 0.5) / (frequency + 0.5)) * (original.has(term) ? 1 : 0.35),
  }));
  if (!weightedTerms.length) return result;
  const wanted = Math.max(1, Math.min(12, Math.floor(Number(limit) || 8)));
  // A resolved place already provides the subject boundary. Its separate price,
  // route and transport sources may each answer one part of the same question.
  // Broad searches retain the stronger per-chunk relevance gate.
  const minimumMatches = placeId ? 1 : minimumOriginalMatches(original.size);
  // Apply BM25 and coverage to all matching postings inside SQLite, then cap
  // candidates. No all-source text is returned or tokenized in the request.
  // Keep extra candidates per source for overlap removal without allowing one
  // long source to displace every other source from the candidate window.
  const candidates = await rows(db, `WITH query_terms AS (
      SELECT json_extract(value,'$.term') AS term,json_extract(value,'$.original') AS original,
        json_extract(value,'$.weight') AS weight FROM json_each(?)
    ), matches AS (
      SELECT d.chunk_id,d.source_id,d.token_count,q.term,q.original,q.weight,(t.tf+0.5*t.title_tf) AS tf
      FROM query_terms q JOIN knowledge_search_terms t ON t.term=q.term
      JOIN knowledge_search_documents d ON d.chunk_id=t.chunk_id JOIN knowledge_sources s ON s.id=d.source_id
      WHERE ${where}
    ), scored AS (
      SELECT chunk_id,source_id,
        SUM(weight*tf*2.2/(tf+1.2*(0.25+0.75*token_count/?))) * (0.5+0.5*SUM(original)/?) AS score,
        SUM(original) AS original_count,COUNT(*)-SUM(original) AS expansion_count,
        json_group_array(term) AS matched_terms
      FROM matches GROUP BY chunk_id,source_id
      HAVING SUM(original)>=? OR (?=1 AND COUNT(*)>0)
    ), diversified AS (
      SELECT *,ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY score DESC,chunk_id) AS source_rank FROM scored WHERE score>0
    )
    SELECT d.chunk_id AS id,d.source_id,d.score,d.original_count,d.expansion_count,d.matched_terms,c.offset,c.end_offset
    FROM diversified d JOIN knowledge_chunks c ON c.id=d.chunk_id
    WHERE d.source_rank<=8 ORDER BY d.score DESC,d.chunk_id LIMIT ?`,
  [JSON.stringify(weightedTerms), ...params, count.average || 1, original.size, minimumMatches, allowExpansionOnly ? 1 : 0, wanted * 8]);
  const mapped = candidates.map(candidate => {
    const matchedTerms = JSON.parse(candidate.matched_terms);
    const matchedOriginalTerms = matchedTerms.filter(term => original.has(term));
    const matchedExpansionTerms = matchedTerms.filter(term => !original.has(term));
    return { id: candidate.id, source_id: candidate.source_id, offset: candidate.offset, end_offset: candidate.end_offset,
      score: candidate.score, matchedTerms, matchedOriginalTerms, matchedExpansionTerms,
      queryTerms: [...original], queryCoverage: matchedOriginalTerms.length / original.size,
      matchType: matchedOriginalTerms.length ? 'lexical' : 'expanded' };
  });
  const selected = selectChunks(mapped, { limit: wanted, perSource: 2, coverQueryTerms: Boolean(placeId) });
  const content = selected.length ? await rows(db, `SELECT c.id,c.content,s.title FROM knowledge_chunks c
    JOIN knowledge_sources s ON s.id=c.source_id WHERE c.id IN (SELECT value FROM json_each(?))`, [JSON.stringify(selected.map(chunk => chunk.id))]) : [];
  const byId = new Map(content.map(chunk => [chunk.id, chunk]));
  const chunks = selected.filter(chunk => byId.has(chunk.id)).map(chunk => ({ ...chunk, ...byId.get(chunk.id) }));
  const matched = new Set(chunks.flatMap(chunk => chunk.matchedOriginalTerms));
  return { ...result, chunks, candidateCount: candidates.length,
    unmatchedQueryTerms: [...original].filter(term => !matched.has(term)) };
}

