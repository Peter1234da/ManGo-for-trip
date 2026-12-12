import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { renderOfflineContent } from '../components/mango/travel/offline-view.mjs';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const origin = 'https://test.example';
const assets = ['/offline.html', '/offline.css', '/offline.js', '/offline-view.mjs'];

function runtime(target) {
  const events = {}, saved = new Map(), versions = new Set();
  const cache = { put: async (key, response) => saved.set(key, response), match: async key => saved.get(key) };
  const fetch = async path => {
    const page = path === '/offline.html';
    const mime = page ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript';
    // The public copy of the renderer is generated at build time.
    const file = path === '/offline-view.mjs' ? 'components/mango/travel' + path : 'public' + path;
    const data = new Response(source(file), { headers: { 'Content-Type': mime } });
    Object.defineProperties(data, { url: { value: page ? target : origin + path }, redirected: { value: page && target !== origin + path } });
    return data;
  };
  const self = { location: { origin }, addEventListener(name, handler) { events[name] = handler; }, skipWaiting: async () => {} };
  runInNewContext(source('public/mango-offline-sw.js'), {
    self, fetch, Response, URL, caches: { open: async name => { versions.add(name); return cache; } },
  });
  return { saved, versions,
    install() { let task; events.install({ waitUntil: p => { task = p; } }); return task; },
    get(path, method = 'GET') {
      let result;
      events.fetch({ request: { method, url: new URL(path, origin).href }, respondWith: p => { result = p; } });
      return result;
    },
  };
}

test('分享版的无扩展名地址和开发版共用离线页，仅缓存阅读器公开文件', async () => {
  for (const landing of ['/offline', '/offline.html']) {
    const reader = runtime(origin + landing);
    await reader.install();
    const client = source('components/mango/travel/offline.ts');
    assert.deepEqual([...reader.versions], [client.match(/mango-offline-shell-v\d+/)[0]]);
    assert.deepEqual([...reader.saved.keys()], assets);
    for (const path of assets) assert.ok(client.includes("'" + path + "'"));
    for (const url of ['/offline.html#trip=abc', '/offline#trip=abc']) {
      const page = await reader.get(url);
      assert.equal(page.redirected, false);
      assert.match(await page.clone().text(), /离线行程/);
    }
    for (const url of ['/api/session', '/login', '/today', '/offline/other', 'https://elsewhere.example/offline']) assert.equal(reader.get(url), undefined);
    assert.equal(reader.get('/offline', 'POST'), undefined);
    assert.match(source('public/offline.js'), /\/login\?return_to=\/today/);
  }
});

test('离线保存和下载保留调整后的时间、名称与说明，旧副本只显示一次时段', () => {
  const html = renderOfflineContent({ dayCount: 1, items: [
    { day: 0, name: '龙井村', cityName: '杭州', period: 0, time: '11:56 坐在茶园边看看<山景>。' },
    { day: 0, name: '散步', period: 1, time: '下午' },
    { day: 0, name: '晚餐', period: 2, time: '找家小馆子吃饭。' },
  ] });
  assert.match(html, /11:56 · 杭州<\/div><h3>龙井村<\/h3><p>坐在茶园边看看&lt;山景&gt;。<\/p>/);
  assert.equal(html.match(/下午/g)?.length, 1);
  assert.match(html, /傍晚<\/div><h3>晚餐<\/h3><p>找家小馆子吃饭。/);
  assert.doesNotMatch(html, /<山景>/);
});

test('离线阅读器不能把登录页、其他站点或非静态响应当作阅读器缓存', async () => {
  for (const target of [origin + '/login', 'https://elsewhere.example/offline', origin + '/offline?account=1']) {
    const reader = runtime(target);
    await assert.rejects(reader.install(), /Offline shell not available/);
    assert.equal(reader.saved.size, 0);
  }
});
