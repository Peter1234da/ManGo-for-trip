import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { TripError } from './trip-document.mjs';
import { chatImageMessages } from './chat-images.mjs';
import { getAccount } from './account-store.mjs';
import { limitSetting } from './api-limits.mjs';

const terminal = new Set(['completed', 'failed', 'cancelled']);
const json = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const parse = value => value ? JSON.parse(value) : null;
const chunks = value => { const text = JSON.stringify(value), parts = []; for (let i = 0; i < text.length; i += 100000) parts.push(text.slice(i, i + 100000)); return parts; };
// When the local generation worker last asked for work. It runs in the same process as this server,
// so a queued job with no recent poll means the worker is not running and the job would wait forever.
let lastWorkerPoll = 0;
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
    const dayStart = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;
    const guestMax = limitSetting(env, 'AUTH_GUEST_MAX_TURNS', 30, 100);
    const daily = limitSetting(env, 'AGENT_REQUESTS_PER_DAY', 100);
    const tokenBudget = limitSetting(env, 'AGENT_TOKENS_PER_DAY', 500000);
    const statements = [query(`INSERT INTO agent_jobs (id,user_id,request_key,input_hash,created_at,updated_at)
      SELECT ?,?,?,?,?,? WHERE
      EXISTS(SELECT 1 FROM accounts WHERE id=? AND (kind<>'guest' OR guest_turns<?))
      AND (SELECT COUNT(*) FROM agent_jobs WHERE user_id=? AND status IN ('queued','running'))<?
      AND (SELECT COUNT(*) FROM agent_jobs WHERE status IN ('queued','running'))<?
      AND (SELECT COUNT(*) FROM agent_jobs WHERE user_id=? AND created_at>=?)<?
      AND (SELECT COUNT(*) FROM agent_jobs WHERE user_id=? AND created_at>=?)<?
      AND (SELECT COALESCE(SUM(total_tokens),0) FROM agent_jobs WHERE user_id=? AND created_at>=?)<?
      AND (SELECT COUNT(*) FROM agent_jobs WHERE created_at>=?)<?
      ON CONFLICT(user_id,request_key) DO NOTHING`, id, account.id, requestKey, inputHash, now, now,
    account.id, guestMax, account.id, userLimit, limitSetting(env, 'AGENT_QUEUE_LIMIT', 24, 100),
    account.id, now - 60000, limitSetting(env, 'AGENT_REQUESTS_PER_MINUTE', 5), account.id, dayStart, daily, account.id, dayStart, tokenBudget, dayStart, limitSetting(env, 'AGENT_GLOBAL_REQUESTS_PER_DAY', 1000)),
    query("UPDATE accounts SET guest_turns=guest_turns+1 WHERE id=? AND kind='guest' AND EXISTS(SELECT 1 FROM agent_jobs WHERE id=?)", account.id, id),
    ...partStatements(id, 'input', input)];
    await db.batch(statements);
    const saved = await query('SELECT * FROM agent_jobs WHERE user_id=? AND request_key=?', account.id, requestKey).first();
    if (!saved) {
      const current = await getAccount(db, account.id);
      const usage = await query('SELECT guest_turns FROM accounts WHERE id=?', account.id).first();
      if (current?.kind === 'guest' && usage?.guest_turns >= guestMax) throw new TripError(403, '游客试用次数已用完，注册账号后可以继续。', { code: 'LOGIN_REQUIRED' });
      throw new TripError(429, '已有生成任务正在处理，或本次用量已达上限。请稍后再试。', { code: 'AGENT_USAGE_LIMIT', retryAfter: 60 });
    }
    if (saved.input_hash !== inputHash) throw new TripError(409, '请求编号已经用于另一条内容。', { code: 'REQUEST_CHANGED' });
    return saved;
  }
  async function get(id, user) {
    await expireLeases();
    const row = await find(id, user);
    return { id: row.id, requestKey: row.request_key, status: row.status, stage: row.stage, createdAt: row.created_at, updatedAt: row.updated_at,
      error: row.error_message, code: row.error_code, profileMemory: parse(row.profile_memory_json), metrics: parse(row.metrics_json),
      ...(row.status === 'completed' ? { result: await readParts(row.id, 'result') } : {}) };
  }
  async function cancel(id, user) {
    const job = await find(id, user), now = Date.now();
    await query("UPDATE agent_jobs SET cancel_requested=1,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated_at=? WHERE id=? AND status IN ('queued','running')", now, job.id).run();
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
            for (const event of await rows('SELECT id,event_json FROM agent_job_events WHERE job_id=? AND id>? ORDER BY id LIMIT 100', job.id, cursor)) {
              cursor = event.id; emit(parse(event.event_json));
            }
            let current = await get(job.id, user);
            if (current.status === 'queued' && Date.now() - current.createdAt > WORKER_SILENT_MS && Date.now() - lastWorkerPoll > WORKER_SILENT_MS) {
              await query("UPDATE agent_jobs SET status='failed',error_code='AGENT_WORKER_OFFLINE',error_message='生成服务暂时没有运行，这条消息没有开始处理。请稍后重试。',finished_at=?,updated_at=? WHERE id=? AND status='queued'", Date.now(), Date.now(), job.id).run();
              current = await get(job.id, user);
            }
            if (current.status === 'completed') { emit({ type: 'result', result: current.result }); break; }
            if (terminal.has(current.status)) { emit({ type: 'error', error: current.error || '本次生成已取消。', code: current.code || 'AGENT_CANCELLED', profileMemory: current.profileMemory, metrics: current.metrics }); break; }
            emit({ type: 'heartbeat', stage: current.stage });
            await pause(1500);
          }
        } catch { emit({ type: 'error', code: 'JOB_CONNECTION_LOST', error: '进度连接中断，可以重新连接这条消息。' }); }
        finally { if (!closed) { closed = true; controller.close(); } }
      },
      cancel() { closed = true; },
    });
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' } });
  }
  async function work(execute, workerSignal) {
    lastWorkerPoll = Date.now();
    await expireLeases();
    const now = Date.now(), lease = randomUUID();
    const job = await query(`UPDATE agent_jobs SET status='running',lease_token=?,lease_until=?,started_at=?,updated_at=?
      WHERE id=(SELECT id FROM agent_jobs WHERE status='queued' ORDER BY created_at LIMIT 1)
      AND (SELECT COUNT(*) FROM agent_jobs WHERE status='running')<? RETURNING *`, lease, now + leaseMs, now, now, globalLimit).first();
    if (!job) return json(200, { worked: false });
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
        beforeModel: async () => {
          const total = await query('SELECT COALESCE(SUM(total_tokens),0) AS tokens FROM agent_jobs WHERE user_id=? AND created_at>=?', job.user_id, Math.floor((Date.now() + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000).first();
          if (total.tokens >= limitSetting(env, 'AGENT_TOKENS_PER_DAY', 500000)) throw Object.assign(new Error('今日模型用量已达上限，请明天继续。'), { code: 'AGENT_TOKEN_LIMIT' });
        },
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
    } finally { clearInterval(heartbeat); }
    const final = await query('SELECT status,total_tokens FROM agent_jobs WHERE id=?', job.id).first();
    console.info(JSON.stringify({ event: 'agent_job_finished', jobId: job.id, status: final.status, tokens: final.total_tokens, durationMs: Date.now() - now }));
    return json(200, { worked: true, jobId: job.id, status: final.status });
  }
  return { enqueue, get, cancel, stream, work };
}
