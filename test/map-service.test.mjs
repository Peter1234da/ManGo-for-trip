import assert from 'node:assert/strict';
import test from 'node:test';
import { createMapService } from '../lib/mango/map-service.mjs';

function harness(codes = []) {
  let time = 0;
  const calls = [], charged = [], fallbacks = [];
  const env = { AMAP_SERVICE_KEY: 'test', DB: { prepare() {
    return { bind: (key) => ({
      all: async () => ({ results: [] }),
      first: async () => { charged.push(key); return { count: 1 }; },
    }) };
  } } };
  const client = createMapService({
    now: () => time,
    sleep: async ms => { time += ms; await new Promise(resolve => setImmediate(resolve)); },
    fetchImpl: async url => {
      const query = url.searchParams.get('keywords');
      calls.push({ path: url.pathname, at: time, query });
      if (url.pathname === '/v3/config/district') return Response.json({ status: '1', districts: [{ name: query + '市', level: 'city' }] });
      if (url.pathname !== '/v3/place/text') return Response.json({ status: '1', route: {} });
      const code = codes.shift();
      return Response.json(code ? { status: '0', info: '额度检查', infocode: code } :
        { status: '1', pois: [{ id: 'verified', name: query, cityname: '杭州', location: '120,30' }] });
    },
    overseas: {
      search: async () => null,
      searchDomestic: async (query, city) => { fallbacks.push(query); return [{ id: 'local-' + query, name: query, city }]; },
    },
  });
  return { env, ...client, calls, charged, fallbacks };
}

test('额度耗尽后同趟排队中的地点不再请求高德，限额仍逐条计数，路线和其他行程独立', async () => {
  for (const code of ['10044', '10003']) {
    const { env, placeSearch, amap, calls, charged, fallbacks } = harness([code]);
    const { find } = placeSearch(env, 'alice', 5);
    const names = ['西湖', '龙井村', '三潭印月', '苏堤', '花港观鱼'];
    const results = await Promise.all(names.map(name => find(name, '杭州')));
    assert.deepEqual(results.map(rows => rows[0].name), names);
    assert.deepEqual(fallbacks.sort(), names.slice().sort());
    assert.equal(calls.length, 1);
    assert.equal(charged.filter(k => k === 'map:minute:alice').length, 5);
    assert.ok((await amap(env, 'alice', '/v5/direction/walking', {})).route);
    assert.equal((await placeSearch(env, 'alice', 5).find('西湖', '杭州'))[0].id, 'verified');
    assert.equal((await placeSearch(env, 'bob', 5).find('苏堤', '杭州'))[0].id, 'verified');
    assert.equal(calls.length, 4);
    for (let i = 1; i < calls.length; i++) assert.ok(calls[i].at - calls[i-1].at >= 600);
  }
});

test('高德编号限定的模板不接收替代编号，普通查询也不能把别的错误当成额度用完', async () => {
  const { env, placeSearch, calls, fallbacks } = harness(['10044', '10001', '10021']);
  const batch = placeSearch(env, 'alice', 8);
  await assert.rejects(batch.findInAmap('丽江古城', '丽江'), /10044/);
  await assert.rejects(batch.findInAmap('黑龙潭公园', '丽江'), /10044/);
  await assert.rejects(batch.find('苏堤', ''), /10044/);
  assert.equal(calls.length, 1);
  const { find } = placeSearch(env, 'alice', 5);
  await assert.rejects(find('西湖', '杭州'), /10001/);
  assert.equal((await find('西湖', '杭州'))[0].id, 'verified');
  assert.equal(calls.length, 4);
  assert.deepEqual(fallbacks, []);
});

test('本地已核准地点不触发外部服务，取消的搜索也不能消耗额度', async () => {
  const { env, placeSearch, calls, charged } = harness();
  const { find } = placeSearch(env, 'alice', 5);
  env.DB.prepare = () => ({ bind: () => ({ all: async () => ({ results: [
    { name: '西湖', city: '杭州', lng: 120, lat: 30, amap_poi_id: 'existing' },
  ] }) }) });
  assert.equal((await find('西湖', '杭州'))[0].id, 'existing');
  await assert.rejects(find('西湖', '杭州', AbortSignal.abort()), { name: 'AbortError' });
  assert.deepEqual(calls, []);
  assert.deepEqual(charged, []);
});
