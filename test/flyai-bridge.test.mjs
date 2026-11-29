import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { startFlyaiBridge, flyaiFailureDiagnostic, flyaiFailureCategory } from '../scripts/flyai-bridge.mjs';
import { flyaiToken } from '../lib/mango/flyai-contract.mjs';

// Invented sentinel only. Tests never read the project's environment file.
const settings = { AUTH_SECRET: 'flyai-test-auth-secret-at-least-32-characters', FLYAI_API_KEY: 'test-only-flyai-credential' };

async function fixture(t, options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'mango-flyai-test-'));
  const executable = path.join(directory, 'flyai');
  await writeFile(executable, `#!${process.execPath}
const fs = require('node:fs');
const argv = process.argv.slice(2);
const origin = argv[argv.indexOf('--origin') + 1];
const marker = __filename + '-' + origin;
const count = fs.existsSync(marker) ? Number(fs.readFileSync(marker, 'utf8')) + 1 : 1;
fs.writeFileSync(marker, String(count));
if (origin === 'timeout') { process.stderr.write(process.env.FLYAI_API_KEY); setInterval(() => {}, 1000); }
else if (origin === 'transient' && count === 1 || origin === 'always-transient') { process.stderr.write('UND_ERR_CONNECT_TIMEOUT ' + process.env.FLYAI_API_KEY); process.exitCode = 1; }
else if (origin === 'quota') { process.stderr.write('429 quota exceeded UND_ERR_CONNECT_TIMEOUT'); process.exitCode = 1; }
else if (origin === 'not-json') { process.stdout.write('invalid ' + process.env.FLYAI_API_KEY); }
else if (origin === 'failure') { process.stderr.write(process.env.FLYAI_API_KEY); process.exitCode = 1; }
else if (origin === 'echo-key') { console.log(JSON.stringify({key:process.env.FLYAI_API_KEY})); }
else { const started = Date.now(); setTimeout(() => console.log(JSON.stringify({argv, count, started, ended:Date.now()})), origin === 'queued' ? 150 : 0); }
`, { mode: 0o700 });
  const diagnostics = [];
  const bridge = await startFlyaiBridge({ settings, executable, port: 0, logFailure: record => diagnostics.push(record), ...options });
  const token = await flyaiToken(settings.AUTH_SECRET);
  t.after(async () => { await bridge.close(); await rm(directory, { recursive: true, force: true }); });
  async function request(body, auth = token) {
    const response = await fetch(`http://127.0.0.1:${bridge.port}/flyai`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth === null ? {} : { 'X-Mango-Flyai': auth }) }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  return { bridge, request, diagnostics };
}

test('flyai token uses the agreed HMAC label in both runtimes', async () => {
  assert.equal(await flyaiToken(settings.AUTH_SECRET), createHmac('sha256', settings.AUTH_SECRET).update('mango-flyai-bridge-v1').digest('hex'));
});

test('bridge accepts documented parameters as separate execFile arguments', async t => {
  const { request } = await fixture(t);
  const result = await request({ command: 'search-train', args: { origin: '昆明', destination: '大理', 'dep-date': '2026-11-24', 'dep-hour-end': 12, 'seat-class-name': 'second class' } });
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.deepEqual(result.body.data.argv, ['search-train', '--origin', '昆明', '--destination', '大理', '--dep-date', '2026-11-24', '--dep-hour-end', '12', '--seat-class-name', 'second class']);
  const flight = await request({ command: 'search-flight', args: { origin: '广州', destination: '丽江', 'journey-type': 1 } });
  assert.equal(flight.body.ok, true);
});

