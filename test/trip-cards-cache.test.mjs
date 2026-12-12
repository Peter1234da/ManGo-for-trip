import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createCloudStore, summarizeTrip } from '../lib/mango/cloud-store.mjs';
import { materialLibrary } from '../lib/mango/agent-catalog.mjs';
import {
  loadTripSummaries,
  mergeWorkspaceTripSummary,
  needsTripDetail,
  readTripSummariesCache,
  resetTripSummariesCacheForTests,
  syncTripCacheAccount,
  writeTripSummariesCache,
} from '../components/mango/travel/trip-cards-cache.ts';

test('引导页只计数，聊天按账号读最近十二条摘要，数量和隐私边界不受截断影响', async t => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const file of ['0000_spicy_gorilla_man', '0016_trips_owner_updated']) {
    sql.exec(readFileSync(new URL('../drizzle/' + file + '.sql', import.meta.url), 'utf8'));
  }
  const insert = sql.prepare('INSERT INTO trips VALUES (?, ?, ?, 1, ?, ?, ?, ?)');
  for (let i = 1; i <= 16; i++) {
    const date = '2026-11-' + String(i).padStart(2, '0');
    insert.run('trip-' + i, i === 16 ? 'b' : 'a', JSON.stringify({ cityName: '广州', title: '第' + i + '趟',
      items: [{ name: '酒店地址' }], evidence: { sources: ['原文'] } }), date, date, 'read', 'edit');
  }
  const plans = [];
  const db = { prepare(statement) {
    return { bind(...args) {
      plans.push(sql.prepare('EXPLAIN QUERY PLAN ' + statement).all(...args).map(row => row.detail).join(' '));
      return { first: () => sql.prepare(statement).get(...args), all: () => ({ results: sql.prepare(statement).all(...args) }) };
    } };
  } };
  const store = createCloudStore(db, 'a');
  assert.equal(await store.count(), 15);
  const recent = await store.historyForChat();
  assert.equal(recent.tripCount, 15);
  assert.equal(recent.trips.length, 12);
  assert.deepEqual(recent.trips[0], { cityName: '广州', title: '第15趟', updatedAt: '2026-11-15' });
  assert.equal(recent.trips.at(-1).title, '第4趟');
  assert.doesNotMatch(JSON.stringify(recent), /第16趟|酒店地址|原文/);
  assert.deepEqual(await createCloudStore(db, 'c').historyForChat(), { trips: [], tripCount: 0 });
  for (const plan of plans) {
    assert.match(plan, /trips_owner_updated/);
    assert.doesNotMatch(plan, /SCAN trips|TEMP B-TREE/);
  }
});

function fakeSessionStorage() {
  const map = new Map();
  return {
    map,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    clear: () => map.clear(),
  };
}

test('cloud-store list() returns cities, itemCount, startDate and compact photo clues without heavy evidence', async () => {
  const card = materialLibrary.findCards().find(row => row.assetId && materialLibrary.getAsset(row.assetId)?.kind === 'photo');
  assert.ok(card, 'library has at least one photo card');

  const storedDoc = {
    title: '云南双城慢游',
    city: card.cityId,
    cityName: card.cityName,
    dayCount: 3,
    departureDate: '2026-11-28',
    items: [
      { id: 'i1', type: 'place', day: 0, period: 0, name: card.name, cardId: card.id, placeId: card.placeId, cityName: card.cityName, time: '上午' },
      { id: 'i2', type: 'food', day: 0, period: 1, name: '午餐', cityName: card.cityName, time: '中午' },
      { id: 'i3', type: 'place', day: 1, period: 0, name: '独克宗古城', cityName: '香格里拉', time: '下午' },
    ],
    evidence: { sources: [{ id: 's1', url: 'https://example.com', excerpt: '很长的资料正文'.repeat(100) }], facts: [] },
    extras: { schemaVersion: 1, stash: [], connections: [] },
  };

  const fakeDb = {
    prepare: () => ({
      bind: () => ({
        all: async () => ({
          results: [{
            id: 'trip-1',
            owner: 'user-a',
            revision: 2,
            created_at: '2026-11-17T08:00:00Z',
            updated_at: '2026-11-17T09:00:00Z',
            document: JSON.stringify(storedDoc),
          }],
        }),
      }),
    }),
  };

  const { trips } = await createCloudStore(fakeDb, 'user-a').list();
  assert.equal(trips.length, 1);
  const summary = trips[0];
  assert.equal(summary.itemCount, 3);
  assert.equal(summary.startDate, '2026-11-28');
  assert.deepEqual(summary.cities, [card.cityName, '香格里拉']);
  assert.equal(summary.evidence, undefined, 'evidence stripped from list payload');
  assert.equal(summary.extras, undefined, 'extras stripped from list payload');
  assert.equal(needsTripDetail(summary), false, 'complete summary needs zero /api/trips/:id detail requests');

  // Verify the summary's stops resolve the exact cover photo through TravelLibrary without the full trip document.
  const resolved = materialLibrary.resolveItem(summary.stops[0]);
  assert.equal(resolved.asset?.kind, 'photo');
  assert.ok(resolved.asset?.src);

  // Legacy summary without stops/cities still triggers detail fallback.
  assert.equal(needsTripDetail({ id: 'legacy-1', title: '旧行程', dayCount: 2 }), true);
});

