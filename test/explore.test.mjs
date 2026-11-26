import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exploreCity, normalizePoi } from '../lib/mango/explore.mjs';

const poi = (id, rating, photos = 1) => ({ id, name: `店${id}`, type: '餐饮服务;中餐厅;粤菜馆', location: '118.1,24.4', cityname: '厦门市', adname: '思明区',
  biz_ext: { rating: rating ?? [], cost: '68.00' }, photos: Array.from({ length: photos }, (_, i) => ({ url: `http://store.is.autonavi.com/showpic/${id}${i}` })) });

test('a POI becomes a card: last category, numbers parsed, photos on https', () => {
  const card = normalizePoi(poi('a', '4.6'));
  assert.equal(card.category, '粤菜馆'); assert.equal(card.rating, 4.6); assert.equal(card.cost, 68);
  assert.ok(card.photos[0].startsWith('https://')); assert.equal(card.district, '思明区');
  assert.equal(normalizePoi(poi('b', null)).rating, null);
});

test('places with photos and higher ratings come first, and a repeat page is served from cache', async () => {
  let calls = 0;
  const fetcher = async (endpoint, params) => { calls++; assert.equal(params.extensions, 'all'); return { count: '45', pois: [poi('x', '3.9'), poi('y', '4.8'), poi('z', '5.0', 0)] }; };
  const first = await exploreCity(fetcher, { city: '厦门', kind: 'food' }, undefined, 1000);
  assert.deepEqual(first.places.map(p => p.id), ['y', 'x', 'z']); assert.equal(first.more, true);
  await exploreCity(fetcher, { city: '厦门', kind: 'food' }, undefined, 2000);
  assert.equal(calls, 1);
  await assert.rejects(exploreCity(fetcher, { city: '厦门', kind: 'nope' }), /城市和类别/);
});

test('a hotel is not a restaurant, even when Amap files its dining room under food', async () => {
  const hotel = { ...poi('h', '4.9'), type: '住宿服务;宾馆酒店;五星级宾馆|餐饮服务;中餐厅;中餐厅' };
  const result = await exploreCity(async () => ({ count: '2', pois: [hotel, poi('r', '4.5')] }), { city: '泉州', kind: 'food' });
  assert.deepEqual(result.places.map(p => p.id), ['r']);
});
