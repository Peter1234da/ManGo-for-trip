// Keep these names aligned with .agents/skills/flyai/references/search-{train,flight}.md.
const searchArgs = Object.freeze([
  'origin', 'destination', 'dep-date', 'dep-date-start', 'dep-date-end',
  'back-date', 'back-date-start', 'back-date-end', 'journey-type',
  'seat-class-name', 'transport-no', 'transfer-city', 'dep-hour-start',
  'dep-hour-end', 'arr-hour-start', 'arr-hour-end', 'total-duration-hour',
  'max-price', 'sort-type',
]);

// Keep these names aligned with .agents/skills/flyai/references/search-hotel.md.
const hotelArgs = Object.freeze([
  'dest-name', 'key-words', 'poi-name', 'hotel-types', 'sort',
  'check-in-date', 'check-out-date', 'hotel-stars', 'hotel-bed-types', 'max-price',
]);

export const FLYAI_COMMAND_ARGS = Object.freeze({
  'search-train': searchArgs,
  'search-flight': searchArgs,
  'search-hotel': hotelArgs,
  // Keep aligned with .agents/skills/flyai/references/keyword-search.md.
  'keyword-search': Object.freeze(['query']),
});

/** The one argument each command cannot run without. */
export const FLYAI_REQUIRED_ARG = Object.freeze({
  'search-train': 'origin',
  'search-flight': 'origin',
  'search-hotel': 'dest-name',
  'keyword-search': 'query',
});

/** The same derivation runs in Node and workerd; no token is stored in configuration. */
export async function flyaiToken(secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode('mango-flyai-bridge-v1'));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
}