test('frontend cache serves memory + sessionStorage instantly and wipes cleanly on account switch', () => {
  resetTripSummariesCacheForTests();
  const storage = fakeSessionStorage();
  const sample = [summarizeTrip({
    id: 't1',
    revision: 1,
    title: '厦门两日',
    city: 'xiamen',
    cityName: '厦门',
    dayCount: 2,
    startDate: '2026-11-28',
    items: [{ id: 'p1', type: 'place', name: '鼓浪屿', cityName: '厦门' }],
  })];

  writeTripSummariesCache('user-a', sample, storage);
  assert.equal(readTripSummariesCache('user-a', storage)?.[0].title, '厦门两日');
  assert.equal(storage.map.size, 1);

  // Simulate fresh page reload (in-memory cleared, sessionStorage retained for same user).
  resetTripSummariesCacheForTests();
  assert.equal(readTripSummariesCache('user-a', storage)?.[0].title, '厦门两日');

  // Switching to user-b clears user-a from both memory and sessionStorage — zero cross-account leak.
  assert.equal(readTripSummariesCache('user-b', storage), null);
  assert.equal(storage.map.size, 0);

  // Signing out also clears cache.
  writeTripSummariesCache('user-b', sample, storage);
  syncTripCacheAccount(null, storage);
  assert.equal(storage.map.size, 0);
  assert.equal(readTripSummariesCache('user-b', storage), null);
});

test('loadTripSummaries deduplicates concurrent Home + Profile requests and mergeWorkspaceTripSummary surfaces newly saved trips', async () => {
  resetTripSummariesCacheForTests();
  const storage = fakeSessionStorage();
  let networkCalls = 0;
  const serverList = [summarizeTrip({
    id: 't1',
    revision: 1,
    title: '泉州周末',
    city: 'quanzhou',
    cityName: '泉州',
    dayCount: 2,
    items: [{ id: 'p1', type: 'place', name: '开元寺', cityName: '泉州' }],
  })];

  const fetcher = async () => {
    networkCalls++;
    await new Promise(resolve => setTimeout(resolve, 15));
    return serverList;
  };

  const [homeList, profileList] = await Promise.all([
    loadTripSummaries('user-a', ':0', fetcher, storage),
    loadTripSummaries('user-a', ':0', fetcher, storage),
  ]);
  assert.equal(networkCalls, 1);
  assert.deepEqual(homeList, profileList);
  assert.equal(readTripSummariesCache('user-a', storage)?.length, 1);

  // Saving a brand-new trip in chat merges it immediately before background refresh completes.
  const merged = mergeWorkspaceTripSummary(readTripSummariesCache('user-a', storage), {
    id: 't2',
    revision: 1,
    title: '潮州两天',
    city: 'chaozhou',
    cityName: '潮州',
    dayCount: 2,
    items: [{ id: 'p2', type: 'place', day: 0, period: 0, time: '上午', name: '广济桥', cityName: '潮州' }],
  });
  assert.deepEqual(merged?.map(row => row.id), ['t2', 't1']);
});
