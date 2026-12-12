import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createOverseasPlaces, overseasNameMatches, overseasPlaceMatches } from '../lib/mango/overseas-places.mjs';
import { isMapLocation, isAmapLocation } from '../packages/travel-kit/src/location.mjs';
import { routeCategory } from '../packages/travel-kit/src/editor.mjs';
import { createAmapRouteResolver } from '../packages/travel-kit/src/adapters.mjs';

const tokyo = { lat: '35.6768', lon: '139.7639', address: { country_code: 'jp' } };
const meiji = { osm_type: 'way', osm_id: 1, name: '明治神宮', namedetails: { name: '明治神宮' }, lat: '35.6748', lon: '139.6996', display_name: '明治神宮, 渋谷区, 東京都, 日本' };
const tsutaya = { osm_type: 'node', osm_id: 2, name: 'TSUTAYA', lat: '35.65', lon: '139.70', display_name: 'TSUTAYA' };

function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    const q = url.searchParams.get('q');
    return { ok: true, json: async () => routes[q] || [] };
  };
  return { fetchImpl, calls };
}
const instant = { now: (() => { let t = 0; return () => (t += 2000); })(), sleep: async () => {} };

test('an overseas city is looked up on OpenStreetMap, bounded to the city, and keeps the Chinese name', async () => {
  const { fetchImpl, calls } = fakeFetch({ 东京: [tokyo], 明治神宫: [meiji] });
  const places = createOverseasPlaces({ fetchImpl, ...instant });
  const [place] = await places.search('明治神宫', '东京', undefined, async () => false);
  assert.equal(place.name, '明治神宫');
  assert.equal(place.source, 'osm');
  assert.equal(place.crs, 'WGS-84');
  assert.equal(place.address, '明治神宮, 渋谷区, 東京都, 日本');
  assert.ok(isMapLocation(place));
  const search = calls.find(url => url.searchParams.get('q') === '明治神宫');
  assert.equal(search.searchParams.get('countrycodes'), 'jp');
});

test('a place belongs to the city named in its address even when the city name points elsewhere first', async () => {
  // 「草津」先查到滋贺的草津市；草津温泉在群马的草津町，地址里带着「草津」。
  const shiga = { lat: '35.0130', lon: '135.9600', address: { country_code: 'jp' } };
  const gunma = { osm_type: 'node', osm_id: 3, name: '草津温泉', lat: '36.6206', lon: '138.5961', display_name: '草津温泉, 草津町, 吾妻郡, 群馬県, 日本' };
  const farAway = { osm_type: 'node', osm_id: 4, name: '谷中银座', lat: '43.06', lon: '141.35', display_name: '谷中銀座, 札幌市, 北海道, 日本' };
  const { fetchImpl } = fakeFetch({ 草津: [shiga], 草津温泉: [gunma], 东京: [tokyo], 谷中银座: [farAway] });
  const places = createOverseasPlaces({ fetchImpl, ...instant });
  const [onsen] = await places.search('草津温泉', '草津', undefined, async () => false);
  assert.equal(onsen.lat, 36.6206);
  assert.deepEqual(await places.search('谷中银座', '东京', undefined, async () => false), []);
});

test('a domestic city never goes to OpenStreetMap', async () => {
  const { fetchImpl, calls } = fakeFetch({});
  const places = createOverseasPlaces({ fetchImpl, ...instant });
  assert.equal(await places.search('西湖', '杭州', undefined, async () => true), null);
  assert.equal(calls.length, 0);
});

test('a result whose name does not match stays unplaced rather than pinning the wrong spot', async () => {
  const { fetchImpl } = fakeFetch({ 东京: [tokyo], 代官山茑屋书店: [tsutaya] });
  const places = createOverseasPlaces({ fetchImpl, ...instant });
  assert.deepEqual(await places.search('代官山茑屋书店', '东京', undefined, async () => false), []);
});

test('requests to OpenStreetMap are spaced at least a second apart and repeated lookups are cached', async () => {
  const waits = [];
  let clock = 0;
  const { fetchImpl, calls } = fakeFetch({ 东京: [tokyo], 明治神宫: [meiji] });
  const places = createOverseasPlaces({ fetchImpl, now: () => clock, sleep: async ms => { waits.push(ms); clock += ms; } });
  await places.search('明治神宫', '东京', undefined, async () => false);
  await places.search('明治神宫', '东京', undefined, async () => false);
  assert.equal(calls.length, 2);
  assert.ok(waits.length === 1 && waits[0] >= 1000);
});

