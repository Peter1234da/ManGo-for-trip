#!/usr/bin/env node
// Builds 团团's runtime assets from the artwork in design/tuantuan/source. Run it again if the artwork changes:
//   node scripts/build-tuantuan-assets.mjs
//
//   public/mascot/tuantuan-{800,320}.webp   the figure, cut out, with the face painted away (the face is live SVG)
//   public/mascot/tuantuan-avatar-*.png     the figure on a cream square, for discs and stickers
//   public/splash/wordmark.webp             the wordmark in white
//   public/splash/sauce.webp                the mango sauce behind the opening screen, its top cut to one of its own drip edges
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const SRC = fileURLToPath(new URL("../design/tuantuan/source/", import.meta.url));
const PUB = fileURLToPath(new URL("../public/", import.meta.url));

/* ---------- the figure ---------- */

// The big 团团 on the character sheet, in sheet pixels.
const CROP = { left: 0, top: 140, width: 840, height: 920 };
// Below this line the ground shadow is too close to the mochi in colour for keying to tell them apart, so the outline
// of the feet and the underside of the body is traced by hand instead.
const KEY_FLOOR = 972;
const UNDERSIDE = [
  [214, 972], [211, 985], [214, 998], [222, 1012], [235, 1024], [250, 1030], [268, 1033], [285, 1031], [300, 1026], [311, 1017], [321, 1004], [329, 991], [336, 978],
  [360, 981], [390, 983], [420, 982], [450, 981],
  [458, 1000], [468, 1016], [485, 1027], [505, 1032], [525, 1032], [545, 1027], [560, 1015], [568, 1000], [574, 985], [574, 972],
];
// The top of the mochi is as pale as the background, so that stretch of the outline is traced too (from the blue
// channel, where it still shows), as x → y.
const PALE_RIM = [[100, 368], [120, 338], [140, 312], [160, 292], [180, 274], [200, 256], [220, 240], [240, 223], [260, 210], [280, 201], [300, 194], [320, 189], [340, 184], [352, 181]];
const rimAt = x => {
  for (let k = 1; k < PALE_RIM.length; k++) if (x <= PALE_RIM[k][0]) {
    const [x0, y0] = PALE_RIM[k - 1], [x1, y1] = PALE_RIM[k], t = (x - x0) / (x1 - x0);
    return y0 + (y1 - y0) * t;
  }
  return PALE_RIM.at(-1)[1];
};
// Where the figure sits in its 800×960 box: x − 8, y − 81, so the feet stand on the box's floor (see FACE in MangoBot.tsx).
const TO_BOX = { x: -8, y: -81 };

const { data: sheet, info } = await sharp(`${SRC}tuantuan-sheet.webp`).removeAlpha().extract(CROP).raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const at = (x, y) => (y * W + x) * 3;
const toCrop = (x, y) => [x - CROP.left, y - CROP.top];

/** Flood from the crop's edge through anything close to the sheet's pale background. */
function keyedMask() {
  const BG = [251, 241, 236], LIMIT = 9;
  const outside = new Uint8Array(W * H), stack = [];
  const floor = KEY_FLOOR - CROP.top;
  const near = i => {
    const r = sheet[i] - BG[0], g = sheet[i + 1] - BG[1], b = sheet[i + 2] - BG[2];
    // Blue falls first on the mochi and the mango, and hardly at all on the background.
    return Math.abs(r) + Math.abs(g) + 1.6 * Math.abs(b) < LIMIT * 2.2;
  };
  const push = (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H && !outside[y * W + x] && (y >= floor || near(at(x, y)))) { outside[y * W + x] = 1; stack.push(x, y); } };
  for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); }
  for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
  while (stack.length) { const y = stack.pop(), x = stack.pop(); push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1); }
  return outside;
}

