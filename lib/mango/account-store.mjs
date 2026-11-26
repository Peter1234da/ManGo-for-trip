import { Buffer } from 'node:buffer';
import { AVATAR_PRESETS, AVATAR_MAX_BYTES } from './avatar-presets.mjs';
import { TripError } from './trip-document.mjs';

const columns = 'a.id, a.kind, a.display_name, a.phone_identity, a.avatar_preset, a.avatar_revision, c.username';
export const hasBoundPhone = row => /^(sms|development):1[3-9]\d{9}$/.test(row?.phone_identity || '');
export async function getAccount(db, id) {
  return db.prepare(`SELECT ${columns} FROM accounts a LEFT JOIN account_credentials c ON c.user_id=a.id WHERE a.id = ?`).bind(id).first();
}
export async function ensureLegacyAccount(db, id) {
  const existing = await getAccount(db, id);
  if (existing) return existing;
  await db.prepare("INSERT OR IGNORE INTO accounts (id, kind, display_name, created_at, updated_at) VALUES (?, 'member', '旅行者', ?, ?)").bind(id, Date.now(), Date.now()).run();
  return getAccount(db, id);
}
export function accountView(row) {
  if (!row) return null;
  const debug = row.phone_identity === 'development:debug';
  return {
    id: row.id, kind: row.kind, displayName: row.display_name, username: row.username || null,
    debug, hasPassword: Boolean(row.username), phoneBound: hasBoundPhone(row), requiresPhoneBinding: !debug && !hasBoundPhone(row),
    phoneMasked: hasBoundPhone(row) ? row.phone_identity.split(':')[1].replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2') : null,
    development: row.phone_identity?.startsWith('development:') || false,
    avatar: row.avatar_preset ? { kind: 'preset', preset: row.avatar_preset }
      : { kind: 'custom', url: `/api/account/avatar?u=${encodeURIComponent(row.id)}&v=${row.avatar_revision}` },
  };
}
export async function saveAvatar(db, id, input) {
  let preset = null, data = null;
  if (input?.kind === 'preset' && AVATAR_PRESETS.some(p => p.id === input.preset)) preset = input.preset;
  else if (input?.kind === 'custom' && typeof input.dataUrl === 'string') {
    const base64 = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(input.dataUrl)?.[1];
    if (!base64 || base64.length > Math.ceil(AVATAR_MAX_BYTES / 3) * 4) throw new TripError(400, '头像图片格式或大小不合适，请重新选择。');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length > AVATAR_MAX_BYTES || bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw new TripError(400, '请选择有效的头像图片。');
    data = `data:image/jpeg;base64,${bytes.toString('base64')}`;
  } else throw new TripError(400, '请选择一个头像。');
  await db.prepare('UPDATE accounts SET avatar_preset = ?, avatar_data = ?, avatar_revision = avatar_revision + 1, updated_at = ? WHERE id = ?').bind(preset, data, Date.now(), id).run();
  return accountView(await getAccount(db, id));
}
export async function avatarResponse(db, user, url) {
  if (url.searchParams.get('u') !== user) throw new TripError(403, '头像账户已变化，请刷新页面。');
  const row = await db.prepare('SELECT avatar_data FROM accounts WHERE id = ?').bind(user).first();
  if (!row?.avatar_data) throw new TripError(404, '暂无自定义头像。');
  return new Response(Buffer.from(row.avatar_data.split(',')[1], 'base64'), { headers: {
    'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}
