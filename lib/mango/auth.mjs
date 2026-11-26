import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { TripError } from './trip-document.mjs';
import { accountView, ensureLegacyAccount, getAccount, hasBoundPhone } from './account-store.mjs';
import { sendSms, smsConfigured } from './sms-aliyun.mjs';
import { numberAuthOptions, numberAuthTokens, numberAuthPhone } from './number-auth.mjs';
import { username, hashPassword, verifyPassword } from './password-auth.mjs';

const SESSION = 'mango_session', SIGNED_OUT = 'mango_signed_out', STATE = 'mango_wechat_state';
const hash = value => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const json = (status, data, headers = {}) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const cookies = request => Object.fromEntries((request.headers.get('cookie') || '').split(';').map(s => s.trim().split('=')).filter(pair => pair.length === 2));
const localDevelopment = request => import.meta.env?.DEV === true && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname);
const developmentAccountAllowed = (request, env, account) => !account?.phone_identity?.startsWith('development:')
  || localDevelopment(request) && (account.phone_identity === 'development:debug' || env.AUTH_SMS_MODE === 'development');
function secret(env) {
  if (typeof env.AUTH_SECRET !== 'string' || env.AUTH_SECRET.length < 32) throw new TripError(503, '账号服务尚未完成配置。');
  return env.AUTH_SECRET;
}
const digest = (env, value) => createHmac('sha256', secret(env)).update(value).digest('hex');
function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function cookie(request, name, value, maxAge, env) {
  const url = new URL(request.url);
  // A tunnel (cpolar) serves both http:// and https:// and tells us which one the
  // visitor used. A Secure cookie sent to an http:// visitor is silently dropped,
  // so the login "succeeds" and the next page says the session expired.
  const forwardedProto = env?.TRUSTED_PROXY_HEADER && request.headers.get('x-forwarded-proto')?.split(',').pop()?.trim();
  const secure = url.protocol === 'https:' || (forwardedProto
    ? forwardedProto === 'https'
    : Boolean(env?.TRUSTED_PROXY_HEADER) && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
function safeReturn(value) {
  if (typeof value !== 'string' || !/^\/(?![/\\])/.test(value) || /[\\\r\n]/.test(value)) return '/';
  const parsed = new URL(value, 'https://mango.invalid');
  return parsed.pathname === '/login' || parsed.pathname.startsWith('/api/') ? '/' : parsed.pathname + parsed.search;
}
function wechatConfigured(request, env) {
  try {
    const callback = new URL(env.WECHAT_REDIRECT_URI);
    return Boolean(env.WECHAT_APP_ID && env.WECHAT_APP_SECRET && callback.protocol === 'https:' && callback.origin === new URL(request.url).origin && callback.pathname === '/api/auth/wechat/callback' && !callback.search && !callback.hash);
  } catch { return false; }
}
/** Opt-in for short private shares: guests may save trips (GUEST_CAN_SAVE=1). Off by default. */
export const guestCanSave = env => ['1', 'true'].includes(String(env.GUEST_CAN_SAVE || '').toLowerCase());
/** Guest sessions last one day unless AUTH_GUEST_SESSION_DAYS says otherwise (at most 30). */
function guestSessionSeconds(env) {
  const days = Math.floor(Number(env.AUTH_GUEST_SESSION_DAYS) || 1);
  return Math.min(30, Math.max(1, days)) * 86400;
}
function authOptions(request, env) {
  const configured = typeof env.AUTH_SECRET === 'string' && env.AUTH_SECRET.length >= 32;
  const development = env.AUTH_SMS_MODE === 'development' && localDevelopment(request);
  return {
    phone: { enabled: configured && (development || ['aliyun', 'aliyun-pnvs'].includes(env.AUTH_SMS_MODE) && smsConfigured(env)), mode: development ? 'development' : 'sms' },
    wechat: { enabled: configured && wechatConfigured(request, env) }, guest: { enabled: false }, password: { enabled: configured },
    debug: { enabled: configured && localDevelopment(request) },
    number: { enabled: configured && numberAuthOptions(request, env) },
  };
}

/** The cookie is authority. A stale cookie must never fall through to a different hosted identity. */
export async function resolveAccount(request, env) {
  const jar = cookies(request);
  if (jar[SESSION]) {
    const session = await env.DB.prepare('SELECT user_id FROM auth_sessions WHERE token_hash = ? AND expires_at > ?').bind(hash(jar[SESSION]), Date.now()).first();
    const account = session ? await getAccount(env.DB, session.user_id) : null;
    if (!developmentAccountAllowed(request, env, account)) return null;
    return account;
  }
  if (jar[SIGNED_OUT]) return null;
  // The local preview can inject its development identity. External access uses sessions.
  const legacy = localDevelopment(request) ? request.headers.get('oai-authenticated-user-id') : null;
  const account = legacy ? await ensureLegacyAccount(env.DB, legacy) : null;
  return developmentAccountAllowed(request, env, account) ? account : null;
}
async function sessionHeaders(request, env, account, passwordHash) {
  const token = random(), now = Date.now(), lifetime = account.kind === 'guest' ? guestSessionSeconds(env) : 30 * 86400;
  const statements = [passwordHash
    ? env.DB.prepare('INSERT INTO auth_sessions (token_hash,user_id,expires_at,created_at) SELECT ?,?,?,? FROM account_credentials WHERE user_id=? AND password_hash=?').bind(hash(token), account.id, now + lifetime * 1000, now, account.id, passwordHash)
    : env.DB.prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').bind(hash(token), account.id, now + lifetime * 1000, now)];
  const previous = cookies(request)[SESSION];
  if (previous) statements.push(env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(hash(previous)));
  const saved = await env.DB.batch(statements);
  if (!saved[0].meta.changes) throw new TripError(409, '密码已经更新，请重新登录。');
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', cookie(request, SESSION, token, lifetime, env));
  headers.append('Set-Cookie', cookie(request, SIGNED_OUT, '', 0, env));
  return headers;
}
async function rateLimit(env, key, maximum, milliseconds) {
  const now = Date.now();
  const row = await env.DB.prepare(`INSERT INTO auth_limits (key, count, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET count = CASE WHEN expires_at <= ? THEN 1 ELSE count + 1 END,
    expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
    WHERE expires_at <= ? OR count < ? RETURNING count`).bind(key, now + milliseconds, now, now, now, maximum).first();
  if (!row) throw new TripError(429, '操作有些频繁，请稍后再试。');
}
/**
 * The visitor's address for rate limits. On Cloudflare it is `cf-connecting-ip`.
 * Behind a local tunnel (cpolar) that header is absent, so every visitor would
 * share one 'unknown' bucket and the 5-guests-per-day limit applies to everyone.
 * `env.TRUSTED_PROXY_HEADER` (e.g. "x-forwarded-for") names a header the tunnel sets.
 */
function clientAddress(request, env) {
  // Checked first: local wrangler stamps cf-connecting-ip with the tunnel's own
  // 127.0.0.1. Proxies append the address they saw, so only the rightmost entry
  // comes from the trusted tunnel; entries to its left can be faked by the visitor.
  const forwarded = env.TRUSTED_PROXY_HEADER && request.headers.get(env.TRUSTED_PROXY_HEADER);
  const address = forwarded?.split(',').pop()?.trim();
  if (address) return address;
  const cloudflare = request.headers.get('cf-connecting-ip');
  if (cloudflare) return cloudflare;
  return localDevelopment(request) ? 'local' : 'unknown';
}
const clientKey = (request, env) => digest(env, `ip:${clientAddress(request, env)}`);

/**
 * Cross-site write guard. A tunnel ends HTTPS before reaching this server, so the
 * browser's Origin is https://host while request.url is http://host; only when
 * the tunnel is trusted is that https form of the same host accepted.
 */
export function sameOrigin(request, env) {
  const origin = request.headers.get('origin'), url = new URL(request.url);
  return origin === url.origin || Boolean(env.TRUSTED_PROXY_HEADER) && origin === `https://${url.host}`;
}
const phoneIdentity = (request, env, phone) => `${authOptions(request, env).phone.mode === 'development' ? 'development' : 'sms'}:${phone}`;

function phoneNumber(value) {
  if (typeof value !== 'string' || !/^1[3-9]\d{9}$/.test(value)) throw new TripError(400, '请输入有效的中国大陆手机号。');
  return value;
}
const generatedUsername = () => `p_${randomBytes(12).toString('hex')}`;
function requireUnbound(account) {
  if (!account) throw new TripError(401, '请先登录原账号，再绑定手机号。');
  if (account.phone_identity === 'development:debug') throw new TripError(400, '调试账号独立使用，请退出后注册正式账号。');
  if (hasBoundPhone(account)) throw new TripError(409, '当前账号已经绑定手机号。');
}
/** A code proves one phone, one purpose and (for binding/registration) the initiating account. */
async function verifyPhoneChallenge(request, env, input, purpose, targetUserId = null) {
  if (typeof input?.challengeId !== 'string' || typeof input?.code !== 'string' || !/^\d{6}$/.test(input.code)) throw new TripError(400, '请输入六位验证码。');
  await rateLimit(env, `verify:${clientKey(request, env)}`, 60, 3600000);
  const subject = input.phone === undefined ? null : phoneIdentity(request, env, phoneNumber(input.phone));
  const challenge = await env.DB.prepare(`UPDATE auth_challenges SET attempts=attempts+1
    WHERE id=? AND purpose=? AND target_user_id IS ? AND ready=1 AND consumed_at IS NULL AND expires_at>? AND attempts<5
    RETURNING phone_identity,code_hash`).bind(input.challengeId, purpose, targetUserId, Date.now()).first();
  if (!challenge || (subject && subject !== challenge.phone_identity)
    || (challenge.phone_identity.startsWith('development:') && !(localDevelopment(request) && env.AUTH_SMS_MODE === 'development'))
    || !equal(challenge.code_hash, digest(env, `${input.challengeId}:${challenge.phone_identity}:${input.code}`))) {
    throw new TripError(400, '验证码不正确或已失效，请重新获取。');
  }
  const consumed = await env.DB.prepare('UPDATE auth_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL AND ready=1 AND expires_at>? RETURNING id').bind(Date.now(), input.challengeId, Date.now()).first();
  if (!consumed) throw new TripError(400, '验证码已使用，请重新获取。');
  return challenge.phone_identity;
}

/** Register only after a verified provider identity; a new member may keep its own guest workspace id. */
async function memberAccount(env, field, subject, guestId) {
  if (!['phone_identity', 'wechat_subject'].includes(field)) throw new Error('Unsupported identity');
  let row = await env.DB.prepare(`SELECT id FROM accounts WHERE ${field} = ?`).bind(subject).first();
  if (!row && guestId) {
    await env.DB.prepare(`UPDATE OR IGNORE accounts SET kind = 'member', display_name = '旅行者', ${field} = ?, updated_at = ? WHERE id = ? AND kind = 'guest'`).bind(subject, Date.now(), guestId).run();
  }
  if (!row) {
    await env.DB.prepare(`INSERT OR IGNORE INTO accounts (id, kind, display_name, ${field}, created_at, updated_at) VALUES (?, 'member', '旅行者', ?, ?, ?)`).bind(`u_${randomUUID()}`, subject, Date.now(), Date.now()).run();
    row = await env.DB.prepare(`SELECT id FROM accounts WHERE ${field} = ?`).bind(subject).first();
  }
  if (!row) throw new TripError(503, '账号暂时未能建立，请重新登录。');
  return getAccount(env.DB, row.id);
}
export async function consumeGuestTurn(env, account) {
  if (account?.kind !== 'guest') return;
  const max = Math.max(1, Math.min(100, Number(env.AUTH_GUEST_MAX_TURNS) || 30));
  const row = await env.DB.prepare("UPDATE accounts SET guest_turns = guest_turns + 1 WHERE id = ? AND kind = 'guest' AND guest_turns < ? RETURNING id").bind(account.id, max).first();
  if (!row) throw new TripError(403, '本次游客试用次数已用完，登录后可以继续。', { code: 'LOGIN_REQUIRED' });
}

/** Everything stored under one account, children before the rows they reference, in one batch. */
export async function deleteAccountData(db, userId) {
  const mine = 'SELECT id FROM trips WHERE owner = ?', jobs = 'SELECT id FROM agent_jobs WHERE user_id = ?';
  const statements = [
    [`DELETE FROM trip_votes WHERE user_id = ? OR trip_id IN (${mine})`, userId, userId],
    [`DELETE FROM trip_comments WHERE author = ? OR trip_id IN (${mine})`, userId, userId],
    ['DELETE FROM trips WHERE owner = ?', userId],
    ['DELETE FROM travel_profiles WHERE user_id = ?', userId],
    [`DELETE FROM agent_job_parts WHERE job_id IN (${jobs})`, userId],
    [`DELETE FROM agent_job_events WHERE job_id IN (${jobs})`, userId],
    ['DELETE FROM agent_jobs WHERE user_id = ?', userId],
    ['DELETE FROM auth_challenges WHERE target_user_id = ? OR phone_identity = (SELECT phone_identity FROM accounts WHERE id = ?)', userId, userId],
    ['DELETE FROM auth_sessions WHERE user_id = ?', userId],
    ['DELETE FROM account_login_events WHERE user_id = ?', userId],
    ['DELETE FROM account_credentials WHERE user_id = ?', userId],
    ['DELETE FROM accounts WHERE id = ?', userId],
  ];
  await db.batch(statements.map(([sql, ...values]) => db.prepare(sql).bind(...values)));
}

export async function handleAuth(request, env, readBody) {
  const url = new URL(request.url), path = url.pathname;
  if (!path.startsWith('/api/auth/')) return null;
  if (path === '/api/auth/options' && request.method === 'GET') return json(200, authOptions(request, env));
  secret(env);
  if (path.startsWith('/api/auth/number/') && request.method === 'POST') {
    if (!numberAuthOptions(request, env)) throw new TripError(503, '本机号码登录尚未配置，请使用短信登录。');
    await rateLimit(env, `number:${clientKey(request, env)}`, 20, 3600000);
    if (path === '/api/auth/number/start') return json(200, await numberAuthTokens(env));
    if (path === '/api/auth/number/verify') {
      const input = await readBody(request, 12000);
      const phone = await numberAuthPhone(env, input?.spToken);
      const previous = await resolveAccount(request, env);
      if (previous && accountView(previous).requiresPhoneBinding) throw new TripError(403, '请通过短信补绑原账号手机号。', { code: 'PHONE_REQUIRED' });
      const account = await memberAccount(env, 'phone_identity', `sms:${phone}`, null);
      return Response.json({ account: accountView(account) }, { headers: await sessionHeaders(request, env, account) });
    }
    throw new TripError(404, '登录入口不存在。');
  }
  if (path === '/api/auth/debug' && request.method === 'POST') {
    if (!authOptions(request, env).debug.enabled) throw new TripError(404, '调试入口仅在本机开发环境开放。');
    const now = Date.now();
    await env.DB.prepare("INSERT OR IGNORE INTO accounts (id,kind,display_name,phone_identity,created_at,updated_at) VALUES (?,'member','本地调试','development:debug',?,?)").bind(`d_${randomUUID()}`, now, now).run();
    const row = await env.DB.prepare("SELECT id FROM accounts WHERE phone_identity='development:debug'").first();
    const account = await getAccount(env.DB, row.id);
    return Response.json({ account: accountView(account) }, { headers: await sessionHeaders(request, env, account) });
  }
  if (path.startsWith('/api/auth/password/') && request.method === 'POST') {
    const input = await readBody(request, 4000), action = path.slice('/api/auth/password/'.length);
    if (!['register', 'login', 'recover', 'change'].includes(action)) throw new TripError(404, '登录入口不存在。');
    await rateLimit(env, `password:ip:${clientKey(request, env)}`, 30, 900000);
    const previous = await resolveAccount(request, env);
    if (action === 'register') {
      if (previous && (hasBoundPhone(previous) || accountView(previous).debug)) throw new TripError(409, '当前账号已经登录，请退出后注册新账号。');
      if (previous?.username) throw new TripError(409, '原账号已有密码，请直接补绑手机号。');
      const name = input?.username ? username(input.username) : generatedUsername();
      const encoded = await hashPassword(input?.password);
      await rateLimit(env, `register:${clientKey(request, env)}`, 5, 86400000);
      const subject = await verifyPhoneChallenge(request, env, input, 'register', previous?.id || null);
      const id = previous?.id || `u_${randomUUID()}`, now = Date.now();
      const statements = previous
        ? [env.DB.prepare("UPDATE accounts SET kind='member',phone_identity=?,updated_at=? WHERE id=? AND phone_identity IS NULL").bind(subject, now, id)]
        : [env.DB.prepare("INSERT INTO accounts (id,kind,display_name,phone_identity,created_at,updated_at) VALUES (?,'member','旅行者',?,?,?)").bind(id, subject, now, now)];
      statements.push(
        env.DB.prepare("INSERT INTO account_credentials (user_id,username,password_hash,recovery_hash,updated_at) SELECT id,?,?,?,? FROM accounts WHERE id=? AND phone_identity=?").bind(name, encoded, '', now, id, subject),
        env.DB.prepare('DELETE FROM auth_sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM account_credentials WHERE user_id=? AND password_hash=?)').bind(id, id, encoded),
      );
      try {
        const registered = await env.DB.batch(statements);
        if (!registered[1].meta.changes) throw new TripError(409, '账号绑定状态已变化，请重新登录。');
      }
      catch (error) {
        if (/UNIQUE|constraint/i.test(String(error.message))) throw new TripError(409, '手机号或账号名已经注册，请直接登录。');
        throw error;
      }
      const account = await getAccount(env.DB, id);
      return Response.json({ account: accountView(account) }, { headers: await sessionHeaders(request, env, account, encoded) });
    }
    if (action === 'recover') {
      const encoded = await hashPassword(input?.newPassword);
      const subject = await verifyPhoneChallenge(request, env, input, 'reset');
      const row = await env.DB.prepare('SELECT id FROM accounts WHERE phone_identity=?').bind(subject).first();
      if (!row) throw new TripError(400, '该手机号尚未注册，请先注册账号。');
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO account_credentials (user_id,username,password_hash,recovery_hash,updated_at) VALUES (?,?,?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET password_hash=excluded.password_hash,recovery_hash='',updated_at=excluded.updated_at`)
          .bind(row.id, generatedUsername(), encoded, '', Date.now()),
        env.DB.prepare('DELETE FROM auth_sessions WHERE user_id=?').bind(row.id),
      ]);
      const account = await getAccount(env.DB, row.id);
      return Response.json({ account: accountView(account) }, { headers: await sessionHeaders(request, env, account, encoded) });
    }
    if (action === 'change' && !previous) throw new TripError(401, '请先登录。');
    if (action === 'change' && !hasBoundPhone(previous)) throw new TripError(403, '请先绑定手机号。', { code: 'PHONE_REQUIRED' });
    const name = action === 'login' ? String(input?.username || '').trim().toLowerCase() : null;
    if (name) await rateLimit(env, `password:name:${digest(env, name)}`, 10, 900000);
    const credential = action === 'change'
      ? await env.DB.prepare('SELECT * FROM account_credentials WHERE user_id=?').bind(previous.id).first()
      : /^1[3-9]\d{9}$/.test(name || '')
        ? await env.DB.prepare('SELECT c.* FROM account_credentials c JOIN accounts a ON a.id=c.user_id WHERE a.phone_identity=? OR (c.username=? AND a.phone_identity IS NULL) ORDER BY a.phone_identity IS NULL LIMIT 1').bind(phoneIdentity(request, env, name), name).first()
        : await env.DB.prepare('SELECT * FROM account_credentials WHERE username=?').bind(username(name)).first();
    if (!await verifyPassword(input?.password, credential?.password_hash)) throw new TripError(400, '手机号、账号名或密码不正确。');
    let currentHash = credential.password_hash;
    if (action === 'change') {
      const encoded = await hashPassword(input?.newPassword);
      const updated = await env.DB.batch([
        env.DB.prepare("UPDATE account_credentials SET password_hash=?,recovery_hash='',updated_at=? WHERE user_id=? AND password_hash=?")
          .bind(encoded, Date.now(), credential.user_id, credential.password_hash),
        env.DB.prepare('DELETE FROM auth_sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM account_credentials WHERE user_id=? AND password_hash=?)').bind(credential.user_id, credential.user_id, encoded),
      ]);
      if (!updated[0].meta.changes) throw new TripError(409, '密码已经更新，请重新登录。');
      currentHash = encoded;
    }
    const account = await getAccount(env.DB, credential.user_id);
    // Older accounts can authenticate only to bind a phone; business APIs remain locked.
    return Response.json({ account: accountView(account) }, { headers: await sessionHeaders(request, env, account, currentHash) });
  }
  if (path === '/api/auth/code' && request.method === 'POST') {
    const input = await readBody(request, 2000), phone = phoneNumber(input?.phone), purpose = input?.purpose || 'login';
    if (!['login', 'register', 'bind', 'reset'].includes(purpose)) throw new TripError(400, '验证码用途不正确。');
    const options = authOptions(request, env);
    if (!options.phone.enabled) throw new TripError(503, '短信服务尚未开通，请稍后再试。');
    const previous = await resolveAccount(request, env);
    if (purpose === 'bind') requireUnbound(previous);
    if (purpose === 'register' && previous && (hasBoundPhone(previous) || previous.username || accountView(previous).debug)) throw new TripError(409, '当前账号已注册，请补绑手机号或退出后注册新账号。');
    const subject = phoneIdentity(request, env, phone), key = digest(env, subject);
    await rateLimit(env, `sms:ip:${clientKey(request, env)}`, 20, 3600000);
    const owner = await env.DB.prepare('SELECT id FROM accounts WHERE phone_identity=?').bind(subject).first();
    if (['register', 'bind'].includes(purpose) && owner) throw new TripError(409, '这个手机号已绑定其他账号，请使用该手机号登录。');
    if (purpose === 'reset' && !owner) throw new TripError(400, '该手机号尚未注册，请先注册账号。');
    await rateLimit(env, `sms:phone-hour:${key}`, 5, 3600000);
    await rateLimit(env, `sms:phone-minute:${key}`, 1, 60000);
    const target = ['register', 'bind'].includes(purpose) ? previous?.id || null : null;
    const id = randomUUID(), code = String(randomInt(0, 1000000)).padStart(6, '0'), now = Date.now();
    await env.DB.prepare('INSERT INTO auth_challenges (id,phone_identity,code_hash,expires_at,created_at,purpose,target_user_id) VALUES (?,?,?,?,?,?,?)').bind(id, subject, digest(env, `${id}:${subject}:${code}`), now + 300000, now, purpose, target).run();
    if (options.phone.mode !== 'development') await sendSms(env, phone, code, purpose);
    await env.DB.batch([
      env.DB.prepare('UPDATE auth_challenges SET ready=0 WHERE phone_identity=? AND purpose=? AND id!=?').bind(subject, purpose, id),
      env.DB.prepare('UPDATE auth_challenges SET ready=1 WHERE id=?').bind(id),
    ]);
    return json(200, { challengeId: id, retryAfter: 60, expiresIn: 300, ...(options.phone.mode === 'development' ? { developmentCode: code } : {}) });
  }
  if (path === '/api/auth/phone/bind' && request.method === 'POST') {
    const previous = await resolveAccount(request, env);
    requireUnbound(previous);
    const subject = await verifyPhoneChallenge(request, env, await readBody(request, 2000), 'bind', previous.id);
    const updated = await env.DB.batch([
      env.DB.prepare("UPDATE OR IGNORE accounts SET phone_identity=?,kind='member',updated_at=? WHERE id=? AND phone_identity IS NULL").bind(subject, Date.now(), previous.id),
      env.DB.prepare('DELETE FROM auth_sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND phone_identity=?)').bind(previous.id, previous.id, subject),
    ]);
    if (!updated[0].meta.changes) throw new TripError(409, '手机号已经绑定，请刷新或使用该手机号登录。');
    const account = await getAccount(env.DB, previous.id);
    return Response.json({ account: accountView(account) }, { headers: await sessionHeaders(request, env, account) });
  }
  if (path === '/api/auth/verify' && request.method === 'POST') {
    const subject = await verifyPhoneChallenge(request, env, await readBody(request, 2000), 'login');
    const previous = await resolveAccount(request, env);
    const account = await memberAccount(env, 'phone_identity', subject, previous?.kind === 'guest' ? previous.id : null);
    return Response.json({ account: accountView(account) }, { headers: await sessionHeaders(request, env, account) });
  }
  if (path === '/api/auth/guest' && request.method === 'POST') {
    throw new TripError(403, '请验证手机号后登录，已有游客资料会在补绑后保留。', { code: 'PHONE_REQUIRED' });
  }
  if (path === '/api/auth/logout' && request.method === 'POST') {
    const token = cookies(request)[SESSION];
    if (token) await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(hash(token)).run();
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    headers.append('Set-Cookie', cookie(request, SESSION, '', 0, env));
    headers.append('Set-Cookie', cookie(request, STATE, '', 0, env));
    headers.append('Set-Cookie', cookie(request, SIGNED_OUT, '1', 365 * 86400, env));
    return Response.json({ signedOut: true }, { headers });
  }
  if (path === '/api/auth/account/delete' && request.method === 'POST') {
    const account = await resolveAccount(request, env);
    if (!account) throw new TripError(401, '请先登录。');
    const input = await readBody(request, 1000);
    if (input?.confirm !== '注销') throw new TripError(400, '请输入“注销”两个字确认。');
    await deleteAccountData(env.DB, account.id);
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    headers.append('Set-Cookie', cookie(request, SESSION, '', 0, env));
    headers.append('Set-Cookie', cookie(request, STATE, '', 0, env));
    headers.append('Set-Cookie', cookie(request, SIGNED_OUT, '1', 365 * 86400, env));
    return Response.json({ deleted: true }, { headers });
  }
  if (path === '/api/auth/wechat/start' && request.method === 'GET') {
    if (!wechatConfigured(request, env)) throw new TripError(503, '微信登录尚未配置，请使用手机登录。');
    await rateLimit(env, `wechat:${clientKey(request, env)}`, 30, 3600000);
    const state = random(), previous = await resolveAccount(request, env);
    await env.DB.prepare('INSERT INTO auth_oauth_states (state_hash, return_to, guest_id, expires_at) VALUES (?, ?, ?, ?)').bind(hash(state), safeReturn(url.searchParams.get('return_to')), previous?.kind === 'guest' ? previous.id : null, Date.now() + 300000).run();
    const target = new URL('https://open.weixin.qq.com/connect/qrconnect');
    target.search = new URLSearchParams({ appid: env.WECHAT_APP_ID, redirect_uri: env.WECHAT_REDIRECT_URI, response_type: 'code', scope: 'snsapi_login', state }).toString();
    target.hash = 'wechat_redirect';
    return new Response(null, { status: 302, headers: { Location: target.href, 'Cache-Control': 'no-store', 'Set-Cookie': cookie(request, STATE, state, 300, env) } });
  }
  if (path === '/api/auth/wechat/callback' && request.method === 'GET') {
    try {
      if (!wechatConfigured(request, env)) throw new Error('Not configured');
      const state = url.searchParams.get('state'), code = url.searchParams.get('code');
      if (!code || !state || !equal(state, cookies(request)[STATE])) throw new Error('Invalid state');
      const flow = await env.DB.prepare('DELETE FROM auth_oauth_states WHERE state_hash = ? AND expires_at > ? RETURNING return_to, guest_id').bind(hash(state), Date.now()).first();
      if (!flow) throw new Error('Expired state');
      const target = new URL('https://api.weixin.qq.com/sns/oauth2/access_token');
      target.search = new URLSearchParams({ appid: env.WECHAT_APP_ID, secret: env.WECHAT_APP_SECRET, code, grant_type: 'authorization_code' }).toString();
      const response = await fetch(target, { signal: AbortSignal.timeout(15000) }), result = await response.json();
      if (!response.ok || result.errcode || !result.access_token || typeof result.openid !== 'string' || !result.openid) throw new Error('Exchange failed');
      const previous = await resolveAccount(request, env);
      const guestId = previous?.kind === 'guest' && previous.id === flow.guest_id ? previous.id : null;
      const account = await memberAccount(env, 'wechat_subject', `${env.WECHAT_APP_ID}:${result.openid}`, guestId);
      const headers = await sessionHeaders(request, env, account);
      headers.set('Location', safeReturn(flow.return_to));
      headers.set('Referrer-Policy', 'no-referrer');
      headers.append('Set-Cookie', cookie(request, STATE, '', 0, env));
      return new Response(null, { status: 302, headers });
    } catch {
      return new Response(null, { status: 302, headers: { Location: '/login?auth_error=wechat', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': cookie(request, STATE, '', 0, env) } });
    }
  }
  return json(404, { error: '登录入口不存在。' });
}
