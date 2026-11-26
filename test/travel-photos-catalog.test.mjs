import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { seedCatalog } from '../packages/travel-kit/src/seed.mjs';
import { createTravelLibrary } from '../packages/travel-kit/src/library.mjs';
import { materialLibrary, cardLibrary, libraryStatus, searchCardLibrary } from '../lib/mango/agent-catalog.mjs';
import { handleRequest } from '../lib/mango/cloud-api.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CATALOG_PATH = path.join(ROOT, 'data/travel-photos/catalog.json');
const PHOTO_DIR = path.join(ROOT, 'data/travel-photos');
// The province of each profile the photo cards point at, taken from the 2026-11-10 profiles-merged.json (kept out of git).
const MERGED_PROFILES_PATH = path.join(ROOT, 'test/fixtures/photo-profile-provinces.json');

const CITY_TARGETS = new Map([
  // Batch 1 (10 cities)
  ['广州', 14],
  ['深圳', 14],
  ['北京', 14],
  ['上海', 14],
  ['杭州', 14],
  ['成都', 14],
  ['重庆', 14],
  ['西安', 14],
  ['厦门', 10],
  ['南京', 10],
  // Batch 2 (10 cities)
  ['苏州', 10],
  ['长沙', 10],
  ['武汉', 10],
  ['青岛', 10],
  ['三亚', 10],
  ['桂林', 10],
  ['泉州', 10],
  ['潮州', 10],
  ['贵阳', 10],
  ['哈尔滨', 10],
  // Batch 3 (20 cities)
  ['天津', 10],
  ['济南', 10],
  ['郑州', 10],
  ['洛阳', 10],
  ['南昌', 10],
  ['福州', 10],
  ['合肥', 10],
  ['黄山', 8],
  ['拉萨', 10],
  ['乌鲁木齐', 10],
  ['兰州', 10],
  ['西宁', 10],
  ['银川', 10],
  ['呼和浩特', 10],
  ['沈阳', 10],
  ['大连', 10],
  ['长春', 10],
  ['南宁', 10],
  ['海口', 10],
  ['张家界', 8],
]);

const VOLATILE_RE = /¥|￥|\d+(?:\.\d+)?\s*元|\d{1,2}[:：]\d{2}|开放时间|营业时间|闭馆|闭园|门票|票价|免票|免费|预约|末班|放票/;
const FORBIDDEN_TONE_RE = /哈哈|太正常了|太棒了|顺带给你加个备选/;

test('seedCatalog retains the original 21 cards and 11 photo assets unchanged', () => {
  assert.equal(seedCatalog.regions.length, 11);
  assert.equal(seedCatalog.cards.length, 21);
  assert.equal(seedCatalog.assets.length, 39);
  assert.equal(seedCatalog.assets.filter(asset => asset.kind === 'photo').length, 11);
});

