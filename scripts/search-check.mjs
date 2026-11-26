import { readFileSync } from 'node:fs';
import { searchConfig, webSearch } from '../lib/mango/web-search.mjs';

// 用 .dev.vars 里的百炼密钥实测搜索：node scripts/search-check.mjs
const env = Object.fromEntries(readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').split('\n')
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));

const QUERIES = [
  '玉龙雪山 索道 预约 门票 2026年11月',
  '丽江 海拔 高原反应 预防 玉龙雪山 老人',
  '普达措国家公园 门票 开放时间',
  '西双版纳热带植物园 门票 开放时间 观光车 儿童 2026',
  '玉龙雪山 索道 预约 官方',
];

const config = searchConfig({ ...env, ...process.env });
let hitQueries = 0;

for (let i = 0; i < QUERIES.length; i++) {
  const query = QUERIES[i];
  const res = await webSearch(query, { ...config, includeDropped: true });
  if (res.results.length > 0) hitQueries++;

  console.log(`\n=== [${i + 1}/${QUERIES.length}] 查询: ${query} ===`);
  console.log(
    `状态: ${res.status} | 渠道: ${res.provider}` +
      (res.effectiveQuery ? ` | 改写命中: ${res.effectiveQuery}` : '') +
      (res.note ? ` | 说明: ${res.note}` : '') +
      (res.error ? ` | 错误: ${res.error}` : ''),
  );
  console.log(
    '尝试记录: ' +
      res.attempts
        .map(a => `${a.rewritten ? '[改写]' : '[首查]'}"${a.query}" -> ${a.status} (原始 ${a.rawCount ?? 0}, 保留 ${a.count ?? 0}, 丢弃 ${a.droppedCount ?? 0})`)
        .join(' ; '),
  );

  console.log(`保留 (${res.results.length}):`);
  if (!res.results.length) {
    console.log('  （无结果）');
  } else {
    for (let k = 0; k < res.results.length; k++) {
      const r = res.results[k];
      console.log(`  [${k + 1}] ${r.title} | ${r.url}`);
      console.log(`      摘要: ${r.snippet.slice(0, 110)}${r.snippet.length > 110 ? '...' : ''}`);
    }
  }

  const dropped = res.dropped || [];
  console.log(`丢弃 (${dropped.length}):`);
  if (!dropped.length) {
    console.log('  （无）');
  } else {
    for (let d = 0; d < dropped.length; d++) {
      const item = dropped[d];
      const tag = item.rewritten ? '[改写]' : '[首查]';
      console.log(`  [${d + 1}] ${tag} ${item.title} | ${item.url} — 原因: ${item.reason}`);
    }
  }
}

console.log(`\n=== 汇总: ${QUERIES.length} 条查询中 ${hitQueries} 条返回相关结果，${QUERIES.length - hitQueries} 条过滤后返回无结果 ===`);