test('国内查询也按同一时限更新城市和地点，取消后不浪费下一个请求的间隔', async () => {
  let clock = 0;
  const waits = [];
  const city = { lat: '30.24', lon: '120.15' };
  const place = { ...city, name: '西湖', osm_type: 'way', osm_id: 8, display_name: '西湖, 杭州市' };
  const { fetchImpl, calls } = fakeFetch({ 杭州: [city], 西湖: [place] });
  const places = createOverseasPlaces({ fetchImpl, now: () => clock, sleep: async ms => { waits.push(ms); clock += ms; } });
  const [first, second] = await Promise.all([places.searchDomestic('西湖', '杭州'), places.searchDomestic('西湖', '杭州')]);
  assert.deepEqual(first, second);
  assert.equal(first.length, 1);
  assert.equal(calls.length, 2);
  await assert.rejects(places.searchDomestic('苏堤', '杭州', AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls.length, 2);
  assert.equal(waits.length, 1);
  clock += 24 * 3600 * 1000;
  await places.searchDomestic('西湖', '杭州');
  assert.deepEqual(calls.map(url => url.searchParams.get('q')), ['杭州', '西湖', '杭州', '西湖']);
});

test('Japanese and traditional characters match their simplified names', () => {
  assert.ok(overseasNameMatches('谷中银座', '谷中銀座'));
  assert.ok(overseasNameMatches('滨离宫恩赐庭园', '浜離宮恩賜庭園'));
  assert.ok(overseasNameMatches('目黑川', '目黒川'));
  assert.ok(!overseasNameMatches('宝川温泉', '温泉'));
  assert.ok(!overseasNameMatches('代官山茑屋书店', 'TSUTAYA'));
});

test('overseas points show on the map but are never sent to Amap for routing', async () => {
  const osm = { id: 'osm-w1', name: '明治神宫', lng: 139.6996, lat: 35.6748, source: 'osm', crs: 'WGS-84' };
  const amap = { id: 'B0', name: '西湖', lng: 120.1, lat: 30.2, source: 'amap', crs: 'GCJ-02' };
  assert.ok(isMapLocation(osm) && isMapLocation(amap));
  assert.ok(!isAmapLocation(osm) && isAmapLocation(amap));
  assert.ok(!isMapLocation({ ...osm, crs: 'GCJ-02' }));
  const from = { id: 'a', day: 0, location: osm }, to = { id: 'b', day: 0, location: { ...osm, id: 'osm-w2', lng: 139.71 } };
  assert.equal(routeCategory(from, to, 'walk'), 'road');
  let called = false;
  const resolve = createAmapRouteResolver({ fetchImpl: async () => { called = true; return { ok: true, json: async () => ({}) }; } });
  assert.equal(await resolve({ fromId: 'a', toId: 'b', mode: 'walk' }, { items: [from, to] }), null);
  assert.equal(called, false);
});

// 「地点定好位没有」只能用 travel-kit 的 isMapLocation / isAmapLocation 判断，别处再写 source/crs 比较会把国外地点漏掉。
test('no file compares a location against Amap by hand', () => {
  const roots = ['lib', 'components', 'app', 'packages/travel-kit/src'];
  const files = [];
  const walk = dir => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else if (/\.(?:m?js|tsx?)$/.test(name)) files.push(path); } };
  roots.forEach(walk);
  const pattern = /\.source\s*[!=]==?\s*['"]amap['"]|(?<!leg)\.crs\s*[!=]==?\s*['"]GCJ-02['"]/;
  const offenders = files.filter(path => !path.endsWith('travel-kit/src/location.mjs') && pattern.test(readFileSync(path, 'utf8')));
  assert.deepEqual(offenders, [], '改用 packages/travel-kit/src/location.mjs 里的 isMapLocation（能不能上地图）或 isAmapLocation（能不能用高德算路线、导航）。');
});

test('a chain store elsewhere does not stand in for the branch that was asked for', () => {
  assert.ok(!overseasPlaceMatches('代官山茑屋书店', '茑屋书店', 'TSUTAYA, 岩殿観音南戸守線, 東松山市, 埼玉県'));
  assert.ok(overseasPlaceMatches('代官山茑屋书店', '茑屋书店', '代官山 T-SITE, 猿楽町, 渋谷区, 東京都'));
  assert.ok(overseasPlaceMatches('越后汤泽温泉街', '越後湯沢', '湯沢町, 新潟県'));
});

test('a local-language name finds what the Chinese name cannot, and the card keeps the Chinese name', async () => {
  const yubatake = { osm_type: 'node', osm_id: 5, name: '湯畑', lat: '36.6223', lon: '138.5964', display_name: '湯畑, 草津町, 吾妻郡, 群馬県, 日本' };
  const kusatsu = { lat: '36.62', lon: '138.59', address: { country_code: 'jp' } };
  const { fetchImpl, calls } = fakeFetch({ 草津: [kusatsu], 湯畑: [yubatake] });
  const places = createOverseasPlaces({ fetchImpl, ...instant });
  const [place] = await places.search('汤畑', '草津', undefined, async () => false, '湯畑');
  assert.equal(place.name, '汤畑');
  assert.equal(calls[1].searchParams.get('q'), '湯畑');
});

test('a trailing 商店街 is dropped when the full name finds nothing', async () => {
  const yanaka = { osm_type: 'way', osm_id: 6, name: '谷中銀座', lat: '35.7276', lon: '139.7653', display_name: '谷中銀座, 台東区, 東京都, 日本' };
  const { fetchImpl } = fakeFetch({ 东京: [tokyo], 谷中银座: [yanaka] });
  const places = createOverseasPlaces({ fetchImpl, ...instant });
  const [place] = await places.search('谷中银座商店街', '东京', undefined, async () => false);
  assert.equal(place.name, '谷中银座商店街');
});
