import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { deleteAccountData } from '../lib/mango/auth.mjs';

// The real migrations, so a table added later that still points at accounts makes the delete fail here.
function database() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = new URL('../drizzle/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort())
    for (const sql of readFileSync(new URL(file, dir), 'utf8').split('--> statement-breakpoint')) if (sql.trim()) db.exec(sql);
  return db;
}
// The D1 shape deleteAccountData uses: prepare().bind() and batch().
const d1 = db => ({
  prepare: sql => ({ bind: (...values) => ({ run: () => db.prepare(sql).run(...values) }) }),
  batch: async statements => { db.exec('BEGIN'); try { const out = statements.map(s => s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } },
});

function seed(db, id, phone) {
  db.prepare("INSERT INTO accounts (id,kind,display_name,phone_identity,created_at,updated_at) VALUES (?,'member','x',?,1,1)").run(id, phone);
  db.prepare('INSERT INTO auth_sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,9,1)').run(`t-${id}`, id);
  db.prepare("INSERT INTO account_credentials (user_id,username,password_hash,recovery_hash,updated_at) VALUES (?,?,'h','r',1)").run(id, `u-${id}`);
  db.prepare("INSERT INTO travel_profiles (user_id,entries,revision,updated_at) VALUES (?,'[]',1,'n')").run(id);
  db.prepare("INSERT INTO trips (id,owner,document,revision,created_at,updated_at,read_token,edit_token) VALUES (?,?,'{}',1,'n','n','r','e')").run(`trip-${id}`, id);
  db.prepare("INSERT INTO agent_jobs (id,user_id,request_key,input_hash,created_at,updated_at) VALUES (?,?,'k','h',1,1)").run(`job-${id}`, id);
  db.prepare("INSERT INTO standalone_model_usage(user_id,day_start,stage,model,updated_at) VALUES (?,0,'web','mock',1)").run(id);
  db.prepare("INSERT INTO agent_job_parts (job_id,kind,part,content) VALUES (?,'x',0,'c')").run(`job-${id}`);
  db.prepare("INSERT INTO agent_job_events (job_id,event_json,created_at) VALUES (?,'{}',1)").run(`job-${id}`);
}
const count = (db, sql, ...values) => db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get(...values).n;

test('注销账号 removes every row of that account, including votes and comments others left on its trips, and nothing of anyone else', async () => {
  const db = database();
  seed(db, 'me', 'sms:1'); seed(db, 'friend', 'sms:2');
  db.prepare("INSERT INTO trip_votes (trip_id,item_id,user_id,updated_at) VALUES ('trip-me','a','friend','n'), ('trip-friend','a','me','n'), ('trip-friend','b','friend','n')").run();
  db.prepare("INSERT INTO trip_comments (id,trip_id,item_id,author,author_label,content,trip_revision,created_at,updated_at) VALUES ('c1','trip-me','a','friend','l','x',1,'n','n'), ('c2','trip-friend','a','me','l','x',1,'n','n'), ('c3','trip-friend','a','friend','l','x',1,'n','n')").run();
  db.prepare("INSERT INTO auth_challenges (id,phone_identity,code_hash,expires_at,created_at) VALUES ('ch','sms:1','h',9,1)").run();

  await deleteAccountData(d1(db), 'me');

  for (const [table, column] of [['accounts', 'id'], ['auth_sessions', 'user_id'], ['account_credentials', 'user_id'], ['travel_profiles', 'user_id'], ['trips', 'owner'], ['agent_jobs', 'user_id'], ['standalone_model_usage', 'user_id'], ['account_login_events', 'user_id']])
    assert.equal(count(db, `${table} WHERE ${column} = ?`, 'me'), 0, table);
  assert.equal(count(db, "agent_job_parts WHERE job_id = 'job-me'"), 0);
  assert.equal(count(db, "trip_votes WHERE trip_id = 'trip-me' OR user_id = 'me'"), 0);
  assert.equal(count(db, "trip_comments WHERE trip_id = 'trip-me' OR author = 'me'"), 0);
  assert.equal(count(db, "auth_challenges WHERE phone_identity = 'sms:1'"), 0);
  assert.equal(count(db, "accounts WHERE id = 'friend'"), 1);
  assert.equal(count(db, "trips WHERE owner = 'friend'"), 1);
  assert.equal(count(db, "trip_votes WHERE user_id = 'friend' AND trip_id = 'trip-friend'"), 1);
  assert.equal(count(db, "trip_comments WHERE author = 'friend' AND trip_id = 'trip-friend'"), 1);
  assert.equal(count(db, "agent_job_events WHERE job_id = 'job-friend'"), 1);
});
