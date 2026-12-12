import { consumeServiceLimit } from './api-limits.mjs';
import { findKnownPlaces } from './known-places.mjs';
import { createOverseasPlaces } from './overseas-places.mjs';
import { TripError } from './trip-document.mjs';

export const servicesConfigured = env => Boolean(env.AMAP_SERVICE_KEY);

function poi(place) {
  const [lng, lat] = String(place.location || '').split(',').map(Number);
  return { id: place.id, name: place.name, address: typeof place.address === 'string' ? place.address : '',
    city: typeof place.cityname === 'string' ? place.cityname : '', adcode: place.adcode, lng, lat, source: 'amap', crs: 'GCJ-02' };
}

// One provider queue per runtime. A refusal applies only to the group of
// text searches that encountered it. Other trips and directions remain independent.
export function createMapService({
  fetchImpl = (...args) => fetch(...args), now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  overseas = createOverseasPlaces({ fetchImpl, now, sleep }),
} = {}) {
  let queue = Promise.resolve(), last = -Infinity;

  function waitForStart(signal, batch) {
    const check = () => {
      signal?.throwIfAborted();
      if (batch?.exhausted) throw batch.exhausted;
    };
    check();
    const turn = queue.then(async () => {
      check();
      const delay = last + 600 - now();
      if (delay > 0) await sleep(delay);
      check();
      last = now();
    });
    queue = turn.catch(() => {});
    return turn;
  }

  async function amap(env, user, endpoint, params, signal, batch) {
    signal?.throwIfAborted();
    await consumeServiceLimit(env, user, 'map');
    if (!servicesConfigured(env)) throw new TripError(503, '高德地点与路线服务尚未配置，请补充 Web 服务 Key。');
    const url = new URL(endpoint, 'https://restapi.amap.com');
    for (const [key, value] of Object.entries({ ...params, key: env.AMAP_SERVICE_KEY, output: 'JSON' })) url.searchParams.set(key, String(value));
    for (let attempt = 0; attempt < 2; attempt++) {
      await waitForStart(signal, batch);
      const timeout = AbortSignal.timeout(18000);
      const response = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (!response.ok) throw new TripError(502, '高德服务暂时不可用，请稍后重试。');
      const data = await response.json();
      if (data.status === '1') return data;
      const code = String(data.infocode || '');
      if (code === '10021' && attempt === 0) continue;
      const error = new TripError(502, `高德返回 ${code}：${String(data.info || '请求未成功').slice(0, 100)}`);
      if (batch && (code === '10044' || code === '10003')) {
        batch.exhausted ??= error;
        throw batch.exhausted;
      }
      throw error;
    }
  }

  function placeSearch(env, user, limit) {
    const batch = {};
    async function isDomestic(city, signal) {
      const data = await amap(env, user, '/v3/config/district', { keywords: city, subdistrict: 0 }, signal);
      // 「东京」会命中黑龙江的东京城镇，不能只看前缀。
      const bare = city.trim().replace(/[市省]$/u, '');
      return (data.districts || []).some(item => item.level !== 'street' && String(item.name || '').startsWith(bare));
    }

    // A template that requires an exact Amap ID cannot use a substitute ID.
    async function findInAmap(query, city, signal) {
      const data = await amap(env, user, '/v3/place/text', {
        keywords: query, ...(city ? { city } : {}), citylimit: 'true', offset: limit, page: 1, extensions: 'base',
      }, signal, batch);
      return (data.pois || []).map(poi).filter(p => p.id && Number.isFinite(p.lng) && Number.isFinite(p.lat));
    }

    async function find(query, city, signal, localName = '') {
      signal?.throwIfAborted();
      const known = await findKnownPlaces(env.DB, query, city, limit);
      if (known.length) return known;
      if (city) {
        const abroad = await overseas.search(query, city, signal, isDomestic, localName).catch(() => []);
        signal?.throwIfAborted();
        if (abroad) { await consumeServiceLimit(env, user, 'map'); return abroad; }
      }
      try { return await findInAmap(query, city, signal); }
      catch (error) {
        if (!city || error !== batch.exhausted) throw error;
        const places = await overseas.searchDomestic(query, city, signal).catch(() => []);
        signal?.throwIfAborted();
        return places;
      }
    }
    return { find, findInAmap };
  }

  return { amap, placeSearch };
}
