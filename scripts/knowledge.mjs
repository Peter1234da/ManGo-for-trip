import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const [command = 'status', ...args] = process.argv.slice(2);
const base = new URL(process.env.MANGO_LOCAL_URL || 'http://127.0.0.1:5173');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) || base.protocol !== 'http:') {
  throw new Error('知识库维护命令仅连接本机 HTTP 预览。');
}
const signIn = await fetch(new URL('/signin-with-chatgpt', base), {
  redirect: 'manual', headers: { Origin: base.origin }, signal: AbortSignal.timeout(15000),
});
const cookie = (signIn.headers.get('set-cookie') || '').split(';')[0];
if (!cookie.startsWith('__sites_local_auth=')) throw new Error('本地开发登录不可用，请在当前副本运行 npm run dev。');
async function request(endpoint, input, query = {}) {
  const url = new URL(endpoint.startsWith('library/') ? '/api/' + endpoint : '/api/knowledge/' + endpoint, base);
  for (const [key, value] of Object.entries(query)) if (value) url.searchParams.set(key, value);
  const response = await fetch(url, {
    method: input === undefined ? 'GET' : 'POST',
    headers: { Origin: base.origin, Cookie: cookie, ...(input === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    signal: AbortSignal.timeout(110000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `本地接口 HTTP ${response.status}`);
  return result;
}

let result;
if (command === 'status') result = await request('status');
else if (command === 'reindex') {
  let cursor = args[0] || null;
  const visited = new Set(cursor ? [cursor] : []);
  result = { status: 'partial', sources: 0, chunks: 0, batches: 0, complete: false, nextCursor: cursor };
  // Each request is bounded; the cursor also lets maintenance resume after an
  // interrupted connection without fetching every original source at once.
  for (let batchNumber = 0; batchNumber < 10000; batchNumber++) {
    const batch = await request('reindex', { limit: 10, ...(cursor ? { cursor } : {}) });
    if (batch.status !== 'ok') throw new Error(`本地索引维护未完成：${batch.error || batch.status || 'unknown'}；可从游标 ${cursor || '(起点)'} 继续。`);
    result.sources += batch.sources;
    result.chunks += batch.chunks;
    result.batches++;
    result.indexVersion = batch.indexVersion;
    result.nextCursor = batch.nextCursor || null;
    console.error(`索引回填 ${result.batches} 批，已处理 ${result.sources} 份资料、${result.chunks} 个分块。${batch.nextCursor ? ` 续跑游标：${batch.nextCursor}` : ''}`);
    if (batch.complete === true) { result.status = 'ok'; result.complete = true; break; }
    if (!batch.nextCursor || visited.has(batch.nextCursor)) throw new Error('索引游标未向前推进，已停止；请检查本地索引状态后继续。');
    cursor = batch.nextCursor;
    visited.add(cursor);
  }
  result.note = result.complete ? '本轮当前资料已完成本地索引回填，原始资料保留。' : '本轮批次数已达上限，可用 reindex 后接 nextCursor 继续。';
}
else if (command === 'places') result = await request('places', undefined, { query: args[0], city: args[1], offset: args[2], limit: 100 });
else if (command === 'import-places') {
  if (!args[0]) throw new Error('请指定景点目录清单：npm run knowledge -- import-places 路径/景点.json。');
  const manifest = JSON.parse(await readFile(path.resolve(root, args[0]), 'utf8'));
  const places = Array.isArray(manifest) ? manifest : manifest.places;
  if (!Array.isArray(places) || !places.length) throw new Error('景点清单需要非空数组或 { "places": [...] }。');
  result = { status: 'ok', saved: 0, batches: [] };
  for (let start = 0; start < places.length; start += 50) {
    const batch = await request('places', { places: places.slice(start, start + 50) });
    result.saved += batch.saved;
    result.batches.push({ status: batch.status, saved: batch.saved, conflicts: batch.conflicts || [] });
    if (batch.status !== 'ok') result.status = batch.status;
  }
}
else if (command === 'library-status') result = await request('library/status');
else if (command === 'cards') result = await request('library/cards', { query: args[0] || '', city: args[1], limit: 40 });
else if (command === 'assets') result = await request('library/assets', { query: args[0] || '', city: args[1], category: args[2], limit: 40 });
else if (command === 'lookup') result = await request('lookup', undefined, { name: args[0], city: args[1], date: args[2] });
else if (command === 'search') result = await request('search', { query: args[0], city: args[1], placeId: args[2], sourceType: args[3] });
else if (command === 'read') result = await request('read', { sourceId: args[0], ...(args[1] ? { pattern: args[1] } : {}), ...(args[2] ? { offset: Number(args[2]) } : {}) });
else if (command === 'import') {
  if (!args[0]) throw new Error('请指定实际已采集资料清单：npm run knowledge -- import 路径/清单.json。');
  const manifestPath = path.resolve(root, args[0]);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!Array.isArray(manifest.sources) || !manifest.sources.length) throw new Error('资料清单需要非空 sources 数组。');
  const batches = [];
  // Each bounded batch saves sources and builds the local index in one transaction per source.
  for (const source of manifest.sources) {
    const item = { ...source };
    if (item.filePath) {
      const bytes = await readFile(path.resolve(path.dirname(manifestPath), item.filePath));
      if (bytes.length > 8000000 || bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('PDF 必须有效且不超过 8 MB。');
      item.pdfBase64 = bytes.toString('base64');
      item.documentType = 'pdf';
      delete item.filePath;
    }
    let batch = batches.at(-1);
    if (!batch || batch.length >= 8 || JSON.stringify([...batch, item]).length > 14500000) { batch = []; batches.push(batch); }
    batch.push(item);
  }
  result = { batches: [] };
  for (const sources of batches) result.batches.push(await request('import', { sources }));
} else {
  throw new Error('用法：npm run knowledge -- status | reindex [起始游标] | places [关键词] [城市] [偏移] | import-places 景点清单.json | library-status | cards [关键词] [城市] | assets [关键词] [城市] [分类] | import 清单.json | lookup 名称 [城市] [日期] | search 查询 [城市] [景点编号] [来源类型] | read 来源编号 [原文关键词] [偏移]');
}
// Server responses contain IDs and status only; API credentials are never read
// by this client, passed as command arguments, or printed to the terminal.
console.log(JSON.stringify(result, null, 2));
if (['failed', 'unavailable', 'partial', 'partial_conflict', 'local_partial'].includes(result.status)) process.exitCode = 2;
