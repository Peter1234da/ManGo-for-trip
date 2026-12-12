import test from 'node:test';
import assert from 'node:assert/strict';
import { findKnownPlaces, knownPlaceScore } from '../lib/mango/known-places.mjs';
import { createOverseasPlaces, wgs84ToGcj02 } from '../lib/mango/overseas-places.mjs';
import { isAmapLocation } from '../packages/travel-kit/src/location.mjs';

const rows = [
  { id: 'cn-1', name: '故宫博物院', aliases: '["故宫"]', city: '北京', adcode: '110101', district: '东城区', lng: 116.397, lat: 39.918, amap_poi_id: 'B000A8UIN8' },
  { id: 'cn-2', name: '湖北省武汉市东湖景区', aliases: '[]', city: '武汉', adcode: '', district: '', lng: 114.405, lat: 30.588, amap_poi_id: 'B0FFFEDL1O' },
  { id: 'cn-3', name: '东湖海洋世界', aliases: '[]', city: '武汉', adcode: '', district: '', lng: 114.4, lat: 30.6, amap_poi_id: 'B0X' },
];
const fakeDb = { prepare: () => ({ bind: (city) => ({ all: async () => ({ results: rows.filter(r => r.city === city) }) }) }) };

test('a place already pinned in the knowledge base is found without asking Amap', async () => {
  const [palace] = await findKnownPlaces(fakeDb, '故宫', '北京市');
  assert.equal(palace.name, '故宫博物院');
  assert.ok(isAmapLocation(palace));
  const [lake] = await findKnownPlaces(fakeDb, '东湖', '武汉');
  assert.equal(lake.name, '湖北省武汉市东湖景区');
});

test('广州、惠州等市名的州不能被当成行政区后缀去掉', async () => {
  const seen = [];
  const capture = { prepare: () => ({ bind: city => ({ all: async () => { seen.push(city); return { results: [] }; } }) }) };
  for (const name of ['广州','惠州市','杭州','泉州','大理自治州']) await findKnownPlaces(capture, '古城', name);
  assert.deepEqual(seen, ['广州','惠州','杭州','泉州','大理']);
  assert.equal(knownPlaceScore('西湖', '杭州市西湖景区', [], '杭州'), 2);
});

test('a short name does not grab a longer, different place', () => {
  assert.equal(knownPlaceScore('东湖', '东湖海洋世界', [], '武汉'), 0);
  assert.equal(knownPlaceScore('老码头火锅', '故宫博物院', ['故宫'], '北京'), 0);
});

test('OpenStreetMap points in China are shifted onto the Amap grid', () => {
  const [lng, lat] = wgs84ToGcj02(116.3912, 39.9075);
  assert.ok(Math.abs(lng - 116.3974) < 0.001 && Math.abs(lat - 39.9089) < 0.001);
});

test('when Amap search is out of quota, a domestic place still lands on the map', async () => {
  const center = { lat: '29.56', lon: '106.55' };
  const hongya = { osm_type: 'way', osm_id: 9, name: '洪崖洞', lat: '29.5649', lon: '106.5755', display_name: '洪崖洞, 渝中区, 重庆市, 中国' };
  const fetchImpl = async url => ({ ok: true, json: async () => (url.searchParams.get('q') === '重庆' ? [center] : [hongya]) });
  const places = createOverseasPlaces({ fetchImpl, now: (() => { let t = 0; return () => (t += 2000); })(), sleep: async () => {} });
  const [place] = await places.searchDomestic('洪崖洞', '重庆');
  assert.equal(place.name, '洪崖洞');
  assert.ok(isAmapLocation(place));
  assert.ok(place.lng > 106.5755);
});
