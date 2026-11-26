// Curated site identity only. This does not certify the truth, currency or
// applicability of an individual statement. Never infer authority from titles.
const authorities = new Map([
  ['ynmuseum.org', { type: 'official', name: '云南省博物馆', reviewedAt: '2026-10-30', reference: 'https://www.ynmuseum.org/html/service/index.html' }],
  ['www.ynmuseum.org', { type: 'official', name: '云南省博物馆', reviewedAt: '2026-10-30', reference: 'https://www.ynmuseum.org/html/service/index.html' }],
]);

export function sourceAuthority(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (authorities.has(host)) return authorities.get(host);
  return /(^|\.)gov\.cn$/i.test(host) ? { type: 'official', name: host } : null;
}
