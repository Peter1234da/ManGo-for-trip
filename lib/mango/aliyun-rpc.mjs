import { createHash, createHmac, randomUUID } from 'node:crypto';
const hash = value => createHash('sha256').update(value).digest('hex');
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export async function aliyunRpc(host, action, parameters, accessKeyId, accessKeySecret) {
  const query = Object.entries(parameters)
    .sort(([a], [b]) => a < b ? -1 : 1).map(([key, value]) => `${encode(key)}=${encode(value)}`).join('&');
  const headers = {
    host, 'x-acs-action': action, 'x-acs-version': '2017-05-25',
    'x-acs-date': new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    'x-acs-signature-nonce': randomUUID(), 'x-acs-content-sha256': hash(''),
  };
  const names = Object.keys(headers).sort(), signed = names.join(';');
  const canonical = ['POST', '/', query, names.map(key => `${key}:${headers[key]}\n`).join(''), signed, hash('')].join('\n');
  const signature = createHmac('sha256', accessKeySecret).update(`ACS3-HMAC-SHA256\n${hash(canonical)}`).digest('hex');
  headers.Authorization = `ACS3-HMAC-SHA256 Credential=${accessKeyId},SignedHeaders=${signed},Signature=${signature}`;
  const response = await fetch(`https://${host}/?${query}`, { method: 'POST', headers, signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  if (!response.ok || result.Code !== 'OK') throw new Error('Aliyun request failed');
  return result;
}
