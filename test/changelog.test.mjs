import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 改版本号时必须在 CHANGELOG.md 里写这一版：新增、改进、修复。
test('当前版本号在更新记录里有一节，界面上显示的版本号和 package.json 一致', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const log = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  assert.match(log, new RegExp(`^## ${version.replace(/\./g, '\\.')} · \\d{4}-\\d{2}-\\d{2}$`, 'm'), `CHANGELOG.md 缺「## ${version} · 日期」这一节：写上这版新增了什么、修复了什么`);
  const shown = readFileSync(new URL('../components/mango/version.ts', import.meta.url), 'utf8').match(/APP_VERSION = "([^"]+)"/)?.[1];
  assert.equal(shown, version, 'components/mango/version.ts 里的 APP_VERSION 要和 package.json 的 version 一起改');
});
