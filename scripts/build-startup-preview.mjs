// A self-contained motion preview using the app's current CSS, artwork, mascot and timings.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFile(resolve(root, path), 'utf8');
const dataUrl = async (path, mime) => `data:${mime};base64,${(await readFile(resolve(root, path))).toString('base64')}`;
function componentModule(source, filename, overrides = {}) {
  const compiled = ts.transpileModule(source, { fileName: filename, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const compiledModule = { exports: {} };
  new Function('module', 'exports', 'require', compiled)(compiledModule, compiledModule.exports, id => overrides[id] || require(id));
  return compiledModule.exports;
}

const [template, tokens, components, screens, splash, login, botSource, icons] = await Promise.all([
  read('design/tuantuan/startup-motion.template.html'), read('design/mango-design-system/tokens/tokens.css'),
  read('design/mango-design-system/components/mango-ui.css'), read('components/mango/mango.css'),
  read('components/mango/screens/SplashScreen.tsx'), read('components/mango/screens/LoginScreen.tsx'),
  read('components/mango/MangoBot.tsx'), read('components/mango/Icon.tsx'),
]);
const { MangoBot } = componentModule(botSource, 'MangoBot.tsx', { './motion': { reducedMotion: () => false } });
const iconPaths = componentModule(await read('components/mango/icon-paths.ts'), 'icon-paths.ts');
const { Icon } = componentModule(icons, 'Icon.tsx', { './icon-paths': iconPaths });
const marks = componentModule(`${login.slice(login.indexOf('function WeChatMark()'), login.indexOf('const spaced'))}\nexport { WeChatMark, AppleMark, MailMark };`, 'marks.tsx');
const iconUrl = Component => {
  const svg = renderToStaticMarkup(React.createElement(Component)).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replaceAll('currentColor', '#0a0a0a').replaceAll('var(--mg-surface)', '#ffffff');
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
};
const mascotImage = await dataUrl('public/mascot/tuantuan-320.webp', 'image/webp');
let mascot = renderToStaticMarkup(React.createElement(MangoBot, { size: 168 }));
mascot = mascot.replace(/<link\b[^>]*>/g, '').replace(/ srcSet="[^"]*"/g, '').replaceAll('/mascot/tuantuan-800.webp', mascotImage);
const background = await dataUrl('public/splash/mango-flow.webp', 'image/webp');
const css = `${tokens}\n${components}\n${screens}`
  .replaceAll(':root', '#mango-startup-motion')
  .replace(/([\d.]+)dvh/g, (_, value) => `calc(var(--preview-height) * ${Number(value) / 100})`)
  .replace(/([\d.]+)vw/g, (_, value) => `calc(var(--preview-width) * ${Number(value) / 100})`)
  .replaceAll('/splash/mango-flow.webp', background);
const bands = [0, 1, 2, 3].flatMap(i => ['top', 'bottom'].map(side => `<i class="mg-band mg-band--${side} mg-band--${i}" style="--i:${i}"></i>`)).join('');
const replacements = {
  __PRODUCT_CSS__: css,
  __MASCOT__: mascot,
  __BANDS__: bands,
  __EDGE__: splash.match(/<path d="([^"]+)"/)[1],
  __WORDMARK__: await dataUrl('public/splash/wordmark-white-clean.png', 'image/png'),
  __WECHAT__: iconUrl(marks.WeChatMark),
  __APPLE__: iconUrl(marks.AppleMark),
  __MAIL__: iconUrl(marks.MailMark),
  __CHEVRON__: iconUrl(() => React.createElement(Icon, { name: 'chevron', strokeWidth: 2 })),
};
for (const name of ['HOLD_MS', 'RISE_LEFT_MS', 'FALL_LIMIT_MS']) replacements[`__${name}__`] = splash.match(new RegExp(`const ${name} = (\\d+)`))[1];
const fragment = template.replace(/__[A-Z_]+__/g, key => replacements[key]);
const destination = process.argv[2];
if (!destination) throw new Error('Pass an absolute output path for the conversation preview.');
await writeFile(destination, fragment);
await mkdir(resolve(root, 'public/previews'), { recursive: true });
// Standalone wrapper for opening this same preview in the local browser. It makes no network or auth requests.
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ManGo · 启动动效预览</title><style>body{margin:0;padding:18px 12px;background:#f3f3f3;color:#111;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}.viz-row{display:flex;gap:14px;align-items:center;justify-content:center;flex-wrap:wrap}.btn{appearance:none;border:0;border-radius:10px;padding:11px 18px;font:inherit;font-size:14px;cursor:pointer}.btn-primary{background:#171717;color:#fff}.text-small{font-size:13px}.text-muted{color:#6b6b70}#mango-startup-motion{max-width:736px;margin:auto}</style></head><body>${fragment}</body></html>`;
await writeFile(resolve(root, 'public/previews/startup-motion.html'), page);
console.log(JSON.stringify({ fragment: destination, browser: '/previews/startup-motion.html', bytes: Buffer.byteLength(fragment) }));
