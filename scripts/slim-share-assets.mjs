// Shrinks large images in the build output (dist/client) for slow links such as a
// free cpolar tunnel. Source images in public/ are never touched; rebuilding restores
// the originals in dist. Usage: node scripts/slim-share-assets.mjs
import { readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(import.meta.dirname, '../dist/client');
const LIMIT = 200 * 1024;
// The preloaded wordmark is shown at most 255 CSS pixels wide, including on desktop.
// Keep 3x resolution with lossless alpha and color after resizing the release copy.
const wordmark = path.join(root, 'login', 'wordmark.webp');
// Canvas art is drawn at most ~200px wide, so 512px stays sharp on retina screens.
// Sprite sheets (several images in one file) keep 1024px so each cell stays sharp.
const maxWidth = file => (/motifs|sprite/i.test(file) ? 1024 : /illustrations/.test(file) ? 512 : 1280);

async function* files(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (/\.(png|webp|jpe?g)$/i.test(entry.name)) yield full;
  }
}

let before = 0, after = 0, count = 0;
for await (const file of files(root)) {
  const { size } = await stat(file);
  const isWordmark = file === wordmark;
  if (size <= LIMIT && !isWordmark) continue;
  const image = sharp(file).resize({ width: isWordmark ? 768 : maxWidth(file), withoutEnlargement: true });
  const ext = path.extname(file).toLowerCase();
  const output = await (ext === '.png' ? image.png({ palette: true, quality: 85, effort: 8, compressionLevel: 9 })
    : ext === '.webp' ? image.webp(isWordmark ? { lossless: true } : { quality: 78 }) : image.jpeg({ quality: 80, mozjpeg: true })).toBuffer();
  if (output.length >= size) continue;
  await writeFile(file, output);
  before += size; after += output.length; count++;
}
console.log(`压缩了 ${count} 张图片：${(before / 1048576).toFixed(1)}MB → ${(after / 1048576).toFixed(1)}MB`);
