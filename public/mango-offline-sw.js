const CACHE = 'mango-offline-shell-v5';
const SHELL = ['/offline.html', '/offline.css', '/offline.js', '/offline-view.mjs'];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const path of SHELL) {
      const response = await fetch(path, {cache:'reload', credentials:'omit'});
      const contentType = response.headers.get('content-type') || '';
      const expected = path.endsWith('.html') ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'javascript';
      if (!response.ok || new URL(response.url).pathname !== path || !contentType.includes(expected)) throw new Error('Offline shell not available');
      await cache.put(path,response);
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('mango-offline-shell-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
    // Refresh open readers when their static renderer or status labels change.
    for (const client of await self.clients.matchAll({type:'window'})) {
      if (new URL(client.url).pathname === '/offline.html') { try { await client.navigate(client.url); } catch { /* A closing reader does not block the update. */ } }
    }
  })());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  // Only the explicit, static offline reader is cached. App pages, API responses,
  // auth traffic, map tiles and third-party requests continue normally.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !SHELL.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cached = await (await caches.open(CACHE)).match(url.pathname);
    return cached || fetch(event.request);
  })());
});
