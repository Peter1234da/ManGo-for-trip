import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { budgetDay, standaloneMeter } from '../lib/mango/model-budget.mjs';
import { createAgentJobs } from '../lib/mango/agent-jobs.mjs';

function database(t) {
  const d = new DatabaseSync(':memory:');
  t.after(() => d.close());
  d.exec(`CREATE TABLE accounts(id TEXT PRIMARY KEY,kind TEXT,display_name TEXT,phone_identity TEXT,avatar_preset TEXT,avatar_revision INTEGER,guest_turns INTEGER DEFAULT 0);
    CREATE TABLE account_credentials(user_id TEXT,username TEXT);`);
  const sql = readFileSync(new URL('../drizzle/0010_accounts_and_agent_jobs.sql', import.meta.url), 'utf8');
  d.exec(sql.slice(sql.indexOf('CREATE TABLE agent_jobs ('), sql.indexOf('CREATE INDEX agent_job_events_job')));
  d.exec(readFileSync(new URL('../drizzle/0015_standalone_model_usage.sql', import.meta.url), 'utf8'));
  const db = {
    prepare(sql) {
      const stmt = d.prepare(sql);
      return { bind: (...args) => ({
        run: () => stmt.run(...args),
        all: () => ({ results: stmt.all(...args) }),
        first: () => stmt.get(...args),
      }) };
    },
    batch(statements) {
      d.exec('BEGIN');
      try {
        const results = statements.map(s => s.run());
        d.exec('COMMIT');
        return results;
      } catch (error) {
        d.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const jobs = createAgentJobs({ DB: db });
  const add = id => {
    d.prepare("INSERT INTO accounts(id,kind) VALUES(?,'member')").run(id);
    return jobs.enqueue({ input: '排队测试', messages: [], requestKey: 'queue_test_' + id }, { id });
  };
  return { d, jobs, add, db };
}

test('两个任务都超过 45 秒但还在续约时，第三人的消息继续排队并能正常完成', async t => {
  const { d, jobs, add } = database(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await add('a');
  await add('b');
  const third = await add('c');
  const held = Promise.withResolvers();
  const work = () => jobs.work(() => held.promise, new AbortController().signal);
  const workers = [work(), work()];
  await new Promise(resolve => setImmediate(resolve));
  try {
    now += 46000;
    const live = d.prepare("UPDATE agent_jobs SET lease_until=?, updated_at=? WHERE status='running'").run(now + 44000, now - 1000);
    assert.equal(live.changes, 2);
    assert.equal((await jobs.get(third.id, 'c')).status, 'queued');
    const reader = (await jobs.stream(new Request('http://localhost/events'), third.id, 'c')).body.getReader();
    const read = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value));
    try {
      assert.equal((await read()).type, 'job');
      assert.equal((await read()).type, 'heartbeat');
    } finally { await reader.cancel(); }
  } finally {
    held.resolve({ reply: '完成', usage: { total_tokens: 0 } });
    await Promise.all(workers);
  }
  assert.equal((await jobs.get(third.id, 'c')).status, 'queued');
  await work();
  assert.equal((await jobs.get(third.id, 'c')).result.reply, '完成');
});

test('酒店、网页与对话共享按账号计算的每日额度，并行计量不丢失、不重复入账', async t => {
  const { d, db, add } = database(t);
  const job = await add('a');
  await add('b');
  d.prepare("UPDATE agent_jobs SET total_tokens=100,status='completed' WHERE id=?").run(job.id);
  const env = { DB: db, AGENT_TOKENS_PER_DAY: 120 };
  const meter = standaloneMeter(env, 'a');
  await meter.before();
  const record = () => meter.record({ stage: 'web', model: 'mock', usageKnown: true },
    { prompt_tokens: 8, completion_tokens: 2, cache_hit_tokens: 4, total_tokens: 10 });
  await Promise.all([record(), record()]);
  assert.equal(d.prepare('SELECT total_tokens FROM standalone_model_usage').get().total_tokens, 20);
  await assert.rejects(meter.before(), { code: 'AGENT_TOKEN_LIMIT' });
  await assert.rejects(createAgentJobs(env).enqueue({ requestKey: 'another_a', input: '你好', messages: [] }, { id: 'a' }), { status: 429 });
  await standaloneMeter(env, 'b').before();
  const tomorrow = budgetDay() + 86400000;
  t.mock.method(Date, 'now', () => tomorrow);
  await standaloneMeter(env, 'a').before();
});

test('触发每分钟上限时只提示剩余等待，重试不重复计数，日上限不会让人反复重发', async t => {
  const { d, db, add } = database(t);
  let clock = budgetDay() + 3600000;
  t.mock.method(Date, 'now', () => clock);
  const jobs = createAgentJobs({ DB: db, AGENT_REQUESTS_PER_MINUTE: 1, AGENT_REQUESTS_PER_DAY: 2 });
  const job = await add('a');
  const send = key => jobs.enqueue({ requestKey: key, input: '你好', messages: [] }, { id: 'a' });
  await assert.rejects(send('another_a'), { status: 429, message: /上一条/ });
  d.prepare("UPDATE agent_jobs SET status='completed' WHERE id=?").run(job.id);
  clock += 43200;
  await assert.rejects(send('another_a'), { status: 429, message: /17 秒/, details: { code: 'AGENT_USAGE_LIMIT', retryAfter: 17 } });
  clock += 17000;
  const next = await send('another_a');
  assert.equal((await send('another_a')).id, next.id);
  await assert.rejects(send('another_b'), { status: 429, message: /明天/ });
  assert.equal(d.prepare('SELECT COUNT(*) AS n FROM agent_jobs').get().n, 2);
});

test('没有活跃任务和工作进程，轮询也能发现超时，取消的消息保持取消', async t => {
  const { jobs, add } = database(t);
  let now = Date.now() + 100000;
  t.mock.method(Date, 'now', () => now);
  const a = await add('a'), b = await add('b');
  await jobs.cancel(b.id, 'b');
  now += 46000;
  assert.equal((await jobs.get(a.id, 'a')).code, 'AGENT_WORKER_OFFLINE');
  assert.equal((await jobs.get(b.id, 'b')).status, 'cancelled');
});
