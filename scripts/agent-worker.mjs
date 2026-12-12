import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { createHmac } from 'node:crypto';
import { startFlyaiBridge } from './flyai-bridge.mjs';

/** A local HTTP client owns the long request; closing a browser never closes it. */
export async function startAgentWorker(baseUrl, { settings: suppliedSettings } = {}) {
  const url = new URL('/internal/agent/work', baseUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Agent worker must connect to this machine.');
  let settings = suppliedSettings || {};
  try { if (!suppliedSettings) settings = parseEnv(await readFile(new URL('../.dev.vars', import.meta.url), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const secret = settings.AUTH_SECRET || process.env.AUTH_SECRET;
  const controller = new AbortController();
  if (!secret || secret.length < 32) { console.error('Agent worker: configure AUTH_SECRET in .dev.vars, then restart.'); return controller; }
  try { controller.flyaiBridge = await startFlyaiBridge({ settings, signal: controller.signal }); }
  catch { console.error('飞猪桥接暂未启动，交通查询将使用网页兜底。'); }
  const token = createHmac('sha256', secret).update('mango-local-agent-worker-v1').digest('hex');
  const concurrency = Math.max(1, Math.min(8, Math.floor(Number(settings.AGENT_GLOBAL_CONCURRENCY) || 2)));
  let lastError = '';
  async function loop() {
    while (!controller.signal.aborted) {
      let idle = true;
      try {
        const response = await fetch(url, { method: 'POST', headers: { 'X-Mango-Worker': token }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(360000)]) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const result = await response.json(); idle = !result.worked && !result.waited; lastError = '';
      } catch (error) {
        if (controller.signal.aborted) break;
        const code = error.message?.startsWith('HTTP ') ? error.message : 'waiting for local server';
        if (code !== lastError) { console.error(`Agent worker: ${code}`); lastError = code; }
      }
      if (idle && !controller.signal.aborted) await new Promise(resolve => {
        const done = () => { clearTimeout(timer); controller.signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, 1500); controller.signal.addEventListener('abort', done, { once: true });
      });
    }
  }
  for (let i = 0; i < concurrency; i++) void loop();
  return controller;
}
