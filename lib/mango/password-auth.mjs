import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { TripError } from './trip-document.mjs';

const parameters = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const derive = (value, salt) => new Promise((resolve, reject) => scrypt(value, salt, 32, parameters, (error, key) => error ? reject(error) : resolve(key)));
export function username(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[a-z0-9_]{3,32}$/.test(name)) throw new TripError(400, '账号请使用 3–32 位字母、数字或下划线。');
  return name;
}
function password(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) throw new TripError(400, '密码请使用 10–128 个字符。');
  return value;
}
export async function hashPassword(value) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password(value), salt);
  return `scrypt-v1:${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(value, saved) {
  // A missing account still performs the same password derivation.
  const parts = typeof saved === 'string' ? saved.split(':') : [];
  const salt = parts[0] === 'scrypt-v1' ? parts[1] : '00000000000000000000000000000000';
  const key = await derive(typeof value === 'string' ? value.slice(0, 128) : '', salt);
  const expected = Buffer.from(parts[2] || '00'.repeat(32), 'hex');
  return parts[0] === 'scrypt-v1' && expected.length === key.length && timingSafeEqual(key, expected);
}
