import { handleAuth, resolveAccount, sameOrigin, guestCanSave } from './auth.mjs';
import { accountView, saveAvatar, avatarResponse } from './account-store.mjs';
import { createAgentJobs, isLocalWorker } from './agent-jobs.mjs';
import { consumeLimit, consumeServiceLimit, limitSetting } from './api-limits.mjs';
import { generateAiPosterPage, posterAiStatus } from './poster-ai.mjs';
import { transcribeSpeech, MAX_SPEECH_BYTES } from './voice-asr.mjs';
import { handleCollaboration } from './collaboration.mjs';
import { runAgent } from './agent.mjs';
import { standaloneMeter } from './model-budget.mjs';
import { modelConfigFromEnv, resolveModelConfig } from './model-provider.mjs';
import { searchConfig, webSearch } from './web-search.mjs';
import { createCloudStore } from './cloud-store.mjs';
import { scopedTravelerProfile } from './planning-brief.mjs';
import { createTravelProfileStore, profilePreferences } from './travel-profile.mjs';
import { needsOnboarding, saveOnboarding, withoutMeta } from './onboarding.mjs';
import { createKnowledgeService } from './knowledge-store.mjs';
import { TripError } from './trip-document.mjs';
import { fetchWeather } from './weather.mjs';
import { yunnanPhotos, resolveYunnan } from './yunnan.mjs';
import { libraryStatus, searchCardLibrary, searchMaterialLibrary } from './agent-catalog.mjs';
import { serveTravelPhoto } from './travel-photos.mjs';
import { exploreCity } from './explore.mjs';
import { searchFlyaiHotels } from './flyai.mjs';
import { STAY_MOODS, stayHotelProfile } from './staycation.mjs';
import { buildStayPicks } from './stay-picks.mjs';
import { createOverseasPlaces } from './overseas-places.mjs';
import { findKnownPlaces } from './known-places.mjs';
/** 发现页住宿结果的短缓存：飞猪查询慢，来回翻分类不必每次都等。 */
const hotelCache = new Map();

