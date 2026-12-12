const CACHE = 'mango-offline-shell-v6';
const SHELL = ['/offline.html', '/offline.css', '/offline.js', '/offline-view.mjs'];
// The share server canonicalizes /offline.html to /offline. Both addresses
// refer to the same public, static reader and share one cache entry.
const shellPath = pathname => pathname === '/offline' ? '/offline.html' : pathname;
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const path of SHELL) {
      const response = await fetch(path, {cache:'reload', credentials:'omit'});
      const contentType = response.headers.get('content-type') || '';
      const expected = path.endsWith('.html') ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'javascript';
      const target = new URL(response.url);
      if (!response.ok || target.origin !== self.location.origin || target.search ||
          shellPath(target.pathname) !== path || !contentType.includes(expected)) throw new Error('Offline shell not available');
      // A navigation cannot consume a redirected response from the cache.
      const file = response.redirected ? new Response(response.body, { headers: { 'Content-Type': contentType } }) : response;
      await cache.put(path, file);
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
      if (shellPath(new URL(client.url).pathname) === '/offline.html') { try { await client.navigate(client.url); } catch { /* A closing reader does not block the update. */ } }
    }
  })());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const path = shellPath(url.pathname);
  // Only the explicit, static offline reader is cached. App pages, API responses,
  // auth traffic, map tiles and third-party requests continue normally.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !SHELL.includes(path)) return;
  event.respondWith((async () => {
    const cached = await (await caches.open(CACHE)).match(path);
    return cached || fetch(event.request);
  })());
});
