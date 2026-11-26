import { test } from 'node:test';
import assert from 'node:assert/strict';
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