const json = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const notFoundPage = () => new Response(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>页面不存在 · 走你！</title><link rel="icon" href="/mascot/tuan-icon.png"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fffcf6;color:#3a2306;font-family:system-ui,-apple-system,"PingFang SC",sans-serif;text-align:center}img{width:96px;height:96px}h1{font-size:20px;margin:16px 0 8px}p{margin:0 0 24px;color:#8a6a3d;font-size:14px}a{display:inline-block;padding:12px 28px;border-radius:999px;background:#ffb21f;color:#3a2306;text-decoration:none;font-weight:600}</style></head><body><main><img src="/mascot/tuan-avatar-128.png" alt=""><h1>这个页面走丢了</h1><p>链接可能写错了，或者内容已经不在了。</p><a href="/">回到首页</a></main></body></html>`, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const mapConfigured = env => Boolean(env.AMAP_JS_KEY && env.AMAP_SECURITY_CODE);
const servicesConfigured = env => Boolean(env.AMAP_SERVICE_KEY);
let amapStartQueue = Promise.resolve(), lastAmapStart = 0;
function waitForAmapStart(signal) {
  // Share one start queue across place searches and road requests in this runtime.
  const turn = amapStartQueue.then(async () => {
    signal?.throwIfAborted();
    const delay = Math.max(0, lastAmapStart + 600 - Date.now());
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    signal?.throwIfAborted();
    lastAmapStart = Date.now();
  });
  amapStartQueue = turn.catch(() => {});
  return turn;
}
const modelConfig = modelConfigFromEnv;
function modelStatus(env) {
  const config = modelConfig(env);
  try {
    const resolved = resolveModelConfig(config);
    return { provider: resolved.providerLabel, configured: Boolean(config.key), model: resolved.model };
  } catch { return { provider: config.provider, configured: false, model: null, configurationError: true }; }
}
async function body(request, limit = 512000) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new TripError(400, '请使用 JSON 请求。');
  const reader = request.body?.getReader();
  if (!reader) throw new TripError(400, '请求内容为空。');
  const chunks = []; let size = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > limit) { await reader.cancel(); throw new TripError(413, '本次内容过长，请缩短后重试。'); } chunks.push(value); }
  const joined = new Uint8Array(size); let offset = 0; for (const part of chunks) { joined.set(part, offset); offset += part.length; }
  try { return JSON.parse(new TextDecoder().decode(joined)); } catch { throw new TripError(400, '请求格式不正确。'); }
}
async function amap(env, user, endpoint, params, signal) {
  await consumeServiceLimit(env, user, 'map');
  if (!servicesConfigured(env)) throw new TripError(503, '高德地点与路线服务尚未配置，请补充 Web 服务 Key。');
  const url = new URL(endpoint, 'https://restapi.amap.com');
  for (const [key, value] of Object.entries({ ...params, key: env.AMAP_SERVICE_KEY, output: 'JSON' })) url.searchParams.set(key, String(value));
  for (let attempt = 0; attempt < 2; attempt++) {
    await waitForAmapStart(signal);
    const timeout = AbortSignal.timeout(18000);
    const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) throw new TripError(502, '高德服务暂时不可用，请稍后重试。');
    const data = await response.json();
    if (data.status === '1') return data;
    if (String(data.infocode) === '10021' && attempt === 0) continue;
    throw new TripError(502, `高德返回 ${data.infocode || ''}：${String(data.info || '请求未成功').slice(0, 100)}`);
  }
}
/** 名字对得上的那家（互相包含，忽略括号里的分店名）的照片，改成 https 地址。 */
export function placePhotos(pois, name) {
  const bare = value => String(value || '').replace(/[（(].*?[)）]/g, '').replace(/\s/g, '');
  const want = bare(name);
  const match = (Array.isArray(pois) ? pois : []).find(item => { const got = bare(item?.name); return got && want && (got.includes(want) || want.includes(got)); });
  return (match?.photos || []).map(photo => String(photo?.url || '').replace(/^http:/, 'https:')).filter(src => /^https:\/\//.test(src)).slice(0, 6);
}
const overseasPlaces = createOverseasPlaces();
const domesticCities = new Map();
/** 高德的行政区里查得到这座城市就算国内（含港澳台）。查不动时按国内处理，照旧走高德。 */
function domesticCity(env, user) {
  return async (city, signal) => {
    const key = String(city || '').trim();
    if (!domesticCities.has(key)) {
      // 高德按前缀模糊匹配：「东京」会命中黑龙江的东京城镇。只认省、市、区县一级且名字对得上的。
      const bare = key.replace(/[市省]$/u, '');
      const pending = amap(env, user, '/v3/config/district', { keywords: key, subdistrict: 0 }, signal)
        .then(data => (data.districts || []).some(item => item.level !== 'street' && String(item.name || '').startsWith(bare)), () => true);
      domesticCities.set(key, pending);
      if (domesticCities.size > 500) domesticCities.delete(domesticCities.keys().next().value);
    }
    return domesticCities.get(key);
  };
}
/** 已核对的本地坐标优先，缺失时再判断应向哪个地图服务查询。 */
async function findPlaces(env, user, query, city, signal, offset, localName = '') {
  const known = await findKnownPlaces(env.DB, query, city, offset);
  if (known.length) return known;
  if (city) {
    const abroad = await overseasPlaces.search(query, city, signal, domesticCity(env, user), localName)
      .catch(error => { console.warn('[overseas-places]', city, query, error?.message || error); return []; });
    if (abroad) { await consumeServiceLimit(env, user, 'map'); return abroad; }
  }
  let data;
  try {
    data = await amap(env, user, '/v3/place/text', { keywords: query, ...(city ? { city } : {}), citylimit: 'true', offset, page: 1, extensions: 'base' }, signal);
  } catch (error) {
    // 高德搜索额度用完（10044 当日、10003 访问量超限）时，国内地点改查 OpenStreetMap，别让整趟行程都「位置待定」。
    if (!city || !/高德返回 (?:10044|10003)/.test(String(error?.message))) throw error;
    console.warn('[places] 高德额度用完，改查 OpenStreetMap', city, query);
    return overseasPlaces.searchDomestic(query, city, signal).catch(() => []);
  }
  return (data.pois || []).map(poi).filter(p => p.id && Number.isFinite(p.lng) && Number.isFinite(p.lat));
}
function poi(p) { const [lng, lat] = String(p.location || '').split(',').map(Number); return { id: p.id, name: p.name, address: typeof p.address === 'string' ? p.address : '', city: typeof p.cityname === 'string' ? p.cityname : '', adcode: p.adcode, lng, lat, source: 'amap', crs: 'GCJ-02' }; }
function coordinate(value) { if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite) || Math.abs(value[0]) > 180 || Math.abs(value[1]) > 90) throw new TripError(400, '缺少有效地点坐标。'); return value.map(v => v.toFixed(6)).join(','); }