async function figureMask() {
  const outside = keyedMask();
  const points = UNDERSIDE.map(([x, y]) => toCrop(x, y).join(",")).join(" ");
  const under = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><polygon points="${points}" fill="#fff"/></svg>`)).greyscale().raw().toBuffer();
  const channels = under.length / (W * H);
  const mask = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, sheetX = x + CROP.left, sheetY = y + CROP.top;
    let inside = outside[i] ? 0 : 255;
    if (sheetY < 400 && sheetX >= PALE_RIM[0][0] && sheetX <= PALE_RIM.at(-1)[0]) inside = sheetY >= rimAt(sheetX) ? 255 : 0;
    // The ground shadow reaches a little above the key's floor on both sides of the feet.
    if ((sheetY >= 945 && sheetX < 206) || (sheetY >= 955 && sheetX < 212) || (sheetY >= 958 && sheetX > 590)) inside = 0;
    mask[i] = Math.max(inside, under[i * channels]);
  }
  const { data: blurred, info: blur } = await sharp(mask, { raw: { width: W, height: H, channels: 1 } }).blur(1.2).raw().toBuffer({ resolveWithObject: true });
  // Pulling the threshold above the midpoint moves the edge about a pixel inward, past the pale fringe.
  const alpha = Buffer.alloc(W * H);
  for (let i = 0; i < W * H; i++) { const v = blurred[i * blur.channels] / 255, s = Math.min(1, Math.max(0, (v - 0.52) / 0.42)); alpha[i] = Math.round(255 * s * s * (3 - 2 * s)); }
  return alpha;
}

/** Bleed the colour of the solid interior outward over the edge, so no background survives in the half-transparent rim. */
function defringe(rgb, alpha, reach = 7) {
  const known = new Uint8Array(W * H), out = Buffer.from(rgb);
  for (let i = 0; i < W * H; i++) known[i] = alpha[i] === 255 ? 1 : 0;
  // Don't trust the outermost solid pixels either.
  for (let pass = 0; pass < 3; pass++) {
    const copy = known.slice();
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (copy[i] && !(copy[i - 1] && copy[i + 1] && copy[i - W] && copy[i + W])) known[i] = 0; }
  }
  for (let pass = 0; pass < reach; pass++) {
    const copy = known.slice(), add = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x; if (copy[i]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (const j of [i - 1, i + 1, i - W, i + W, i - W - 1, i - W + 1, i + W - 1, i + W + 1]) if (copy[j]) { r += out[j * 3]; g += out[j * 3 + 1]; b += out[j * 3 + 2]; n++; }
      if (n) add.push(i, r / n, g / n, b / n);
    }
    for (let k = 0; k < add.length; k += 4) { const i = add[k]; out[i * 3] = add[k + 1]; out[i * 3 + 1] = add[k + 2]; out[i * 3 + 2] = add[k + 3]; known[i] = 1; }
  }
  return out;
}

// Eyes and mouth, in sheet pixels. The mouth is sampled along its curve.
const FACE_MARKS = [
  { x: 362, y: 530.7, r: 32 }, { x: 612.7, y: 473.3, r: 30 },
  ...Array.from({ length: 13 }, (_, k) => {
    const t = k / 12, u = 1 - t;
    return { x: u * u * u * 456.7 + 3 * u * u * t * 480 + 3 * u * t * t * 525 + t * t * t * 540.7, y: u * u * u * 543.3 + 3 * u * u * t * 556 + 3 * u * t * t * 552 + t * t * t * 511.7, r: 13 };
  }),
];
// A clean patch of mango's felt, this far above each mark, lends its grain to the repaired skin.
const GRAIN_FROM = { x: 0, y: -92 };

/** Paint the eyes and mouth away: a membrane stretched over the hole from its rim, then the grain of nearby felt on top. */
async function eraseFace(rgb) {
  const out = Buffer.from(rgb);
  const hole = new Uint8Array(W * H);
  for (const { x, y, r } of FACE_MARKS) {
    const [cx, cy] = toCrop(x, y);
    for (let py = Math.floor(cy - r); py <= cy + r; py++) for (let px = Math.floor(cx - r); px <= cx + r; px++) if ((px - cx) ** 2 + (py - cy) ** 2 <= r * r) hole[py * W + px] = 1;
  }
  const list = []; for (let i = 0; i < W * H; i++) if (hole[i]) list.push(i);
  for (const i of list) for (let c = 0; c < 3; c++) out[i * 3 + c] = 0;
  const value = new Float32Array(rgb.length); for (let i = 0; i < rgb.length; i++) value[i] = rgb[i];
  // Start from the mean of the rim so the relaxation converges fast.
  for (let pass = 0; pass < 900; pass++) for (const i of list) for (let c = 0; c < 3; c++) {
    const v = (value[(i - 1) * 3 + c] + value[(i + 1) * 3 + c] + value[(i - W) * 3 + c] + value[(i + W) * 3 + c]) / 4;
    value[i * 3 + c] += 1.7 * (v - value[i * 3 + c]);
  }
  const smooth = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).blur(3).raw().toBuffer();
  const lent = GRAIN_FROM.y * W + GRAIN_FROM.x;
  for (const i of list) for (let c = 0; c < 3; c++) {
    const j = i + lent;
    const grain = rgb[j * 3 + c] - smooth[j * 3 + c];
    out[i * 3 + c] = Math.max(0, Math.min(255, value[i * 3 + c] + grain));
  }
  return out;
}

const alpha = await figureMask();
const clean = defringe(sheet, alpha);
const faceless = await eraseFace(clean);

const rgba = (rgb, a) => { const out = Buffer.alloc(W * H * 4); for (let i = 0; i < W * H; i++) { out[i * 4] = rgb[i * 3]; out[i * 4 + 1] = rgb[i * 3 + 1]; out[i * 4 + 2] = rgb[i * 3 + 2]; out[i * 4 + 3] = a[i]; } return out; };

/** The figure in its 800×960 box, 1:1 with the artwork. */
const boxed = async rgb => {
  const left = Math.max(0, -(CROP.left + TO_BOX.x)), top = Math.max(0, -(CROP.top + TO_BOX.y));
  const atX = Math.max(0, CROP.left + TO_BOX.x), atY = Math.max(0, CROP.top + TO_BOX.y);
  const layer = await sharp(rgba(rgb, alpha), { raw: { width: W, height: H, channels: 4 } })
    .extract({ left, top, width: Math.min(800 - atX, W - left), height: Math.min(960 - atY, H - top) }).png().toBuffer();
  return sharp({ create: { width: 800, height: 960, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: layer, left: atX, top: atY }]).png().toBuffer();
};

const boxFaceless = await boxed(faceless), boxFaced = await boxed(clean);
await mkdir(`${PUB}mascot`, { recursive: true });
await mkdir(`${PUB}splash`, { recursive: true });
await sharp(boxFaceless).webp({ quality: 88, alphaQuality: 92, effort: 6 }).toFile(`${PUB}mascot/tuantuan-800.webp`);
await sharp(boxFaceless).resize(320, 384, { kernel: "lanczos3" }).webp({ quality: 86, alphaQuality: 92, effort: 6 }).toFile(`${PUB}mascot/tuantuan-320.webp`);

/* ---------- squares: avatars and the app icon ---------- */

/** The figure, face and all, large on a soft cream ground and cropped at the feet, as on the sheet's icon. */
async function square(size, ground, cover) {
  const width = Math.round(size * cover);
  const figure = await sharp(boxFaced).resize(width, null, { kernel: "lanczos3" }).png().toBuffer();
  const { height } = await sharp(figure).metadata();
  const left = Math.round((size - width) / 2);
  const top = Math.round(size * 0.06 - height * 0.05);
  const fit = await sharp(figure).extract({ left: 0, top: 0, width, height: Math.min(height, size - top) }).toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: ground } }).composite([{ input: fit, left, top }]).png({ compressionLevel: 9 });
}
const CREAM = { r: 252, g: 233, b: 208, alpha: 1 };
await (await square(64, CREAM, 0.98)).toFile(`${PUB}mascot/tuantuan-avatar-64.png`);
await (await square(128, CREAM, 0.98)).toFile(`${PUB}mascot/tuantuan-avatar-128.png`);

/* ---------- the wordmark, in white ---------- */

{
  // The artwork already has a true alpha channel, so white ink is only a matter of replacing the colour.
  const { data, info: mark } = await sharp(`${SRC}wordmark.webp`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) { data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; }
  const white = await sharp(data, { raw: { width: mark.width, height: mark.height, channels: 4 } }).png().toBuffer();
  await sharp(white).trim({ background: { r: 255, g: 255, b: 255, alpha: 0 }, threshold: 1 }).resize(1000, null, { kernel: "lanczos3" }).webp({ quality: 90, alphaQuality: 95, effort: 6 }).toFile(`${PUB}splash/wordmark.webp`);
}

/* ---------- the sauce ---------- */

// The lower of the artwork's two drip edges, read off the art (x → y). The sheet's straight top is cut to this same
// shape, so as it slides off the screen its trailing edge is one more of its own drips and not a straight line.
const DRIP = [[-60, 1190], [0, 1250], [50, 1290], [100, 1322], [170, 1335], [230, 1322], [290, 1318], [340, 1340], [400, 1395], [450, 1418], [500, 1400], [540, 1360], [590, 1280], [640, 1240], [700, 1225], [758, 1218], [820, 1214]];
const DRIP_TOP = 1214;
const dripAt = x => {
  // Catmull-Rom through the points read off the art, so the cut is as smooth as the drip it copies.
  let k = 1; while (k < DRIP.length - 2 && x > DRIP[k + 1][0]) k++;
  const [x1, y1] = DRIP[k], [x2, y2] = DRIP[k + 1], y0 = DRIP[k - 1][1], y3 = DRIP[k + 2][1], t = (x - x1) / (x2 - x1);
  return 0.5 * (2 * y1 + (y2 - y0) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t * t + (3 * y1 - y0 - 3 * y2 + y3) * t * t * t) - DRIP_TOP;
};
{
  const { data, info: art } = await sharp(`${SRC}sauce.webp`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  for (let y = 0; y < art.height; y++) for (let x = 0; x < art.width; x++) {
    const i = (y * art.width + x) * 4;
    const slope = (dripAt(x + 1) - dripAt(x - 1)) / 2;
    const d = (y - dripAt(x)) / Math.hypot(1, slope); // distance from the cut, in art pixels; positive is sauce
    if (d > 70) continue;
    // Drawn as the art draws its own drips: a thin wet highlight at the lip, a deeper band behind it, a soft shadow beyond.
    const sheen = smooth(3, 9, d) * (1 - smooth(9, 24, d)), lip = 1 - smooth(9, 66, d);
    let r = data[i], g = data[i + 1], b = data[i + 2];
    r = mix(r, r * 0.99, lip * 0.5); g = mix(g, g * 0.86, lip * 0.5); b = mix(b, b * 0.66, lip * 0.5);
    r = mix(r, 255, sheen * 0.5); g = mix(g, 241, sheen * 0.5); b = mix(b, 176, sheen * 0.5);
    const solid = smooth(-1.5, 1.5, d), cast = smooth(-40, 0, d) * 0.14 * (1 - solid), a = solid + cast;
    data[i] = mix(150, r, solid / (a || 1)); data[i + 1] = mix(84, g, solid / (a || 1)); data[i + 2] = mix(8, b, solid / (a || 1));
    data[i + 3] = Math.round(255 * a);
  }
  await sharp(data, { raw: { width: art.width, height: art.height, channels: 4 } }).webp({ quality: 88, alphaQuality: 90, effort: 6, smartSubsample: true }).toFile(`${PUB}splash/sauce.webp`);
}

// The startup uses the untouched sauce and the exact white lettering from the fifth user reference.
await import("./build-startup-brand.mjs");
console.log("团团 assets written to public/mascot and public/splash");
