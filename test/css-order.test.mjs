import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 普通样式文件只能从 app/globals.css 引入：在组件里 import 的样式，打包后会排在设计系统前面，同级规则被盖掉。
// CSS Modules（*.module.css）各自带作用域，不受影响。
test('组件和页面里不直接 import 普通 .css 文件，统一写进 app/globals.css', () => {
  const offenders = [];
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { if (name !== 'node_modules') walk(path); continue; }
      if (!/\.(tsx?|mjs|jsx?)$/.test(name)) continue;
      for (const match of readFileSync(path, 'utf8').matchAll(/^\s*import\s+['"]([^'"]+\.css)['"]/gm)) {
        if (!match[1].endsWith('.module.css') && !(path.endsWith('app/layout.tsx') && match[1] === './globals.css')) offenders.push(`${path} → ${match[1]}`);
      }
    }
  };
  for (const dir of ['app', 'components', 'packages']) walk(fileURLToPath(new URL(`../${dir}`, import.meta.url)));
  assert.deepEqual(offenders, [], '把这些样式改成在 app/globals.css 里 @import（放在 mango.css 之后），不要在组件里 import');
});