async function executeAgentRequest(input, env, account, signal, callbacks) {
  const user = account.id;
  const config = { ...modelConfig(env), web: { ...searchConfig(env), beforeRequest: () => consumeServiceLimit(env, user, 'search') },
    flyai: { url: env.FLYAI_BRIDGE_URL, secret: env.AUTH_SECRET, beforeRequest: () => consumeServiceLimit(env, user, 'flyai') } };
  // Identity comes from the verified session, never from browser context.
  // Resolve storage lazily so a memory outage can be reported without losing the conversation.
  // Bookkeeping entries (meta.*) stay out of the model's view; the store still keeps them on every write.
  const profileStore = {
    get: async () => withoutMeta(await createTravelProfileStore(env.DB, user).get()),
    update: async (change, userText) => {
      try { return withoutMeta(await createTravelProfileStore(env.DB, user).update(change, userText)); }
      catch (error) { if (error?.details?.profile) error.details.profile = withoutMeta(error.details.profile); throw error; }
    },
  };
  const knownTrips = await (async () => {
    try { const { trips } = await createCloudStore(env.DB, user).list(12); return trips; }
    catch { return []; }
  })();
  const searchPlaces = (query, city, signal, localName) => findPlaces(env, user, query, city, signal, 5, localName);
  const searchRoute = async ({ from, to, mode }, signal) => {
    if (!['walking', 'driving'].includes(mode)) throw new TripError(400, '请选择驾车或步行。');
    const data = await amap(env, user, `/v5/direction/${mode}`, {
      origin: coordinate([from.lng, from.lat]), destination: coordinate([to.lng, to.lat]),
      ...(from.id ? { origin_id: from.id } : {}), ...(to.id ? { destination_id: to.id } : {}), show_fields: 'cost',
    }, signal);
    const route = data.route?.paths?.[0];
    if (!route || !Number.isFinite(Number(route.distance))) return { status: 'unavailable', error: '高德没有返回可用路线，交通耗时待核实。' };
    const calculatedAt = new Date().toISOString(), distance = Number(route.distance);
    const duration = Number.isFinite(Number(route.cost?.duration)) && Number(route.cost?.duration) > 0 ? Number(route.cost.duration) : null;
    const link = new URL('https://uri.amap.com/navigation');
    link.searchParams.set('from', `${from.lng},${from.lat},${from.name}`);
    link.searchParams.set('to', `${to.lng},${to.lat},${to.name}`);
    link.searchParams.set('mode', mode === 'driving' ? 'car' : 'walk');
    link.searchParams.set('src', 'mango'); link.searchParams.set('callnative', '0');
    const excerpt = `高德当前${mode === 'driving' ? '驾车' : '步行'}估算：${from.name} → ${to.name}；道路距离 ${distance} 米${duration ? `；预计耗时 ${duration} 秒` : '；未返回耗时'}。仅代表本次查询，不保证出行当天路况。`;
    return { status: 'ok', distance, duration, source: 'amap', calculatedAt, sources: [{
      id: `amap-route-${Date.now()}-${from.id}-${to.id}`, title: `高德路线：${from.name} → ${to.name}`,
      url: link.href, excerpt, sourceType: 'operator', provider: 'amap', siteName: '高德地图',
      publishedAt: null, collectedAt: calculatedAt, queriedAt: calculatedAt,
      validFrom: calculatedAt.slice(0, 10), validUntil: calculatedAt.slice(0, 10),
    }] };
  };
  const knowledgeService = createKnowledgeService({ db: env.DB });
  return runAgent(input, config, signal, { searchPlaces, searchRoute, profileStore, knowledgeService, trips: knownTrips, cacheScope: user, ...callbacks });
}

