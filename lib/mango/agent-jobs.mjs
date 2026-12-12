import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { TripError } from './trip-document.mjs';
import { chatImageMessages } from './chat-images.mjs';
import { getAccount } from './account-store.mjs';
import { limitSetting } from './api-limits.mjs';
import { budgetDay, checkModelBudget, dailyTokensSql, dailyTokensParams } from './model-budget.mjs';

const terminal = new Set(['completed', 'failed', 'cancelled']);
const json = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const parse = value => value ? JSON.parse(value) : null;
const chunks = value => { const text = JSON.stringify(value), parts = []; for (let i = 0; i < text.length; i += 100000) parts.push(text.slice(i, i + 100000)); return parts; };
// A local worker can spend minutes inside one request. Its active lease is
// authoritative even if another server instance has never seen its polls.
let lastWorkerPoll = 0;
// Revision hints only reduce local latency. Poll the database every 1.5 s
// even when the producer and consumer don't share the same JS isolate.
let queueRevision = 0, eventRevision = 0;
async function waitForChange(changed, stopped) {
  for (let i = 0; i < 15 && !changed() && !stopped(); i++) await pause(100);
}
const WORKER_SILENT_MS = 45000;
const workerToken = secret => createHmac('sha256', secret).update('mango-local-agent-worker-v1').digest('hex');
export function isLocalWorker(request, env) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname) || !env.AUTH_SECRET) return false;
  const actual = Buffer.from(request.headers.get('x-mango-worker') || ''), expected = Buffer.from(workerToken(env.AUTH_SECRET));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createAgentJobs(env) {
  const db = env.DB;
  const query = (sql, ...values) => db.prepare(sql).bind(...values);
  const rows = async (sql, ...values) => (await query(sql, ...values).all()).results || [];
  const userLimit = limitSetting(env, 'AGENT_USER_CONCURRENCY', 1, 8);
  const globalLimit = limitSetting(env, 'AGENT_GLOBAL_CONCURRENCY', 2, 8);
  const leaseMs = 45000;
  function partStatements(id, kind, value) {
    return chunks(value).map((content, part) => query('INSERT INTO agent_job_parts (job_id,kind,part,content) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM agent_jobs WHERE id=?)', id, kind, part, content, id));
  }
  async function readParts(id, kind) {
    return parse((await rows('SELECT content FROM agent_job_parts WHERE job_id=? AND kind=? ORDER BY part', id, kind)).map(row => row.content).join(''));
  }
  async function expireLeases() {
    await query("UPDATE agent_jobs SET status=CASE WHEN cancel_requested=1 THEN 'cancelled' ELSE 'failed' END,error_code='AGENT_INTERRUPTED',error_message='生成服务曾中断，请重试这条消息。',finished_at=?,updated_at=? WHERE status='running' AND lease_until<?", Date.now(), Date.now(), Date.now()).run();
  }
  async function find(id, user) {
    const row = await query('SELECT * FROM agent_jobs WHERE (id=? OR request_key=?) AND user_id=?', id, id, user).first();
    if (!row) throw new TripError(404, '没有找到这条生成任务。', { code: 'JOB_NOT_FOUND' });
    return row;
  }
  async function enqueue(input, account) {
    if (!input || typeof input.input !== 'string' || !input.input.trim() || input.input.length > 6000 || !Array.isArray(input.messages)) throw new TripError(400, '对话内容为空或过长。');
    chatImageMessages(input);
    const requestKey = input.requestKey || input.messageId;
    if (typeof requestKey !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(requestKey)) throw new TripError(400, '缺少有效的请求编号。');
    const inputHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const existing = await query('SELECT * FROM agent_jobs WHERE user_id=? AND request_key=?', account.id, requestKey).first();
    if (existing) {
      if (existing.input_hash !== inputHash) throw new TripError(409, '这条请求的内容已经变化，请作为新消息发送。', { code: 'REQUEST_CHANGED' });
      return existing;
    }
    await expireLeases();
    const id = randomUUID(), now = Date.now();
    // UTC+8 calendar day: all requests in one travel day share one quota.
    const dayStart = budgetDay(now);
    const guestMax = limitSetting(env, 'AUTH_GUEST_MAX_TURNS', 30, 100);
    const daily = limitSetting(env, 'AGENT_REQUESTS_PER_DAY', 100);
    const perMinute = limitSetting(env, 'AGENT_REQUESTS_PER_MINUTE', 5);
    const globalDaily = limitSetting(env, 'AGENT_GLOBAL_REQUESTS_PER_DAY', 1000);
    const tokenBudget = limitSetting(env, 'AGENT_TOKENS_PER_DAY', 500000);
    const statements = [query(`INSERT INTO agent_jobs (id,user_id,request_key,input_hash,created_at,updated_at)
      SELECT ?,?,?,?,?,? WHERE
      EXISTS(SELECT 1 FROM accounts WHERE id=? AND (kind<>'guest' OR guest_turns<?))
      AND (SELECT COUNT(*) FROM agent_jobs WHERE user_id=? AND status IN ('queued','running'))<?
      AND (SELECT COUNT(*) FROM agent_jobs WHERE status IN ('queued','running'))<?
      AND (SELECT COUNT(*) FROM agent_jobs WHERE user_id=? AND created_at>=?)<?
      AND (SELECT COUNT(*) FROM agent_jobs WHERE user_id=? AND created_at>=?)<?
      AND ${dailyTokensSql}<?
      AND (SELECT COUNT(*) FROM agent_jobs WHERE created_at>=?)<?
      ON CONFLICT(user_id,request_key) DO NOTHING`, id, account.id, requestKey, inputHash, now, now,
    account.id, guestMax, account.id, userLimit, limitSetting(env, 'AGENT_QUEUE_LIMIT', 24, 100),
    account.id, now - 60000, perMinute, account.id, dayStart, daily, ...dailyTokensParams(account.id, dayStart), tokenBudget, dayStart, globalDaily),
    query("UPDATE accounts SET guest_turns=guest_turns+1 WHERE id=? AND kind='guest' AND EXISTS(SELECT 1 FROM agent_jobs WHERE id=?)", account.id, id),
    ...partStatements(id, 'input', input)];
    await db.batch(statements);
    const saved = await query('SELECT * FROM agent_jobs WHERE user_id=? AND request_key=?', account.id, requestKey).first();
    if (!saved) {
      // Only diagnose a rejected admission. Limits are still checked atomically above.
      const usage = await query(`SELECT kind,guest_turns,
        (SELECT COUNT(*) FROM agent_jobs WHERE user_id=? AND status IN ('queued','running')) AS active,
        (SELECT created_at FROM agent_jobs WHERE user_id=? AND created_at>=? ORDER BY created_at DESC LIMIT 1 OFFSET ?) AS oldest,
        (SELECT COUNT(*) FROM agent_jobs WHERE user_id=? AND created_at>=?) AS today,
        (SELECT COUNT(*) FROM agent_jobs WHERE created_at>=?) AS global_today,
        ${dailyTokensSql} AS tokens FROM accounts WHERE id=?`,
      account.id, account.id, now - 60000, perMinute - 1, account.id, dayStart, dayStart, ...dailyTokensParams(account.id, dayStart), account.id).first();
      if (!usage || (usage.kind === 'guest' && usage.guest_turns >= guestMax)) {
        throw new TripError(403, usage ? '游客试用次数已用完，注册账号后可以继续。' : '请先登录后再试。', { code: 'LOGIN_REQUIRED' });
      }
      const limit = (message, retryAfter) => new TripError(429, message, { code: 'AGENT_USAGE_LIMIT', retryAfter });
      if (usage.tokens >= tokenBudget || usage.today >= daily || usage.global_today >= globalDaily) {
        throw limit('今天的用量已达上限，明天再来吧。', Math.ceil((dayStart + 86400000 - now) / 1000));
      }
      if (usage.active >= userLimit) throw limit('上一条还在处理，等团团答完再试。', 2);
      if (usage.oldest != null) {
        const seconds = Math.max(1, Math.ceil((usage.oldest + 60000 - now) / 1000));
        throw limit('消息发得有些快，等 ' + seconds + ' 秒再试。', seconds);
      }
      throw limit('现在排队的人有点多，请稍后再试。', 5);
    }
    if (saved.input_hash !== inputHash) throw new TripError(409, '请求编号已经用于另一条内容。', { code: 'REQUEST_CHANGED' });
    queueRevision++;
    return saved;
  }
  async function get(id, user) {
    let row = await find(id, user);
    const now = Date.now();
    if (row.status === 'running' && row.lease_until < now) {
      await expireLeases();
      row = await find(id, user);
    } else if (row.status === 'queued' && now - Math.max(row.created_at, lastWorkerPoll) > WORKER_SILENT_MS) {
      // Verify worker activity and change the queued row in one statement.
      await query(`UPDATE agent_jobs SET status='failed',error_code='AGENT_WORKER_OFFLINE',
        error_message='生成服务暂时没有运行，这条消息没有开始处理。请稍后重试。',finished_at=?,updated_at=?
        WHERE id=? AND status='queued'
        AND NOT EXISTS(SELECT 1 FROM agent_jobs WHERE status='running' AND lease_until>=?)
        AND NOT EXISTS(SELECT 1 FROM agent_jobs WHERE started_at IS NOT NULL AND finished_at>=?)`,
      now, now, row.id, now, now - WORKER_SILENT_MS).run();
      row = await find(id, user);
    }
    return { id: row.id, requestKey: row.request_key, status: row.status, stage: row.stage, totalTokens: row.total_tokens, createdAt: row.created_at, updatedAt: row.updated_at,
      error: row.error_message, code: row.error_code, profileMemory: parse(row.profile_memory_json), metrics: parse(row.metrics_json),
      ...(row.status === 'completed' ? { result: await readParts(row.id, 'result') } : {}) };
  }
  async function cancel(id, user) {
    const job = await find(id, user), now = Date.now();
    await query("UPDATE agent_jobs SET cancel_requested=1,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated_at=? WHERE id=? AND status IN ('queued','running')", now, job.id).run();
    eventRevision++;
    return get(job.id, user);
  }
  async function stream(request, id, user) {
    const job = await find(id, user), encoder = new TextEncoder();
    let closed = false, cursor = 0;
    const body = new ReadableStream({
      async start(controller) {
        const emit = value => { if (!closed && !request.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(value) + '\n')); };
        try {
          emit({ type: 'job', jobId: job.id, requestKey: job.request_key });
          while (!closed && !request.signal.aborted) {
            const revision = eventRevision;
            for (const event of await rows('SELECT id,event_json FROM agent_job_events WHERE job_id=? AND id>? ORDER BY id LIMIT 100', job.id, cursor)) {
              cursor = event.id; emit(parse(event.event_json));
            }
            const current = await get(job.id, user);
            if (current.status === 'completed') { emit({ type: 'result', result: current.result }); break; }
            if (terminal.has(current.status)) { emit({ type: 'error', error: current.error || '本次生成已取消。', code: current.code || 'AGENT_CANCELLED', profileMemory: current.profileMemory, metrics: current.metrics }); break; }
            emit({ type: 'heartbeat', stage: current.stage });
            await waitForChange(() => revision !== eventRevision, () => closed || request.signal.aborted);
          }
        } catch { emit({ type: 'error', code: 'JOB_CONNECTION_LOST', error: '进度连接中断，可以重新连接这条消息。' }); }
        finally { if (!closed) { closed = true; controller.close(); } }
      },
      cancel() { closed = true; },
    });
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' } });
  }
  async function work(execute, workerSignal, { wait = false } = {}) {
    const revision = queueRevision;
    lastWorkerPoll = Date.now();
    await expireLeases();
    const now = Date.now(), lease = randomUUID();
    const job = await query(`UPDATE agent_jobs SET status='running',lease_token=?,lease_until=?,started_at=?,updated_at=?
      WHERE id=(SELECT id FROM agent_jobs WHERE status='queued' ORDER BY created_at LIMIT 1)
      AND (SELECT COUNT(*) FROM agent_jobs WHERE status='running')<? RETURNING *`, lease, now + leaseMs, now, now, globalLimit).first();
    if (!job) {
      if (wait) await waitForChange(() => revision !== queueRevision, () => workerSignal.aborted);
      return json(200, { worked: false, waited: wait });
    }
    eventRevision++;
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, workerSignal]);
    let writes = Promise.resolve(), heartbeatBusy = false;
    const owned = "id=? AND status='running' AND lease_token=?";
    const event = value => {
      writes = writes.then(async () => {
        const statements = [query(`INSERT INTO agent_job_events(job_id,event_json,created_at) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM agent_jobs WHERE ${owned})`, job.id, JSON.stringify(value), Date.now(), job.id, lease)];
        if (value.type === 'status') statements.push(query(`UPDATE agent_jobs SET stage=?,updated_at=? WHERE ${owned}`, value.stage, Date.now(), job.id, lease));
        if (value.type === 'profile_memory') statements.push(query(`UPDATE agent_jobs SET profile_memory_json=?,updated_at=? WHERE ${owned}`, JSON.stringify(value.profileMemory), Date.now(), job.id, lease));
        await db.batch(statements);
        eventRevision++;
      });
      // Observe rejection immediately, even while the model is still generating.
      writes.catch(() => abort.abort());
    };
    const heartbeat = setInterval(async () => {
      if (heartbeatBusy) return;
      heartbeatBusy = true;
      try {
        const row = await query(`UPDATE agent_jobs SET lease_until=?,updated_at=? WHERE ${owned} RETURNING cancel_requested`, Date.now() + leaseMs, Date.now(), job.id, lease).first();
        if (!row || row.cancel_requested) abort.abort();
      } catch { abort.abort(); }
      finally { heartbeatBusy = false; }
    }, 5000);
    try {
      const account = await getAccount(db, job.user_id), input = await readParts(job.id, 'input');
      if (!account || !input) throw new Error('Job input unavailable');
      const result = await execute(input, account, signal, {
        onProgress: stage => event({ type: 'status', stage }),
        onActivity: activity => event({ type: 'activity', activity }),
        onProfileMemory: profileMemory => event({ type: 'profile_memory', profileMemory }),
        beforeModel: () => checkModelBudget(env, job.user_id, budgetDay(job.created_at)),
        onMetrics: async (metrics, usage) => {
          await query(`UPDATE agent_jobs SET metrics_json=?,total_tokens=?,updated_at=? WHERE ${owned}`, JSON.stringify(metrics), usage.total_tokens, Date.now(), job.id, lease).run();
        },
      });
      await writes;
      signal.throwIfAborted();
      // Result parts and terminal status commit together. A lost lease cannot publish.
      const resultParts = chunks(result).map((content, part) => query(`INSERT INTO agent_job_parts(job_id,kind,part,content) SELECT ?,'result',?,? WHERE EXISTS(SELECT 1 FROM agent_jobs WHERE ${owned} AND cancel_requested=0)`, job.id, part, content, job.id, lease));
      await db.batch([...resultParts, query(`UPDATE agent_jobs SET status=CASE WHEN cancel_requested=1 THEN 'cancelled' ELSE 'completed' END,stage='complete',metrics_json=?,total_tokens=?,finished_at=?,updated_at=? WHERE ${owned}`, JSON.stringify(result.metrics || {}), result.usage?.total_tokens || 0, Date.now(), Date.now(), job.id, lease)]);
    } catch (error) {
      await writes.catch(() => {});
      const known = /^(AGENT_|DEEPSEEK_|INVALID_)/.test(error.code || '');
      const code = known ? error.code : 'AGENT_INTERNAL_ERROR';
      const message = known ? error.message : '生成暂时没有完成，请重试。';
      await query(`UPDATE agent_jobs SET status=CASE WHEN cancel_requested=1 THEN 'cancelled' ELSE 'failed' END,error_code=?,error_message=?,metrics_json=COALESCE(?,metrics_json),finished_at=?,updated_at=? WHERE ${owned}`, code, message, error.metrics ? JSON.stringify(error.metrics) : null, Date.now(), Date.now(), job.id, lease).run();
      // 没归类的错误把原因记进服务器日志，方便本地排查（界面上仍只显示「请重试」）。
      console.error(JSON.stringify({ event: 'agent_job_failed', jobId: job.id, code, durationMs: Date.now() - now, ...(known ? {} : { detail: String(error?.message || error).slice(0, 300) }) }));
    } finally {
      clearInterval(heartbeat);
      lastWorkerPoll = Date.now();
      eventRevision++;
    }
    const final = await query('SELECT status,total_tokens FROM agent_jobs WHERE id=?', job.id).first();
    console.info(JSON.stringify({ event: 'agent_job_finished', jobId: job.id, status: final.status, tokens: final.total_tokens, durationMs: Date.now() - now }));
    return json(200, { worked: true, jobId: job.id, status: final.status });
  }
  return { enqueue, get, cancel, stream, work };
}
