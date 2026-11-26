import path from 'node:path';
import { readFile } from 'node:fs/promises';

const PHOTO_PATH_RE = /^[a-z0-9-]+\/[a-z0-9-]+\.webp$/;
const BASE_URL_PREFIX = '/travel-assets/';
const MAX_CACHE = 'public, max-age=31536000, immutable';

const PHOTO_ROOT = typeof import.meta.dirname === 'string'
  ? path.resolve(import.meta.dirname, '../../data/travel-photos')
  : null;

const notFound = () => new Response('Not found', {
  status: 404,
  headers: {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  },
});

function normalizeTravelPhotoRel(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith(BASE_URL_PREFIX)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(pathname.slice(BASE_URL_PREFIX.length));
  } catch {
    return null;
  }
  return PHOTO_PATH_RE.test(decoded) ? decoded : null;
}

async function readLocalPhotoBytes(rel) {
  if (!PHOTO_ROOT) return null;
  const full = path.resolve(PHOTO_ROOT, rel);
  if (!full.startsWith(PHOTO_ROOT + path.sep)) return null;
  try {
    return await readFile(full);
  } catch {
    return null;
  }
}

async function fetchBridgePhotoBytes(rel, env, signal) {
  const base = typeof env?.TRAVEL_PHOTOS_URL === 'string' ? env.TRAVEL_PHOTOS_URL.trim() : '';
  if (!base) return null;
  try {
    const target = new URL(rel, base.endsWith('/') ? base : `${base}/`);
    const response = await fetch(target, { signal });
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

export async function serveTravelPhoto(request, env) {
  const url = new URL(request.url);
  const rel = normalizeTravelPhotoRel(url.pathname);
  if (!rel) return notFound();
  const bytes = (await readLocalPhotoBytes(rel)) ?? (await fetchBridgePhotoBytes(rel, env, request.signal));
  if (!bytes) return notFound();
  return new Response(request.method === 'HEAD' ? null : bytes, {
    status: 200,
    headers: {
      'Content-Type': 'image/webp',
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': MAX_CACHE,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