export async function handleRequest(request, env) {
  const url = new URL(request.url), path = url.pathname;
  if (path === '/internal/agent/work') {
    if (request.method !== 'POST' || !isLocalWorker(request, env)) return json(403, { error: '仅本机生成服务可访问。' });
    try { return await createAgentJobs(env).work((input, account, signal, callbacks) => executeAgentRequest(input, env, account, signal, callbacks), request.signal, { wait: true }); }
    catch { return json(503, { error: '生成服务暂时不可用。' }); }
  }
  if (path.startsWith('/travel-assets/') && ['GET', 'HEAD'].includes(request.method)) {
    return serveTravelPhoto(request, env);
  }
  if (['POST', 'PUT'].includes(request.method) && !sameOrigin(request, env)) return json(403, { error: '请从旅行页面操作。' });
  try {
    const auth = await handleAuth(request, env, body);
    if (auth) return auth;
    const account = await resolveAccount(request, env), user = account?.id || null;
    if (path === '/api/session' && request.method === 'GET') return json(200, { userId: user, account: account ? { ...accountView(account), canSave: account.kind !== 'guest' || guestCanSave(env) } : null });
    const expectedAccount = request.headers.get('x-mango-account');
    if (path.startsWith('/api/') && expectedAccount !== null && expectedAccount !== encodeURIComponent(user || '')) return json(409, { code: 'ACCOUNT_CHANGED', error: '登录账户已变化，请重新打开当前账户的内容。' });
    const safeRead = request.method === 'GET' && ['/api/agent/status', '/api/poster/status', '/api/config', '/api/health'].includes(path);
    if ((path.startsWith('/api/') || path.startsWith('/_AMapService/')) && !user && !safeRead) return json(401, { error: '请先登录。' });
    if (path === '/api/account' && request.method === 'GET') return json(200, { account: accountView(account) });
    if ((path.startsWith('/api/') || path.startsWith('/_AMapService/')) && account && accountView(account).requiresPhoneBinding && !safeRead) return json(403, { code: 'PHONE_REQUIRED', error: '请先验证并绑定手机号，原账号资料会保留。' });
    if (path === '/api/account/avatar' && request.method === 'GET') return await avatarResponse(env.DB, user, url);
    if (path === '/api/account/avatar' && request.method === 'POST') return json(200, { account: await saveAvatar(env.DB, user, await body(request, 140000)) });
    if (path === '/setup' && request.method === 'GET') return Response.redirect(new URL('/settings', url), 302);
    if (path === '/api/health' && request.method === 'GET') { await env.DB.prepare('SELECT COUNT(*) AS count FROM trips').first(); return json(200, { service: '走你！', storage: 'D1', databaseReady: true, agentConfigured: modelStatus(env).configured, mapConfigured: mapConfigured(env), mapServicesConfigured: servicesConfigured(env), searchProvider: searchConfig(env).provider, searchConfigured: searchConfig(env).configured }); }
    if (path === '/api/agent/status' && request.method === 'GET') return json(200, { ...modelStatus(env), storage: 'local', search: { provider: searchConfig(env).provider, configured: searchConfig(env).configured } });
    if (path === '/api/poster/status' && request.method === 'GET') return json(200, posterAiStatus(env));
    if (path === '/api/poster/generate' && request.method === 'POST') {
      await consumeLimit(env.DB, `poster:minute:${user}`, limitSetting(env, 'POSTER_REQUESTS_PER_MINUTE', 10), 60000);
      await consumeLimit(env.DB, `poster:day:${user}`, limitSetting(env, 'POSTER_REQUESTS_PER_DAY', 40), 86400000);
      const input = await body(request, 128000);
      return json(200, await generateAiPosterPage(env, request.url, input?.poster, input?.pageIndex, request.signal));
    }
    if (path === '/api/voice/transcribe' && request.method === 'POST') {
      await consumeLimit(env.DB, `voice:minute:${user}`, limitSetting(env, 'VOICE_REQUESTS_PER_MINUTE', 12), 60000);
      await consumeLimit(env.DB, `voice:day:${user}`, limitSetting(env, 'VOICE_REQUESTS_PER_DAY', 300), 86400000);
      if (Number(request.headers.get('content-length') || 0) > MAX_SPEECH_BYTES) return json(413, { error: '一次最多说 60 秒，分几次说吧。' });
      try { return json(200, await transcribeSpeech(env, new Uint8Array(await request.arrayBuffer()), request.signal)); }
      catch (error) { if (error.code?.startsWith('SPEECH_')) return json(error.status, { error: error.message, code: error.code }); throw error; }
    }
    if (path === '/api/config' && request.method === 'GET') return json(200, { configured: mapConfigured(env), servicesConfigured: servicesConfigured(env), jsKey: env.AMAP_JS_KEY || '', serviceHost: `${url.origin}/_AMapService` });
    if ((path === '/api/config' || path === '/api/agent/config') && request.method !== 'GET') return json(403, { error: '服务密钥由应用所有者在本机配置中管理。' });
    if (path === '/api/travel-assets.js' && request.method === 'GET') return new Response('window.MangoTravelAssets = '+JSON.stringify(yunnanPhotos)+';', {headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-cache'}});
    if (path === '/api/profile') {
      const store = createTravelProfileStore(env.DB, user);
      const profile = request.method === 'GET' ? await store.get()
        : request.method === 'POST' ? await store.forget(await body(request, 4000)) : null;
      if (!profile) return json(405, { error: '不支持此记忆操作。' });
      return json(200, { profile: withoutMeta(profile), preferences: profilePreferences(scopedTravelerProfile(profile, '')) });
    }
    // First-run onboarding. GET: should this account see it? POST: option ids only, never free text.
    if (path === '/api/profile/onboarding') {
      const store = createTravelProfileStore(env.DB, user);
      if (request.method === 'GET') {
        const [profile, { trips }] = await Promise.all([store.get(), createCloudStore(env.DB, user).list()]);
        return json(200, { needed: needsOnboarding(profile, trips.length, account?.kind) });
      }
      if (request.method === 'POST') {
        const input = await body(request, 4000);
        const result = await saveOnboarding(store, input?.answers, { skipped: input?.skipped === true });
        return json(200, { profile: withoutMeta(result.profile), saved: result.saved, kept: result.kept });
      }
      return json(405, { error: '不支持此引导操作。' });
    }
    if (path === '/api/weather' && request.method === 'GET') {
      const city = (url.searchParams.get('city') || '').trim();
      if (!city) return json(400, { error: '请选择天气查询城市。' });
      return json(200, await fetchWeather(city, 3, request.signal));
    }
    if (path === '/api/library/status' && request.method === 'GET') return json(200, await libraryStatus(createKnowledgeService({ db: env.DB })));
    if (path === '/api/library/cards' && request.method === 'POST') return json(200, await searchCardLibrary(await body(request, 16000), createKnowledgeService({ db: env.DB })));
    if (path === '/api/library/assets' && request.method === 'POST') return json(200, searchMaterialLibrary(await body(request, 16000)));
    if (path.startsWith('/api/knowledge/')) {
      const knowledge = createKnowledgeService({ db: env.DB });
      if (path === '/api/knowledge/status' && request.method === 'GET') return json(200, await knowledge.status());
      if (path === '/api/knowledge/places' && request.method === 'GET') return json(200, await knowledge.searchKnowledgePlaces(
        Object.fromEntries(['query', 'city', 'province', 'district', 'adcode', 'limit', 'offset'].map(key => [key, url.searchParams.get(key) || undefined])),
      ));
      if (path === '/api/knowledge/lookup' && request.method === 'GET') return json(200, await knowledge.lookupPlaceFacts({
        placeId: url.searchParams.get('placeId') || undefined, city: url.searchParams.get('city') || undefined,
        name: url.searchParams.get('name') || undefined, date: url.searchParams.get('date') || undefined,
        fields: url.searchParams.getAll('field'),
      }));
      if (path === '/api/knowledge/search' && request.method === 'POST') return json(200, await knowledge.searchTravelKnowledge(await body(request, 16000), request.signal));
      if (path === '/api/knowledge/read' && request.method === 'POST') return json(200, await knowledge.readKnowledgeSource(await body(request, 16000), request.signal));
      // Initial collection and index administration are local maintenance actions.
      // The agent only ingests its own fetched source registry, through its service.
      if (['/api/knowledge/import', '/api/knowledge/places', '/api/knowledge/reindex'].includes(path) && request.method === 'POST') {
        if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return json(403, { error: '知识库批量维护仅在本地预览开放。' });
        const input = await body(request, path.endsWith('/import') ? 16000000 : path.endsWith('/places') ? 1500000 : 16000);
        const method = path.endsWith('/import') ? 'importSources' : path.endsWith('/places') ? 'upsertKnowledgePlaces' : 'reindex';
        const result = await knowledge[method](input, request.signal);
        return json(200, result);
      }
      return json(405, { error: '不支持此知识库操作。' });
    }
    if (path === '/api/templates/yunnan' && request.method === 'GET') return json(200, await resolveYunnan(async (query, city) => {
      const data = await amap(env, user, '/v3/place/text', {keywords:query, city, citylimit:'true', offset:8, extensions:'base'}, request.signal);
      return (data.pois || []).map(poi).filter(place => place.id && Number.isFinite(place.lng) && Number.isFinite(place.lat));
    }));
    // Which city the user is in, for 用我的位置 in chat. Coordinates are rounded to about a kilometre before they leave
    // this server and are never stored; only the city name goes back.
    if (path === '/api/geo/city' && request.method === 'POST') {
      const input = await body(request, 2000);
      const [lng, lat] = coordinate([Number(input?.lng), Number(input?.lat)]).split(',').map(Number);
      const data = await amap(env, user, '/v3/geocode/regeo', { location: `${lng.toFixed(2)},${lat.toFixed(2)}`, extensions: 'base' }, request.signal);
      const part = data.regeocode?.addressComponent || {};
      // Municipalities report no city of their own, only the province: 上海市, 北京市.
      const name = [part.city, part.province].find(value => typeof value === 'string' && value.trim());
      if (!name) return json(404, { error: '没能识别所在城市。' });
      return json(200, { city: name.trim().replace(/市$/, '') });
    }
    if (path === '/api/agent/chat' && request.method === 'POST') {
      if (!modelStatus(env).configured) throw new TripError(503, '当前模型服务尚未配置。');
      const jobs = createAgentJobs(env), job = await jobs.enqueue(await body(request, 8 * 1024 * 1024), account);
      return request.headers.get('accept')?.includes('application/x-ndjson')
        ? jobs.stream(request, job.id, user) : json(202, await jobs.get(job.id, user));
    }
    const jobPath = /^\/api\/agent\/jobs\/([a-zA-Z0-9_-]{8,100})(\/(events|cancel))?$/.exec(path);
    if (jobPath) {
      const jobs = createAgentJobs(env);
      if (jobPath[3] === 'events' && request.method === 'GET') return jobs.stream(request, jobPath[1], user);
      if (jobPath[3] === 'cancel' && request.method === 'POST') return json(200, await jobs.cancel(jobPath[1], user));
      if (!jobPath[3] && request.method === 'GET') return json(200, await jobs.get(jobPath[1], user));
      return json(405, { error: '不支持此生成任务操作。' });
    }
    if (path === '/api/trips' || path.startsWith('/api/trips/')) {
      if (account?.kind === 'guest' && !guestCanSave(env) && request.method !== 'GET') return json(403, { code: 'LOGIN_REQUIRED', error: '登录后可以保存行程和参与协作，试用草稿仍留在当前浏览器。' });
      const token = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get('authorization') || '')?.[1];
      const discussion = /^\/api\/trips\/([a-f0-9-]{36})\/discussion$/.exec(path);
      if (discussion) return handleCollaboration(request, env, { tripId: discussion[1], user, token });
      const store = createCloudStore(env.DB, user, token);
      if (path === '/api/trips') {
        if (request.method === 'GET') return json(200, await store.list());
        if (request.method === 'POST') return json(201, await store.create(await body(request, 1000000)));
      }
      const match = /^\/api\/trips\/([a-f0-9-]{36})(\/links)?$/.exec(path);
      if (match?.[2] && request.method === 'POST') return json(200, await store.links(match[1]));
      if (match && !match[2] && request.method === 'GET') return json(200, await store.get(match[1]));
      if (match && !match[2] && request.method === 'PUT') return json(200, await store.update(match[1], await body(request, 1000000)));
      return json(405, { error: '不支持此行程操作。' });
    }
    if (path === '/api/search' && request.method === 'GET') {
      const query = (url.searchParams.get('q') || '').trim();
      if (!query) return json(400, { error: '缺少搜索内容。' });
      await consumeServiceLimit(env, user, 'search');
      return json(200, await webSearch(query, { ...searchConfig(env), meter: standaloneMeter(env, user) }, request.signal));
    }
    if (path === '/api/places' && request.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 100), city = (url.searchParams.get('city') || '').slice(0, 80);
      if (!q) throw new TripError(400, '请填写地点名称。');
      const places = await findPlaces(env, user, q, city, request.signal, 8);
      return json(200, { places, source: places[0]?.source || 'amap' });
    }
    // 首页「住一晚好酒店」：城市 + 心情 + 每晚预算 + 入住日期 → 飞猪候选 → 团团挑三家写理由，再配上飞猪套餐。
    if (path === '/api/staycation/hotels' && request.method === 'GET') {
      const input = Object.fromEntries(['city', 'budget', 'checkIn', 'checkOut', 'mood'].map(key => [key, (url.searchParams.get(key) || '').slice(0, 40)]));
      const key = JSON.stringify(['staycation-picks-v3', input.city, input.budget, input.checkIn, input.checkOut, input.mood]), hit = hotelCache.get(key);
      if (hit && Date.now() - hit.at < 30 * 60000) return json(200, hit.value);
      const flyai = { url: env.FLYAI_BRIDGE_URL, secret: env.AUTH_SECRET, beforeRequest: () => consumeServiceLimit(env, user, 'flyai') };
      try {
        const config = modelConfig(env);
        const model = config.key ? { resolved: resolveModelConfig(config), key: config.key, signal: request.signal, meter: standaloneMeter(env, user) } : null;
        const value = await buildStayPicks({ ...input, keyword: STAY_MOODS[input.mood] || '' }, { flyai, model, signal: request.signal });
        hotelCache.set(key, { at: Date.now(), value }); if (hotelCache.size > 200) hotelCache.delete(hotelCache.keys().next().value);
        return json(200, value);
      } catch (error) { if (error.status) return json(error.status, { error: error.message }); throw error; }
    }
    // 酒店详情：住、玩、吃、避坑，来自网页原文；同一家酒店一周内不重复整理。
    if (path === '/api/staycation/profile' && request.method === 'GET') {
      const hotel = (url.searchParams.get('hotel') || '').trim().slice(0, 60), city = (url.searchParams.get('city') || '').slice(0, 40);
      if (!hotel) throw new TripError(400, '请选择酒店。');
      const pkgTitle = (url.searchParams.get('pkg') || '').slice(0, 80), pkgPrice = Number(url.searchParams.get('pkgPrice')) || null;
      const key = JSON.stringify(['staycation-profile-v3', city, hotel, pkgTitle, pkgPrice]), hit = hotelCache.get(key);
      if (hit && Date.now() - hit.at < 7 * 86400000) return json(200, hit.value);
      const config = modelConfig(env);
      const model = config.key ? { resolved: resolveModelConfig(config), key: config.key, signal: request.signal, meter: standaloneMeter(env, user) } : null;
      const search = query => webSearch(query, { ...searchConfig(env), meter: standaloneMeter(env, user), beforeRequest: () => consumeServiceLimit(env, user, 'search'), count: 4 }, request.signal);
      const value = await stayHotelProfile({ hotel, city, pkg: pkgTitle ? { title: pkgTitle, price: pkgPrice } : null, model, search });
      if (value.stay || value.play || value.eat || value.avoid) { hotelCache.set(key, { at: Date.now(), value }); if (hotelCache.size > 200) hotelCache.delete(hotelCache.keys().next().value); }
      return json(200, value);
    }
    // 地点照片：按名字在高德查这家，取它的照片（高德每家最多 3 张）；查不到名字对得上的就返回空。
    if (path === '/api/places/photos' && request.method === 'GET') {
      const name = (url.searchParams.get('name') || '').trim().slice(0, 60), city = (url.searchParams.get('city') || '').trim().slice(0, 40);
      if (!name) throw new TripError(400, '缺少地点名称。');
      const key = JSON.stringify(['place-photos', name, city]), hit = hotelCache.get(key);
      if (hit && Date.now() - hit.at < 7 * 86400000) return json(200, hit.value);
      const data = await amap(env, user, '/v5/place/text', { keywords: name, ...(city ? { region: city, city_limit: 'true' } : {}), show_fields: 'photos', page_size: 5 }, request.signal);
      const value = { photos: placePhotos(data.pois, name) };
      hotelCache.set(key, { at: Date.now(), value }); if (hotelCache.size > 200) hotelCache.delete(hotelCache.keys().next().value);
      return json(200, value);
    }
    if (path === '/api/explore' && request.method === 'GET') {
      const input = Object.fromEntries(['city', 'kind', 'q', 'page', 'sort', 'type'].map(key => [key, url.searchParams.get(key) || '']));
      // 住宿走飞猪：酒店、价格、评分和排行都以飞猪为准；同一组条件半小时内不重复查。
      if (input.kind === 'stay') {
        const key = JSON.stringify([input.city, input.q, input.sort, input.type]), hit = hotelCache.get(key);
        if (hit && Date.now() - hit.at < 30 * 60000) return json(200, hit.value);
        try {
          const value = await searchFlyaiHotels({ city: input.city, query: input.q, sort: input.sort || 'rank', type: input.type },
            { url: env.FLYAI_BRIDGE_URL, secret: env.AUTH_SECRET, beforeRequest: () => consumeServiceLimit(env, user, 'flyai') }, request.signal);
          hotelCache.set(key, { at: Date.now(), value }); if (hotelCache.size > 200) hotelCache.delete(hotelCache.keys().next().value);
          return json(200, value);
        } catch (error) { if (error.status) return json(error.status, { error: error.message }); throw error; }
      }
      try { return json(200, await exploreCity((endpoint, params, signal) => amap(env, user, endpoint, params, signal), { city: input.city, kind: input.kind, query: input.q, page: input.page }, request.signal)); }
      catch (error) { if (error.status === 400) return json(400, { error: error.message }); throw error; }
    }
    if (path === '/api/route' && request.method === 'POST') {
      const input = await body(request, 24000);
      if (!['driving', 'walking'].includes(input.mode)) throw new TripError(400, '请选择驾车或步行。');
      const data = await amap(env, user, `/v5/direction/${input.mode}`, { origin: coordinate(input.from), destination: coordinate(input.to), ...(input.fromId ? { origin_id: String(input.fromId).slice(0, 40) } : {}), ...(input.toId ? { destination_id: String(input.toId).slice(0, 40) } : {}), show_fields: 'cost,polyline' }, request.signal);
      const route = data.route?.paths?.[0];
      const coordinates = (route?.steps || []).flatMap(step => String(step.polyline || '').split(';').filter(Boolean).map(p => p.split(',').map(Number))).filter(p => p.length === 2 && p.every(Number.isFinite));
      if (coordinates.length < 2) return json(422, { error: '高德未返回可用道路路线。', code: 'NO_GEOMETRY' });
      return json(200, { coordinates, distance: Number(route.distance), duration: route.cost?.duration ? Number(route.cost.duration) : null, source: 'amap', crs: 'GCJ-02', calculatedAt: new Date().toISOString() });
    }
    if (path.startsWith('/_AMapService/') && request.method === 'GET') {
      await consumeServiceLimit(env, user, 'map');
      if (!mapConfigured(env)) throw new TripError(503, '高德底图尚未配置，请补充 JS API Key 及对应安全密钥。');
      const suffix = path.slice('/_AMapService'.length);
      if (!/^\/v[345]\//.test(suffix)) return json(404, { error: '未知地图请求。' });
      const upstream = new URL(suffix + url.search, suffix.startsWith('/v4/map/styles') ? 'https://webapi.amap.com' : 'https://restapi.amap.com');
      upstream.searchParams.set('key', env.AMAP_JS_KEY); upstream.searchParams.set('jscode', env.AMAP_SECURITY_CODE);
      const response = await fetch(upstream, { signal: AbortSignal.timeout(18000) });
      const content = await response.arrayBuffer(), callback = url.searchParams.get('callback');
      const isJsonp = callback && /^[A-Za-z_$][\w$]*$/.test(callback) && new TextDecoder().decode(content).trimStart().startsWith(`${callback}(`);
      return new Response(content, { status: response.status, headers: { 'Content-Type': isJsonp ? 'application/javascript; charset=utf-8' : response.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    if (path === '/favicon.ico' && request.method === 'GET') return Response.redirect(new URL('/mascot/tuan-icon.png', url), 301);
    // A visitor who opens a wrong link sees a page with a way home, not a raw JSON error.
    if (request.method === 'GET' && !path.startsWith('/api/') && request.headers.get('accept')?.includes('text/html')) return notFoundPage();
    return json(404, { error: '页面不存在。' });
  } catch (error) {
    const memory = error.profileMemory ? { profileMemory: error.profileMemory } : {};
    if (error instanceof TripError) return json(error.status, { error: error.message, ...error.details, ...memory });
    if (error.code?.startsWith('AGENT_') || error.code?.startsWith('DEEPSEEK_') || error.code?.startsWith('INVALID_')) return json(error.status || 502, { error: error.message, code: error.code, ...memory });
    return json(502, { error: error.name === 'TimeoutError' ? '连接超时，请稍后重试。' : '服务暂时没有完成请求，请稍后重试。', ...memory });
  }
}
