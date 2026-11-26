#!/usr/bin/env node
// Avatars and app icons for 团团, drawn from the same shapes as components/mango/MangoBot.tsx:
//   node scripts/build-tuan-icons.mjs
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const PUB = fileURLToPath(new URL("../public/mascot/", import.meta.url));
const BODY = "#ffb21f", INK = "#3a2306", CREAM = "#fff3d6";

/** The figure, calm, in its 100×120 box. */
const figure = `
  <g fill="${BODY}">
    <rect x="30" y="84" width="9" height="22" rx="4.5"/><rect x="55" y="84" width="9" height="22" rx="4.5"/>
    <rect x="16" y="22" width="64" height="68" rx="16" transform="rotate(-4 48 56)"/>
  </g>
  <g fill="none" stroke="${BODY}" stroke-width="7.5" stroke-linecap="round"><path d="M20 62 L9 72"/><path d="M77 58 L89 47"/></g>
  <g fill="${INK}"><ellipse cx="38" cy="48" rx="4.2" ry="6.2"/><ellipse cx="57" cy="46.5" rx="4.2" ry="6.2"/></g>
  <path d="M41 61 Q47.5 66.5 54 60" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`;

/** On a cream square, the figure large and centred a little high, its feet just inside the bottom. */
const square = (size, round) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 120 120">
  ${round ? `<circle cx="60" cy="60" r="60" fill="${CREAM}"/>` : `<rect width="120" height="120" fill="${CREAM}"/>`}
  <g transform="translate(12 4)">${figure}</g></svg>`);

for (const size of [64, 128]) await sharp(square(size, false)).png().toFile(`${PUB}tuan-avatar-${size}.png`);
await sharp(square(180, false)).png().toFile(`${PUB}tuan-avatar-180.png`);
await sharp(square(64, true)).png().toFile(`${PUB}tuan-icon.png`);
console.log("团团 icons written to public/mascot");
