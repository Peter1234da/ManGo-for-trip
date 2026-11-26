import { test } from 'node:test';
import assert from 'node:assert/strict';
import { knowledgeModelView } from '../lib/mango/knowledge-model-view.mjs';

const src = (placeId, field, label, cls, excerpt) => ({
  id: `ksp-${placeId}-${field}`, knowledgeSourceId: `ksp-${placeId}-${field}`, placeIds: [placeId],
  title: `景点｜${label}｜官方资料静态整理`, url: 'https://example.gov.cn/a', classification: 'official',
  classificationLabel: cls, knowledgeCategory: 'static_profile', excerpt,
});

test('search view keeps each field once per place, with the id to cite and the exact excerpt', () => {
  const sources = [
    src('p1', 'highlights', '看点', '官方资料摘要', '四方街与水系'),
    src('p1', 'altitude', '海拔与高反', '编辑建议', '约2400米'),
    src('p2', 'routes', '路线', '编辑建议', '沿主街往返'),
  ];
  const big = 'x'.repeat(5000);
  const result = {
    status: 'ok', query: '丽江 不累', sources,
    profiles: [{ placeId: 'p1', static: { introduction: { value: big } } }],
    facts: sources.map(s => ({ text: s.excerpt, quote: s.excerpt, sourceIds: [s.id], note: big })),
    results: [
      { place: { id: 'p1', name: '丽江古城', city: '丽江' }, profile: { placeId: 'p1', static: { x: big } }, sources, facts: [], content: big, matchType: 'name' },
      { place: { id: 'p2', name: '白沙古镇', city: '丽江' }, profile: { planning: { visit: { minHours: 1.5, typicalHours: 2.5, maxHours: 4 } } }, sources, facts: [], content: big },
    ],
  };
  const view = knowledgeModelView('search_travel_knowledge', result);
  const text = JSON.stringify(view);
  assert.ok(text.length < 1500, `view too large: ${text.length}`);
  assert.equal(view.places.length, 2);
  assert.deepEqual(view.places[0].facts.map(f => [f.id, f.label, f.cls, f.excerpt]), [
    ['ksp-p1-highlights', '看点', '官方资料摘要', '四方街与水系'],
    ['ksp-p1-altitude', '海拔与高反', '编辑建议', '约2400米'],
  ]);
  assert.deepEqual(view.places[1].visitHours, { minHours: 1.5, typicalHours: 2.5, maxHours: 4 });
  assert.ok(!text.includes(big));
});

test('lookup view keeps facts, visit hours, missing fields and dynamic source ids for read_source', () => {
  const result = {
    status: 'ok', date: '2026-12-06', requiresLiveQuery: true, missing: ['entrances'], needsReview: ['price'],
    place: { id: 'p1', name: '玉龙雪山', city: '丽江', district: '玉龙', lng: 100.2, lat: 27.1 },
    planning: { visit: { minHours: 4, typicalHours: 6, maxHours: 8 }, entrances: [{ name: 'x'.repeat(500) }] },
    profile: { static: { x: 'y'.repeat(3000) } },
    sources: [
      src('p1', 'highlights', '看点', '官方资料摘要', '甘海子看牧场'),
      { id: 'dyn-1', title: '索道预约公告', url: 'https://example.gov.cn/b', classification: 'official', classificationLabel: '官方资料摘要', excerpt: 'z'.repeat(1000) },
    ],
    facts: [], results: [],
  };
  const view = knowledgeModelView('lookup_place_facts', result);
  assert.deepEqual(view.place, { id: 'p1', name: '玉龙雪山', city: '丽江', district: '玉龙' });
  assert.deepEqual(view.visitHours, { minHours: 4, typicalHours: 6, maxHours: 8 });
  assert.deepEqual(view.facts.map(f => f.id), ['ksp-p1-highlights']);
  assert.equal(view.dynamicSources[0].id, 'dyn-1');
  assert.equal(view.dynamicSources[0].excerpt.length, 200);
  assert.deepEqual(view.missing, ['entrances']);
  assert.equal(view.date, '2026-12-06');
  assert.ok(JSON.stringify(view).length < 1200);
});

test('other tools and error results pass through unchanged', () => {
  const route = { status: 'ok', sources: [{ id: 'r1' }], distance: 3 };
  assert.equal(knowledgeModelView('search_route', route), route);
  const err = { status: 'unavailable', error: '本轮知识查询已达上限' };
  assert.equal(knowledgeModelView('lookup_place_facts', err), err);
});
