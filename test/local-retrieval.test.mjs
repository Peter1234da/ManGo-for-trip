// Regression tests for local lexical RAG. Fixtures are synthetic so that
// ranking expectations do not drift when the real corpus grows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { terms, chunkText, rankDocuments } from '../lib/mango/local-retrieval.mjs';

let seq = 0;
function doc(content, { title = '', source = `s${++seq}`, offset = 0 } = {}) {
  return { id: `${source}-local-${offset}`, source_id: source, title, content, offset, end_offset: offset + content.length };
}
const ids = results => results.map(result => result.id);

test('terms: normalizes, drops stop words and stop phrases, keeps the place name', () => {
  assert.deepEqual(terms('ＤＡＬＩ'), ['dali']);
  const result = terms('我想去喜洲古镇');
  for (const word of ['我', '想', '去']) assert.ok(!result.includes(word), `stop word ${word} should be removed`);
  // ICU may return 我想去 as one word; it must not survive as the query's only strong term.
  assert.ok(!result.includes('我想去'), 'a run of stop words should be removed');
  // ICU may split an unknown name into single characters; every character of it is kept, in order.
  assert.equal(result.join(''), '喜洲古镇');
  assert.deepEqual(terms(''), []);
  assert.deepEqual(terms(null), []);
});

test('chunkText: short text is one chunk with exact offsets', () => {
  assert.deepEqual(chunkText('洱海边散步。'), [{ offset: 0, endOffset: 6, content: '洱海边散步。' }]);
  assert.deepEqual(chunkText('   '), []);
});

test('chunkText: chunks overlap, prefer sentence boundaries and cover the whole text', () => {
  const content = Array.from({ length: 60 }, (_, i) => `第${i}句介绍大理古城的街巷与建筑。`).join('');
  const chunks = chunkText(content);
  assert.ok(chunks.length > 1);
  assert.equal(chunks[0].offset, 0);
  assert.equal(chunks.at(-1).endOffset, content.length);
  for (const chunk of chunks) {
    assert.equal(chunk.content, content.slice(chunk.offset, chunk.endOffset));
    assert.ok(chunk.endOffset - chunk.offset <= 900);
  }
  for (let i = 1; i < chunks.length; i++) {
    assert.equal(chunks[i].offset, chunks[i - 1].endOffset - 160, 'overlap is 160 chars');
    assert.ok(chunks[i - 1].content.endsWith('。'), 'non-final chunk ends at a sentence');
  }
});

test('rank: the passage about the queried topic ranks first', () => {
  const docs = [
    doc('云南省博物馆周一闭馆，需提前预约入馆。'),
    doc('喜洲古镇保留白族民居建筑，适合慢慢漫步。'),
    doc('丽江古城夜晚酒吧较多，比较热闹。'),
  ];
  const [top] = rankDocuments(docs, '喜洲 建筑');
  assert.equal(top.id, docs[1].id);
  assert.equal(top.matchType, 'lexical');
  assert.equal(top.queryCoverage, 1);
});

test('rank: a city already filtered cannot satisfy another topic', () => {
  const docs = [doc('大理古城适合散步。'), doc('大理喜洲有白族建筑。')];
  const context = { contextTerms: ['大理', '大理市'] };
  assert.deepEqual(rankDocuments(docs, '大理 滑雪', context), []);
  // City-only queries still browse what is collected.
  assert.equal(rankDocuments(docs, '大理', context).length, 2);
});

test('rank: expansion-only hits are found but marked and ranked below direct hits', () => {
  const direct = doc('这条路线适合带父母，步道平缓。');
  const expanded = doc('景区设有座椅，老人可以休息。');
  const results = rankDocuments([expanded, direct], '父母');
  assert.deepEqual(ids(results), [direct.id, expanded.id]);
  assert.equal(results[1].matchType, 'expanded');
  assert.deepEqual(results[1].matchedOriginalTerms, []);
  assert.ok(results[1].matchedExpansionTerms.includes('老人'));
});

test('rank: a title match alone does not outrank repeated body evidence', () => {
  const titleOnly = doc('这里介绍交通方式。', { title: '洱海骑行' });
  const body = doc('洱海生态廊道适合骑行，骑行一圈约半天，沿途骑行补给点多。', { title: '大理行程' });
  assert.equal(rankDocuments([titleOnly, body], '骑行')[0].id, body.id);
});

test('rank: at most two passages per source and the limit is respected', () => {
  const docs = [0, 1000, 2000].map(offset => doc('古镇建筑漫步。'.repeat(5), { source: 'same', offset }));
  const others = Array.from({ length: 10 }, () => doc('古镇建筑。'));
  assert.equal(rankDocuments(docs, '古镇').length, 2);
  assert.equal(rankDocuments([...docs, ...others], '古镇', { limit: 5 }).length, 5);
});

test('rank: heavily overlapping passages from one source are not both returned', () => {
  const a = { ...doc('喜洲古镇建筑'.repeat(10), { source: 'x', offset: 0 }), end_offset: 1000 };
  const b = { ...doc('喜洲古镇建筑'.repeat(10), { source: 'x', offset: 100 }), end_offset: 1000 };
  assert.equal(rankDocuments([a, b], '喜洲').length, 1);
});

test('rank: ties are broken deterministically by id', () => {
  const b = doc('洱海日落。', { source: 'b' });
  const a = doc('洱海日落。', { source: 'a' });
  assert.deepEqual(ids(rankDocuments([b, a], '洱海')), [a.id, b.id]);
});

test('rank: partial coverage — weak single-term matches', () => {
  const full = doc('喜洲古镇安静，街边有不少咖啡馆。');
  const partial = doc('丽江古镇游客很多，商业街热闹。');
  const results = rankDocuments([partial, full], '安静 古镇 咖啡');
  // TODO(human): decide and assert the intended behavior for `partial`.
})