test('bridge rejects commands, parameters and values outside the whitelist', async t => {
  const { request } = await fixture(t);
  const invalid = [
    { command: 'config', args: { origin: '昆明' } },
    { command: 'search-train', args: { origin: '昆明', 'api-key': 'invented' } },
    { command: 'search-train', args: { origin: '昆明\n大理' } },
    { command: 'search-flight', args: { origin: '广州\r丽江' } },
    { command: 'search-train', args: { origin: '--help' } },
    { command: 'search-train', args: { origin: '昆'.repeat(65) } },
    { command: 'search-flight', args: { origin: true } },
    { command: 'search-train', args: { origin: { city: '昆明' } } },
    { command: 'search-train', args: { destination: '大理' } },
    { command: 'search-train', args: ['昆明'] },
  ];
  for (const body of invalid) {
    const result = await request(body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(result.body.ok, false);
  }
});

test('bridge requires the matching token', async t => {
  const { request } = await fixture(t);
  for (const token of [null, 'wrong-token']) {
    const result = await request({ command: 'search-train', args: { origin: '昆明' } }, token);
    assert.equal(result.status, 401);
    assert.equal(result.body.ok, false);
  }
});

test('CLI timeout, non-JSON and process errors return short errors without credentials', async t => {
  const { request } = await fixture(t);
  const { request: timeoutRequest } = await fixture(t, { timeoutMs: 1000 });
  for (const origin of ['timeout', 'not-json', 'failure', 'echo-key']) {
    const result = await (origin === 'timeout' ? timeoutRequest : request)({ command: 'search-train', args: { origin } });
    assert.equal(result.body.ok, false);
    assert.equal(result.status, origin === 'timeout' ? 504 : 502);
    assert.equal(JSON.stringify(result).includes(settings.FLYAI_API_KEY), false);
    assert.ok(result.body.error.length < 64);
    assert.deepEqual(Object.keys(result.body).sort(), ['error', 'ok']);
  }
});

test('bridge queues work and never runs more than two CLI processes', async t => {
  const { request } = await fixture(t);
  const results = await Promise.all(Array.from({ length: 5 }, () => request({ command: 'search-train', args: { origin: 'queued' } })));
  const events = [];
  for (const result of results) {
    assert.equal(result.body.ok, true);
    events.push([result.body.data.started, 1], [result.body.data.ended, -1]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let active = 0, maximum = 0;
  for (const [, delta] of events) { active += delta; maximum = Math.max(maximum, active); }
  assert.ok(maximum <= 2);
  assert.equal(active, 0);
});

test('aborting the owner closes the bridge and releases its port', async t => {
  const controller = new AbortController();
  const { bridge } = await fixture(t, { signal: controller.signal });
  controller.abort();
  await bridge.close();
  await assert.rejects(fetch(`http://127.0.0.1:${bridge.port}/flyai`));
});

test('failure diagnostics redact before truncating and remain outside HTTP responses', async t => {
  const key = settings.FLYAI_API_KEY;
  const record = flyaiFailureDiagnostic({ command: 'search-train', error: { code: 1 }, stderr: 'x'.repeat(295) + key + '尾'.repeat(10), durationMs: 10600, timedOut: false, apiKey: key });
  assert.equal(record.stderr, 'x'.repeat(295) + '***尾尾');
  assert.equal(record.exitCode, 1);
  assert.equal(record.timeout, false);
  assert.equal(record.durationMs, 10600);
  const { request, diagnostics } = await fixture(t);
  const { request: timeoutRequest, diagnostics: timeoutDiagnostics } = await fixture(t, { timeoutMs: 1000 });
  for (const origin of ['failure', 'timeout']) {
    const response = await (origin === 'timeout' ? timeoutRequest : request)({ command: 'search-train', args: { origin } });
    assert.deepEqual(Object.keys(response.body).sort(), ['error', 'ok']);
  }
  assert.equal(diagnostics.length, 1);
  assert.equal(timeoutDiagnostics.length, 1);
  assert.equal(diagnostics[0].stderr, '***');
  assert.equal(timeoutDiagnostics[0].timeout, true);
  assert.equal(JSON.stringify([...diagnostics, ...timeoutDiagnostics]).includes(key), false);
});

test('a transient connection error gets one delayed retry; permanent errors and quota do not', async t => {
  const { request, diagnostics } = await fixture(t, { retryDelayMs: 30 });
  const started = Date.now();
  const recovered = await request({ command: 'search-flight', args: { origin: 'transient' } });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.data.count, 2);
  assert.ok(Date.now() - started >= 30);
  const failed = await request({ command: 'search-train', args: { origin: 'always-transient' } });
  assert.equal(failed.status, 502);
  assert.deepEqual(diagnostics.filter(row => row.category === 'UND_ERR_CONNECT_TIMEOUT').map(row => row.attempt), [1, 1, 2]);
  const before = diagnostics.length;
  await request({ command: 'search-train', args: { origin: 'quota' } });
  await request({ command: 'search-train', args: { origin: 'failure' } });
  assert.equal(diagnostics.length - before, 2);
  assert.equal(diagnostics[before].category, 'quota_or_rate_limit');
  assert.equal(flyaiFailureCategory(null, '', { message: '配额用完' }), 'quota_or_rate_limit');
});

test('没填 FLYAI_API_KEY 也照常查（飞猪 CLI 允许匿名），子进程拿不到空的密钥变量', async t => {
  const { request } = await fixture(t, { settings: { AUTH_SECRET: settings.AUTH_SECRET } });
  const result = await request({ command: 'search-train', args: { origin: 'echo-key', destination: '大理', 'dep-date': '2026-11-24' } });
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
});
