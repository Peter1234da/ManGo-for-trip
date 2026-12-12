import { randomBytes, randomUUID } from 'node:crypto';
import { normalizeTripDocument, TripError } from './trip-document.mjs';

const publicTrip = row => ({ ...JSON.parse(row.document), id: row.id, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at });

/**
 * Everything `TripJournal`'s card needs from a saved trip — cities in visiting
 * order, stop count, departure date, and compact photo-lookup clues per stop —
 * without shipping full item details, connections or evidence over the wire.
 */
export function summarizeTrip(trip) {
  const { items = [], extras, evidence, demo, ...meta } = trip;
  void extras; void evidence; void demo;
  const itemCities = [...new Set(items.map(item => item?.cityName).filter(Boolean))];
  const cities = itemCities.length ? itemCities : (trip.cityName ? [trip.cityName] : []);
  const startDate = trip.startDate || trip.departureDate || trip.date;
  const stops = items
    .filter(item => item && (item.type === 'place' || item.assetId))
    .map(item => ({
      type: item.type,
      name: item.name,
      ...(item.cardId ? { cardId: item.cardId } : {}),
      ...(item.placeId ? { placeId: item.placeId } : {}),
      ...(item.placeQuery ? { placeQuery: item.placeQuery } : {}),
      ...(item.assetId ? { assetId: item.assetId } : {}),
      ...(item.cityId ? { cityId: item.cityId } : {}),
      ...(item.cityName ? { cityName: item.cityName } : {}),
      ...(item.location?.name || item.location?.city ? {
        location: {
          ...(item.location.name ? { name: item.location.name } : {}),
          ...(item.location.city ? { city: item.location.city } : {}),
        },
      } : {}),
    }));
  return {
    ...meta,
    ...(startDate ? { startDate } : {}),
    itemCount: items.length,
    cities,
    stops,
  };
}

export function createCloudStore(db, owner, token) {
  if (!db) throw new TripError(503, '本地行程库尚未就绪。');
  if (!owner) throw new TripError(401, '请登录 ChatGPT 后打开你的旅行页面。');
  const countOwned = 'SELECT COUNT(*) AS total FROM trips WHERE owner = ?';
  async function find(id) {
    const row = await db.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first();
    if (!row) throw new TripError(404, '找不到这个行程。');
    return row;
  }
  function role(row) {
    if (row.owner === owner) return 'owner';
    if (token && token === row.edit_token) return 'editor';
    if (token && token === row.read_token) return 'viewer';
    throw new TripError(403, '当前账号没有这个行程的访问权限。');
  }
  return {
    async count() {
      const row = await db.prepare(countOwned).bind(owner).first();
      return row.total;
    },
    async historyForChat() {
      // Keep the full count even when only the last twelve cities are needed.
      const { results } = await db.prepare(`SELECT json_extract(document, '$.cityName') AS cityName,
        json_extract(document, '$.title') AS title, updated_at AS updatedAt, (${countOwned}) AS total
        FROM trips WHERE owner = ? ORDER BY updated_at DESC LIMIT 12`).bind(owner, owner).all();
      return { trips: results.map(({ cityName, title, updatedAt }) => ({ cityName, title, updatedAt })),
        tripCount: results[0]?.total ?? 0 };
    },
    async list() {
      const { results } = await db.prepare('SELECT id,document,revision,created_at,updated_at FROM trips WHERE owner = ? ORDER BY updated_at DESC').bind(owner).all();
      return { trips: results.map(row => summarizeTrip(publicTrip(row))) };
    },
    async create(input) {
      const document = normalizeTripDocument(input), id = randomUUID(), now = new Date().toISOString();
      await db.prepare('INSERT INTO trips (id, owner, document, revision, created_at, updated_at, read_token, edit_token) VALUES (?, ?, ?, 1, ?, ?, ?, ?)')
        .bind(id, owner, JSON.stringify(document), now, now, randomBytes(32).toString('hex'), randomBytes(32).toString('hex')).run();
      return { trip: { ...document, id, revision: 1, createdAt: now, updatedAt: now }, role: 'owner' };
    },
    async get(id) { const row = await find(id); return { trip: publicTrip(row), role: role(row) }; },
    async update(id, input) {
      const row = await find(id), access = role(row);
      if (access === 'viewer') throw new TripError(403, '这是只读链接，不能保存修改。');
      if (!Number.isInteger(input?.revision) || input.revision < 1) throw new TripError(400, '缺少有效的行程版本。');
      const document = normalizeTripDocument(input), updatedAt = new Date().toISOString();
      // Compare-and-swap is performed in D1, so simultaneous phone/desktop writes cannot overwrite each other.
      const result = await db.prepare('UPDATE trips SET document = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
        .bind(JSON.stringify(document), updatedAt, id, input.revision).run();
      if (!result.meta.changes) {
        const current = await find(id);
        throw new TripError(409, '行程已有新的修改，请先查看最新版本。', { code: 'REVISION_CONFLICT', trip: publicTrip(current), role: access });
      }
      return { trip: { ...document, id, revision: input.revision + 1, createdAt: row.created_at, updatedAt }, role: access };
    },
    async links(id) {
      const row = await find(id);
      if (role(row) !== 'owner') throw new TripError(403, '只有创建者可以获取分享链接。');
      return { viewPath: `/trip?trip=${id}#access=${row.read_token}`, editPath: `/trip?trip=${id}#access=${row.edit_token}`, localOnly: false, privateSite: true };
    },
  };
}
