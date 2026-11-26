#!/usr/bin/env node
// Keep the user's fifth reference unchanged. Extract the white ink at build time,
// then ship a transparent PNG so the browser never filters the orange source image.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const source = new URL("../design/tuantuan/source/", import.meta.url);
const output = new URL("../public/splash/", import.meta.url);
await mkdir(output, { recursive: true });
const reference = await readFile(new URL("wordmark-white-reference.png", source));
const wordmark = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="984" height="234" viewBox="176 119 328 78">
  <title>ManGo!</title>
  <defs>
    <filter id="white-ink" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1.25 0 -0.25"/>
    </filter>
  </defs>
  <image width="676" height="304" filter="url(#white-ink)" xlink:href="data:image/png;base64,${reference.toString("base64")}"/>
</svg>\n`;
await writeFile(new URL("wordmark-white.svg", output), wordmark);
// The cutoff removes the reference background's low-blue noise while retaining
// antialiased letter edges. Render at 3x the original viewBox for crisp scaling.
await sharp(Buffer.from(wordmark)).png().toFile(fileURLToPath(new URL("wordmark-white-clean.png", output)));
await copyFile(new URL("sauce.webp", source), new URL("mango-flow.webp", output));
console.log("Startup wordmark and original mango background written to public/splash");
