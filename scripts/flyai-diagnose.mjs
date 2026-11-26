// Direct Mac CLI baseline: 10 train + 10 flight calls, sequential, 3s between calls, no retries.
import { execFile } from 'node:child_process';
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { flyaiFailureDiagnostic } from './flyai-bridge.mjs';

const root = new URL('../', import.meta.url);
const privateDir = new URL('.wrangler/flyai-rework-20261117/', root);
const output = new URL('artifacts/flyai-integration-20261117/rework-cli-20.json', root);
const settings = parseEnv(await readFile(new URL('.dev.vars', root), 'utf8'));
const apiKey = settings.FLYAI_API_KEY;
if (!apiKey) throw new Error('未配置飞猪查询凭证。');
await mkdir(privateDir, { recursive: true });
const privateLog = new URL('cli-baseline.jsonl', privateDir);
await writeFile(privateLog, '', { mode: 0o600 });
const commands = [
  ['search-train', '--origin', '昆明', '--destination', '大理', '--dep-date', '2026-11-24', '--journey-type', '1'],
  ['search-flight', '--origin', '广州', '--destination', '丽江', '--dep-date', '2026-12-05', '--journey-type', '1'],
];
function classify(stderr, data, error) {
  // Ignore very long bundled source lines printed by Node's uncaught-exception handler.
  const message = [String(stderr).split('\n').filter(line => line.length < 1000).slice(-30).join('\n'), data?.message || '', data?.error?.message || ''].join('\n');
  if (/\b429\b|too many requests|rate.?limit|限流|额度|配额|余额不足|quota|insufficient.{0,20}(?:credit|balance)/i.test(message)) return 'quota_or_rate_limit';
  const code = message.match(/\b(?:UND_ERR_[A-Z_]+|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)\b/)?.[0];
  if (code) return code;
  if (error?.killed) return 'bridge_deadline_25s';
  if (error) return 'cli_nonzero_exit';
  return data ? 'upstream_rejected_or_empty' : 'non_json';
}
const report = { startedAt: new Date().toISOString(), platform: process.platform, node: process.version,
  cliVersion: '1.0.16', retry: false, intervalMs: 3000, timeoutMs: 25000, plannedCalls: 20,
  commands: commands.map(argv => ({ command: argv[0], args: argv.slice(1) })), attempts: [], halted: null };
async function save() {
  const rows = report.attempts;
  report.statistics = { completed: rows.length, success: rows.filter(row => row.ok).length,
    successRate: rows.length ? rows.filter(row => row.ok).length / rows.length : 0,
    errors: Object.fromEntries([...new Set(rows.filter(row => !row.ok).map(row => row.category))].map(category => [category, rows.filter(row => row.category === category).length])),
    byCommand: Object.fromEntries(commands.map(([command]) => { const own = rows.filter(row => row.command === command); return [command, { total: own.length, success: own.filter(row => row.ok).length }]; })) };
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
}
for (let index = 0; index < 20; index++) {
  if (index) await new Promise(resolve => setTimeout(resolve, 3000));
  const argv = commands[index % 2], startedAt = Date.now();
  const { error, stdout, stderr } = await new Promise(resolve => execFile(fileURLToPath(new URL('node_modules/.bin/flyai', root)), argv, {
    shell: false, env: { ...process.env, FLYAI_API_KEY: apiKey }, timeout: 25000, killSignal: 'SIGKILL', maxBuffer: 2 * 1024 * 1024,
  }, (error, stdout, stderr) => resolve({ error, stdout, stderr })));
  let data;
  try { if (!stdout.includes(apiKey)) data = JSON.parse(stdout); } catch {}
  const ok = !error && data?.status === 0 && Array.isArray(data?.data?.itemList) && data.data.itemList.length > 0;
  const row = { number: index + 1, command: argv[0], startedAt: new Date(startedAt).toISOString(), durationMs: Date.now() - startedAt,
    ok, exitCode: error ? typeof error.code === 'number' ? error.code : null : 0, timeout: Boolean(error?.killed),
    ...(ok ? { count: data.data.itemList.length } : { category: classify(stderr, data, error) }) };
  if (!ok) await appendFile(privateLog, JSON.stringify({ ...flyaiFailureDiagnostic({ command: argv[0], error, stderr, durationMs: row.durationMs, timedOut: row.timeout, apiKey }),
    // Error codes are retained separately; raw stderr never enters the agent's HTTP response or this public report.
    category: row.category }) + '\n');
  report.attempts.push(row);
  if (row.category === 'quota_or_rate_limit') report.halted = '检测到额度或限流信号，已停止后续查询。';
  await save();
  console.log(JSON.stringify({ number: row.number, command: row.command, ok, durationMs: row.durationMs, category: row.category || null }));
  if (report.halted) break;
}
report.finishedAt = new Date().toISOString();
await save();
console.log(JSON.stringify({ completed: report.statistics, halted: report.halted }));