test('travel-photos catalog merges into createTravelLibrary and agent-catalog with valid 40-city coverage', async () => {
  const catalog = JSON.parse(await fs.readFile(CATALOG_PATH, 'utf8'));
  const mergedProfiles = JSON.parse(await fs.readFile(MERGED_PROFILES_PATH, 'utf8')).profiles;
  const profileById = new Map(mergedProfiles.map(profile => [profile.placeId, profile]));

  assert.equal(catalog.schemaVersion, 1);
  assert.equal(CITY_TARGETS.size, 40);
  const library = createTravelLibrary({ assetBaseUrl: '/travel-assets' });

  for (const [city, minCount] of CITY_TARGETS) {
    const cards = library.findCards({ regionId: city });
    const withReadyPhoto = cards.filter(card => {
      const asset = card.assetId ? library.getAsset(card.assetId) : null;
      return asset?.status === 'ready' && asset?.kind === 'photo' && asset?.src?.startsWith('/travel-assets/');
    });
    assert.ok(withReadyPhoto.length >= minCount, `${city} should have >= ${minCount} photo cards, got ${withReadyPhoto.length}`);
    const agentCards = cardLibrary.filter(card => card.cityName === city && card.imageKey && card.asset?.src);
    assert.equal(agentCards.length, withReadyPhoto.length, `agent-catalog count should match library for ${city}`);
  }

  const seenCardIds = new Set();
  const seenAssetIds = new Set();
  const seenAssetPaths = new Set();
  const seenSourceUrls = new Set();
  const assetById = new Map(catalog.assets.map(asset => [asset.id, asset]));
  for (const card of catalog.cards) {
    assert.ok(!seenCardIds.has(card.id), `duplicate card id ${card.id}`);
    seenCardIds.add(card.id);
    assert.equal(card.placeId, `mango:${card.id}`);
    assert.equal(card.assetId, `photo-${card.id}`);
    assert.ok(Array.isArray(card.tags) && card.tags.length === 3, `${card.id} tags should be [省, 城市, 风格词]`);
    assert.equal(card.tags[1], card.cityName, `${card.id} tags[1] should match cityName`);
    assert.ok(card.description && card.description.length >= 8 && card.description.length <= 120, `${card.id} description length invalid`);
    assert.ok(!VOLATILE_RE.test(card.description), `${card.id} description contains volatile info: ${card.description}`);
    assert.ok(!FORBIDDEN_TONE_RE.test(card.description), `${card.id} description uses forbidden tone: ${card.description}`);
    if (card.id === 'luoyang-museum') {
      assert.doesNotMatch(card.description, /走去龙门|步行.{0,6}龙门/, 'luoyang-museum must not claim walking proximity to Longmen');
    }

    if (card.profilePlaceId) {
      const profile = profileById.get(card.profilePlaceId);
      assert.ok(profile, `${card.id} profilePlaceId ${card.profilePlaceId} must exist in profiles-merged.json`);
      assert.ok(card.tags[0].startsWith(profile.province) || profile.province.startsWith(card.tags[0]), `${card.id} province mismatch`);
    }

    const asset = assetById.get(card.assetId);
    assert.ok(asset, `${card.id} missing matching asset ${card.assetId}`);
    assert.ok(!seenAssetIds.has(asset.id), `duplicate asset id ${asset.id}`);
    seenAssetIds.add(asset.id);
    assert.ok(!seenAssetPaths.has(asset.path), `duplicate asset path ${asset.path}`);
    seenAssetPaths.add(asset.path);
    assert.equal(asset.status, 'ready');
    assert.equal(asset.kind, 'photo');
    assert.equal(asset.category, 'place');
    assert.equal(asset.style, 'photograph');
    assert.equal(asset.placeId, card.placeId);
    assert.equal(asset.src, `/travel-assets/${asset.path}`);

    const attr = asset.attribution;
    assert.ok(attr && attr.sourceUrl?.startsWith('https://commons.wikimedia.org/wiki/File:'), `${asset.id} needs Wikimedia Commons sourceUrl`);
    assert.doesNotMatch(attr.sourceUrl, /(?:WeChat[_ ]?Image|Screenshot|\bIMG_\d+|\bPXL_\d+)/i, `${asset.id} sourceUrl should not use opaque filename`);
    assert.ok(!seenSourceUrls.has(attr.sourceUrl), `duplicate sourceUrl ${attr.sourceUrl} on ${asset.id}`);
    seenSourceUrls.add(attr.sourceUrl);
    assert.ok(attr.author && attr.author.trim().length > 0, `${asset.id} needs author`);
    assert.match(attr.license || '', /^(?:CC0(?:\s+1\.0)?|CC BY(?:-SA)? \d+\.\d+)$/, `${asset.id} license must be CC0 / CC BY / CC BY-SA`);
    assert.ok(attr.licenseUrl?.startsWith('https://creativecommons.org/'), `${asset.id} needs CC licenseUrl`);
    assert.ok(attr.changes && attr.changes.trim().length > 0, `${asset.id} needs changes note`);

    const filePath = path.join(PHOTO_DIR, asset.path);
    const stat = await fs.stat(filePath);
    assert.ok(stat.size > 1000 && stat.size <= 180 * 1024, `${asset.path} size ${stat.size} must be <= 180KB`);
    const meta = await sharp(filePath).metadata();
    assert.equal(meta.format, 'webp', `${asset.path} must be WebP`);
    assert.ok(Math.max(meta.width || 0, meta.height || 0) <= 1200, `${asset.path} dimensions ${meta.width}x${meta.height} exceed 1200px`);
  }

  const diskWebps = [];
  for (const entry of await fs.readdir(PHOTO_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const file of await fs.readdir(path.join(PHOTO_DIR, entry.name), { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith('.webp')) {
        diskWebps.push(`${entry.name}/${file.name}`);
      }
    }
  }
  assert.equal(diskWebps.length, catalog.assets.length, `disk .webp count (${diskWebps.length}) must match catalog.assets (${catalog.assets.length})`);
  for (const rel of diskWebps) {
    assert.ok(seenAssetPaths.has(rel), `orphan .webp on disk not in catalog.assets: ${rel}`);
  }
});

test('municipalities resolve cleanly in materialLibrary and searchCardLibrary links profilePlaceId', async () => {
  const status = await libraryStatus(null);
  assert.ok(status.cards >= 21);

  const byCity = materialLibrary.resolveItem({ type: 'place', name: '故宫博物院', cityName: '北京' });
  const byMunicipality = materialLibrary.resolveItem({ type: 'place', name: '故宫博物院', cityName: '北京市' });
  assert.equal(byCity.card?.id, 'beijing-forbidden-city');
  assert.equal(byMunicipality.card?.id, 'beijing-forbidden-city');
  assert.ok(byMunicipality.asset?.src?.startsWith('/travel-assets/beijing/'));

  const tjByCity = materialLibrary.resolveItem({ type: 'place', name: '天津之眼', cityName: '天津' });
  const tjByMunicipality = materialLibrary.resolveItem({ type: 'place', name: '天津之眼', cityName: '天津市' });
  assert.equal(tjByCity.card?.id, 'tianjin-eye');
  assert.equal(tjByMunicipality.card?.id, 'tianjin-eye');
  assert.ok(tjByMunicipality.asset?.src?.startsWith('/travel-assets/tianjin/'));

  const fakeKnowledge = {
    resolveKnowledgePlace: async ({ placeId }) => placeId === 'cn-gd-guangzhou-shamian'
      ? { place: { id: 'cn-gd-guangzhou-shamian', city: '广州', name: '沙面岛' } }
      : { candidates: [] },
  };
  const found = await searchCardLibrary({ city: '广州', query: '沙面岛', limit: 5 }, fakeKnowledge);
  assert.equal(found.status, 'ok');
  assert.equal(found.cards[0]?.knowledgePlaceId, 'cn-gd-guangzhou-shamian');
});

test('cloud-api serves /travel-assets/ photos with immutable cache and rejects traversal without login', async () => {
  const catalog = JSON.parse(await fs.readFile(CATALOG_PATH, 'utf8'));
  const sample = catalog.assets[0];
  assert.ok(sample, 'expected at least one catalog photo');

  const getRes = await handleRequest(new Request(`http://localhost/travel-assets/${sample.path}`), {});
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('content-type'), 'image/webp');
  assert.equal(getRes.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(getRes.headers.get('x-content-type-options'), 'nosniff');
  const bytes = new Uint8Array(await getRes.arrayBuffer());
  assert.ok(bytes.byteLength > 1000);

  const headRes = await handleRequest(new Request(`http://localhost/travel-assets/${sample.path}`, { method: 'HEAD' }), {});
  assert.equal(headRes.status, 200);
  assert.equal((await headRes.arrayBuffer()).byteLength, 0);

  const badTraversal = await handleRequest(new Request('http://localhost/travel-assets/../catalog.json'), {});
  assert.equal(badTraversal.status, 404);

  const badMissing = await handleRequest(new Request('http://localhost/travel-assets/guangdong/nonexistent-place.webp'), {});
  assert.equal(badMissing.status, 404);
});
