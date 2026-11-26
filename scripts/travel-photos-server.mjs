import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const PHOTO_PATH_RE = /^\/([a-z0-9-]+\/[a-z0-9-]+\.webp)$/;
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/travel-photos');

/** Read-only loopback HTTP bridge so workerd runtimes (dev / wrangler) can serve data/travel-photos on demand. */
export async function startTravelPhotosServer({ root = DEFAULT_ROOT } = {}) {
  const resolvedRoot = path.resolve(root);
  const server = http.createServer(async (req, res) => {
    if (!['GET', 'HEAD'].includes(req.method || '')) {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Method not allowed');
      return;
    }
    const urlPath = String(req.url || '/').split('?')[0];
    const match = PHOTO_PATH_RE.exec(urlPath);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
      return;
    }
    const full = path.resolve(resolvedRoot, match[1]);
    if (!full.startsWith(resolvedRoot + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Forbidden');
      return;
    }
    try {
      const bytes = await readFile(full);
      res.writeHead(200, {
        'Content-Type': 'image/webp',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  };
}
