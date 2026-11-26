import { TripError } from './trip-document.mjs';

export function limitSetting(env, key, fallback, maximum = 10000000) {
  const value = Number(env[key]);
  return Number.isFinite(value) && value >= 1 ? Math.min(maximum, Math.floor(value)) : fallback;
}

export async function consumeLimit(db, key, maximum, periodMs) {
  const now = Date.now();
  const row = await db.prepare(`INSERT INTO api_limits (key,count,expires_at) VALUES (?,1,?)
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,
    expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END
    WHERE expires_at<=? OR count<? RETURNING count`)
    .bind(key, now + periodMs, now, now, now, maximum).first();
  if (!row) throw new TripError(429, '请求有些频繁或今日额度已用完，请稍后再试。', { code: 'USAGE_LIMIT', retryAfter: Math.ceil(periodMs / 1000) });
}

export async function consumeServiceLimit(env, user, service) {
  const map = service === 'map';
  const prefix = map ? 'MAP' : service === 'flyai' ? 'FLYAI' : 'SEARCH';
  await consumeLimit(env.DB, `${service}:minute:${user}`, limitSetting(env, `${prefix}_REQUESTS_PER_MINUTE`, map ? 120 : 20), 60000);
  await consumeLimit(env.DB, `${service}:day:${user}`, limitSetting(env, `${prefix}_REQUESTS_PER_DAY`, map ? 3000 : 200), 86400000);
  await consumeLimit(env.DB, `${service}:global:minute`, limitSetting(env, `${prefix}_GLOBAL_REQUESTS_PER_MINUTE`, map ? 300 : 60), 60000);
}
