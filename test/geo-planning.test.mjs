import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createKnowledgeService } from '../lib/mango/knowledge-store.mjs';
import { attachItineraryProfiles } from '../lib/mango/itinerary-profile-references.mjs';

const mergeScriptPath = fileURLToPath(new URL('../scripts/merge-yunnan-geo-planning.py', import.meta.url));
const fixturePath = fileURLToPath(new URL('./fixtures/yunnan-geo-planning-sample.json', import.meta.url));
const geoJsonPath = fileURLToPath(new URL('../artifacts/yunnan-geo-planning-20261117/yunnan/geo.json', import.meta.url));
const planningJsonPath = fileURLToPath(new URL('../artifacts/yunnan-geo-planning-20261117/yunnan/planning.json', import.meta.url));

function wrapSqliteAsD1(sqlite) {
  return {
    prepare(sql) {
      const makeBound = (params = []) => ({
        bind: (...next) => makeBound(next),
        async all() {
          const stmt = sqlite.prepare(sql);
          return { results: stmt.all(...params) };
        },
        async first() {
          const stmt = sqlite.prepare(sql);
          return stmt.get(...params) ?? null;
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          return stmt.run(...params);
        },
      });
      return makeBound([]);
    },
  };
}

function seedBaseSqlite(dbPath) {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec(`
    CREATE TABLE d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE knowledge_places (
      id TEXT PRIMARY KEY,
      city TEXT NOT NULL,
      name TEXT NOT NULL,
      aliases TEXT NOT NULL DEFAULT '[]',
      province TEXT,
      district TEXT,
      adcode TEXT,
      updated_at TEXT
    );
    CREATE TABLE scenic_profiles (
      place_id TEXT PRIMARY KEY REFERENCES knowledge_places(id),
      schema_version INTEGER NOT NULL,
      province TEXT NOT NULL,
      name TEXT NOT NULL,
      static_json TEXT NOT NULL,
      experience_json TEXT,
      updated_at TEXT NOT NULL,
      merged_at TEXT NOT NULL
    );
    CREATE TABLE scenic_dynamic_references (
      place_id TEXT NOT NULL REFERENCES scenic_profiles(place_id),
      reference_index INTEGER NOT NULL,
      topic TEXT NOT NULL,
      official_url TEXT,
      last_checked_at TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (place_id, reference_index)
    );
  `);

  const sampleStatic = JSON.stringify({
    introduction: { value: '雪山与冰川景观。', classification: 'official', sourceUrls: ['https://www.lijiang.cn/intro'], collectedAt: '2026-11-10' },
    highlights: { value: '冰川公园与蓝月谷。', classification: 'official', sourceUrls: ['https://www.lijiang.cn/hl'], collectedAt: '2026-11-10' },
    suggestedDuration: { value: '建议留一日。', classification: 'editorial', sourceUrls: ['https://www.lijiang.cn/dur'], collectedAt: '2026-11-10' },
    entrances: { value: '甘海子与白沙新游客服务中心。', classification: 'official', sourceUrls: ['https://www.lijiang.cn/gate'], collectedAt: '2026-11-10' },
    routes: { value: '乘景区环保车串联。', classification: 'editorial', sourceUrls: ['https://www.lijiang.cn/route'], collectedAt: '2026-11-10' },
    suitability: { value: '注意高反与保暖。', classification: 'editorial', sourceUrls: ['https://www.lijiang.cn/suit'], collectedAt: '2026-11-10' },
  });

  const insPlace = sqlite.prepare('INSERT INTO knowledge_places (id,city,name,aliases,province) VALUES (?,?,?,?,?)');
  insPlace.run('cn-mct-5a-552', '丽江', '丽江市玉龙雪山景区', JSON.stringify(['玉龙雪山']), '云南');
  insPlace.run('cn-yn-dulongjiang', '怒江', '贡山独龙江旅游区', JSON.stringify(['独龙江']), '云南');
  insPlace.run('cn-yn-not-found', '保山', '丙闷咖啡庄园景区', JSON.stringify([]), '云南');
  insPlace.run('cn-yn-ambiguous', '大理', '大理巍山古城—巍宝山旅游区', JSON.stringify([]), '云南');
  insPlace.run('cn-bj-palace', '北京', '故宫博物院', JSON.stringify(['故宫']), '北京');

  const insProfile = sqlite.prepare('INSERT INTO scenic_profiles (place_id,schema_version,province,name,static_json,updated_at,merged_at) VALUES (?,?,?,?,?,?,?)');
  insProfile.run('cn-mct-5a-552', 2, '云南', '丽江市玉龙雪山景区', sampleStatic, '2026-11-15', '2026-11-15T00:00:00Z');
  insProfile.run('cn-bj-palace', 2, '北京', '故宫博物院', sampleStatic, '2026-11-15', '2026-11-15T00:00:00Z');
  sqlite.close();
}

test('merge-yunnan-geo-planning.py aborts without modifying DB when placeId name or city mismatches catalog', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mango-geo-mismatch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'test.sqlite');
  const geoPath = join(dir, 'geo.json');
  const planPath = join(dir, 'planning.json');
  const backupPath = join(dir, 'before.sqlite');
  const receiptPath = join(dir, 'receipt.json');
  seedBaseSqlite(dbPath);

  writeFileSync(geoPath, JSON.stringify([
    {
      placeId: 'cn-mct-5a-552',
      name: '丽江市玉龙雪山景区',
      city: '大理', // Wrong city: catalog says 丽江
      status: 'matched',
      method: 'fuzzy',
      amapPoiId: 'B0378008FA',
      amapName: '玉龙雪山国家级风景名胜区',
      amapType: '风景名胜;风景名胜;国家级景点',
      adcode: '532901',
      district: '大理市',
      lng: 100.258667,
      lat: 27.103063,
      crs: 'GCJ-02',
      queriedAt: '2026-11-17',
      note: '测试城市不符',
    },
  ]));
  writeFileSync(planPath, JSON.stringify([]));

  assert.throws(
    () => execFileSync('python3', [
      mergeScriptPath,
      '--db', dbPath,
      '--geo', geoPath,
      '--planning', planPath,
      '--backup', backupPath,
      '--receipt', receiptPath,
      '--skip-target-files',
    ], { stdio: 'pipe' }),
    err => {
      const stderr = String(err.stderr || '') + String(err.stdout || '');
      assert.match(stderr, /校验未通过/);
      assert.match(stderr, /identityMismatches/);
      return true;
    },
  );

  assert.equal(existsSync(receiptPath), false);
  const sqlite = new DatabaseSync(dbPath, { readOnly: true });
  const cols = sqlite.prepare('PRAGMA table_info(knowledge_places)').all().map(r => r.name);
  assert.ok(!cols.includes('lng'), 'aborted merge must not alter schema or write data');
  sqlite.close();
});

test('merge-yunnan-geo-planning.py + scenic-profile-store handle matched, not_found, areaPoi, planning, and editorial labels', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mango-geo-merge-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'test.sqlite');
  const geoPath = join(dir, 'geo.json');
  const planPath = join(dir, 'planning.json');
  const backupPath = join(dir, 'before.sqlite');
  const receiptPath = join(dir, 'receipt.json');
  seedBaseSqlite(dbPath);

  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
  writeFileSync(geoPath, JSON.stringify(fixture.geo));
  writeFileSync(planPath, JSON.stringify(fixture.planning));

  execFileSync('python3', [
    mergeScriptPath,
    '--db', dbPath,
    '--geo', geoPath,
    '--planning', planPath,
    '--backup', backupPath,
    '--receipt', receiptPath,
    '--skip-target-files',
  ], { stdio: 'pipe' });

  assert.equal(existsSync(backupPath), true);
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.identityMismatchCount, 0);
  assert.equal(receipt.geo.writtenCoordinatesCount, 2);
  assert.equal(receipt.geo.areaPoiCount, 1);
  assert.equal(receipt.geo.skippedCoordinatesCount, 2);
  assert.equal(receipt.planning.writtenCount, 1);

  const sqlite = new DatabaseSync(dbPath);
  t.after(() => sqlite.close());

  // Check raw SQLite rows: not_found / ambiguous must NOT have coordinates; areaPoi=true writes area_poi=1
  const nfRow = sqlite.prepare('SELECT lng,lat,crs,amap_poi_id,geo_status,area_poi FROM knowledge_places WHERE id=?').get('cn-yn-not-found');
  assert.equal(nfRow.geo_status, 'not_found');
  assert.equal(nfRow.lng, null);
  assert.equal(nfRow.lat, null);
  assert.equal(nfRow.amap_poi_id, null);
  assert.equal(nfRow.area_poi, 0);

  const ambRow = sqlite.prepare('SELECT lng,lat,geo_status,area_poi FROM knowledge_places WHERE id=?').get('cn-yn-ambiguous');
  assert.equal(ambRow.geo_status, 'ambiguous');
  assert.equal(ambRow.lng, null);
  assert.equal(ambRow.lat, null);

  const areaRow = sqlite.prepare('SELECT lng,lat,geo_status,area_poi FROM knowledge_places WHERE id=?').get('cn-yn-dulongjiang');
  assert.equal(areaRow.geo_status, 'matched');
  assert.equal(areaRow.area_poi, 1);

  const service = createKnowledgeService({ db: wrapSqliteAsD1(sqlite) });

  // 1. search_knowledge_places: carries lng/lat only when present
  const catalogSearch = await service.searchKnowledgePlaces({ province: '云南' });
  const byId = new Map(catalogSearch.places.map(p => [p.id, p]));
  assert.equal(byId.get('cn-mct-5a-552').lng, 100.258667);
  assert.equal(byId.get('cn-mct-5a-552').lat, 27.103063);
  assert.equal(byId.get('cn-mct-5a-552').areaPoi, false);
  assert.equal(byId.get('cn-yn-dulongjiang').areaPoi, true);
  assert.equal(Object.hasOwn(byId.get('cn-yn-not-found'), 'lng'), false);
  assert.equal(Object.hasOwn(byId.get('cn-yn-not-found'), 'lat'), false);
  assert.equal(Object.hasOwn(byId.get('cn-yn-ambiguous'), 'lng'), false);

  // 2. lookup_place_facts: returns top-level geo + planning only once, strips internal coords/POI/role-codes from text
  const yulong = await service.lookupPlaceFacts({ city: '丽江', name: '玉龙雪山' });
  assert.equal(yulong.status, 'ok');
  assert.equal(Object.hasOwn(yulong.place, 'geo'), false, 'place.geo must be omitted');
  assert.equal(Object.hasOwn(yulong.profile, 'geo'), false, 'profile.geo must be omitted');
  assert.equal(Object.hasOwn(yulong.profile, 'planning'), false, 'profile.planning must be omitted');
  assert.equal(Object.hasOwn(yulong.profile, 'planningSummaries'), false, 'profile.planningSummaries must be omitted');
  assert.deepEqual(yulong.geo, {
    lng: 100.258667,
    lat: 27.103063,
    crs: 'GCJ-02',
    amapPoiId: 'B0378008FA',
    areaPoi: false,
  });
  assert.ok(yulong.planning);
  assert.equal(yulong.planning.visit.minHours, 4);
  assert.equal(yulong.planning.visit.typicalHours, 6);
  assert.equal(yulong.planning.visit.maxHours, 8);
  assert.equal(yulong.planning.visit.classification, 'editorial');
  assert.equal(yulong.planning.visit.classificationLabel, '编辑建议');
  assert.equal(yulong.planning.primaryEntrance.name, '玉龙雪山国家级风景名胜区游客服务中心（甘海子）');
  assert.equal(yulong.planning.primaryEntrance.lng, 100.258755);
  assert.equal(yulong.planning.primaryEntrance.lat, 27.097522);
  assert.equal(yulong.planning.entrances[1].classification, 'official');
  assert.equal(yulong.planning.entrances[1].classificationLabel, '官方资料摘要');
  assert.equal(yulong.planning.entrances[1].evidenceQuote, '新游客服务中心（白沙）');
  assert.equal(yulong.planning.access.baseName, '丽江古城四方街');
  assert.equal(yulong.planning.access.driveMinutes, 62);
  assert.equal(yulong.planning.access.transferRequired, true);
  assert.equal(yulong.planning.access.classification, 'editorial');
  assert.equal(yulong.planning.access.classificationLabel, '编辑建议');

  // Official and editorial entrances split into separate facts with Chinese roles, no coords/POI/English role/inline label
  const officialEntFact = yulong.facts.find(f => f.field === 'planningEntrancesOfficial');
  const editorialEntFact = yulong.facts.find(f => f.field === 'planningEntrancesEditorial');
  assert.ok(officialEntFact);
  assert.ok(editorialEntFact);
  assert.equal(officialEntFact.classification, 'official');
  assert.equal(editorialEntFact.classification, 'editorial');
  assert.match(officialEntFact.text, /玉龙雪山新游客服务中心（白沙）（游客中心）：/);
  assert.match(editorialEntFact.text, /玉龙雪山国家级风景名胜区游客服务中心（甘海子）（游客中心）：/);
  for (const entFact of [officialEntFact, editorialEntFact]) {
    assert.doesNotMatch(entFact.text, /visitor_center|B0KUSZLB3O|B0LBS5T61F|100\.258|100\.233|坐标|编辑建议|官方资料摘要/);
  }

  const visitSource = yulong.sources.find(s => s.id === 'ksp-cn-mct-5a-552-planningVisit');
  const accessSource = yulong.sources.find(s => s.id === 'ksp-cn-mct-5a-552-planningAccess');
  assert.equal(visitSource.classification, 'editorial');
  assert.equal(visitSource.classificationLabel, '编辑建议');
  assert.equal(visitSource.sourceType, 'other');
  assert.match(visitSource.title, /｜编辑建议$/);
  assert.equal(accessSource.classificationLabel, '编辑建议');
  assert.equal(accessSource.sourceType, 'other');

  // Directory-only place with areaPoi=true still returns geo via lookupPlaceFacts without place.geo
  const dulong = await service.lookupPlaceFacts({ placeId: 'cn-yn-dulongjiang' });
  assert.equal(dulong.geo.areaPoi, true);
  assert.equal(dulong.geo.lng, 98.338995);
  assert.equal(Object.hasOwn(dulong.place, 'geo'), false);
  assert.equal(dulong.planning, null);

  // Directory-only not_found place returns geo=null
  const nfLookup = await service.lookupPlaceFacts({ placeId: 'cn-yn-not-found' });
  assert.equal(nfLookup.geo, null);

  // 3. Itinerary enrichment (lookupScenicProfiles + attachItineraryProfiles): item.planning keeps only visit & primaryEntrance
  const candidate = {
    proposal: {
      cityName: '丽江',
      items: [
        { id: 'stop-1', type: 'place', name: '玉龙雪山', cityName: '丽江' },
        { id: 'stop-2', type: 'place', name: '独龙江', cityName: '怒江' },
        { id: 'stop-3', type: 'place', name: '故宫博物院', cityName: '北京' },
      ],
    },
  };
  await attachItineraryProfiles(candidate, service);
  assert.equal(candidate.proposal.items[0].geo.amapPoiId, 'B0378008FA');
  assert.deepEqual(Object.keys(candidate.proposal.items[0].planning).sort(), ['primaryEntrance', 'visit']);
  assert.equal(candidate.proposal.items[0].planning.visit.typicalHours, 6);
  assert.equal(candidate.proposal.items[0].planning.primaryEntrance.amapPoiId, 'B0KUSZLB3O');
  const stop1Facts = candidate.proposal.items[0].evidence.facts.map(f => f.text);
  assert.ok(stop1Facts.some(t => t.includes('游玩时长与时段（编辑建议）')));
  assert.ok(stop1Facts.some(t => t.includes('排程入口（官方资料摘要）') && t.includes('（游客中心）') && !t.includes('B0LBS5T61F')));
  assert.ok(stop1Facts.some(t => t.includes('排程入口（编辑建议）') && t.includes('（游客中心）') && !t.includes('B0KUSZLB3O')));
  assert.ok(stop1Facts.some(t => t.includes('基准车程与换乘（编辑建议）') && t.includes('丽江古城四方街')));
  assert.ok(!stop1Facts.some(t => t.includes('游玩时长与时段（官方资料摘要）')));
  assert.equal(candidate.proposal.items[1].geo.areaPoi, true);
  assert.equal(candidate.proposal.items[2].geo, undefined);
});

test('local D1 database (when present) matches 592 Yunnan coordinates, 32 planning records, and Yulong Snow Mountain lookup <= 36000 chars', async t => {
  const dbPath = new URL('../.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite', import.meta.url);
  if (!existsSync(dbPath) || !existsSync(geoJsonPath) || !existsSync(planningJsonPath)) {
    t.skip('local D1 sqlite or yunnan geo/planning artifact files not present in this environment');
    return;
  }
  const sqlite = new DatabaseSync(dbPath, { readOnly: true });
  t.after(() => sqlite.close());

  const geoItems = JSON.parse(readFileSync(geoJsonPath, 'utf8'));
  const planItems = JSON.parse(readFileSync(planningJsonPath, 'utf8'));

  const matchedCount = sqlite.prepare("SELECT COUNT(*) AS c FROM knowledge_places WHERE province='云南' AND geo_status='matched' AND lng IS NOT NULL AND lat IS NOT NULL").get().c;
  const nfWithCoord = sqlite.prepare("SELECT COUNT(*) AS c FROM knowledge_places WHERE geo_status IN ('not_found','ambiguous') AND (lng IS NOT NULL OR lat IS NOT NULL)").get().c;
  const areaCount = sqlite.prepare('SELECT COUNT(*) AS c FROM knowledge_places WHERE area_poi=1').get().c;
  const planCount = sqlite.prepare("SELECT COUNT(*) AS c FROM scenic_profiles WHERE province='云南' AND planning_json IS NOT NULL").get().c;
  assert.equal(matchedCount, 592);
  assert.equal(nfWithCoord, 0);
  assert.equal(areaCount, 7);
  assert.equal(planCount, 32);

  // Spot-check 10 matched geo records and 3 planning records byte-for-byte structurally
  const matchedGeoSample = geoItems.filter(g => g.status === 'matched').slice(0, 10);
  for (const item of matchedGeoSample) {
    const row = sqlite.prepare('SELECT lng,lat,crs,amap_poi_id,geo_status,area_poi FROM knowledge_places WHERE id=?').get(item.placeId);
    assert.equal(row.lng, item.lng);
    assert.equal(row.lat, item.lat);
    assert.equal(row.crs, 'GCJ-02');
    assert.equal(row.amap_poi_id, item.amapPoiId);
    assert.equal(row.area_poi, item.areaPoi ? 1 : 0);
  }
  for (const item of planItems.slice(0, 3)) {
    const row = sqlite.prepare('SELECT planning_json FROM scenic_profiles WHERE place_id=?').get(item.placeId);
    assert.deepEqual(JSON.parse(row.planning_json), item);
  }

  const service = createKnowledgeService({ db: wrapSqliteAsD1(sqlite) });
  const yulong = await service.lookupPlaceFacts({ city: '丽江', name: '玉龙雪山' });
  assert.equal(yulong.status, 'ok');
  const yulongChars = JSON.stringify(yulong).length;
  assert.ok(yulongChars <= 36000, `expected Yulong lookup JSON <= 36000 chars, got ${yulongChars}`);
  assert.equal(yulong.planning.primaryEntrance.amapPoiId, 'B0KUSZLB3O');
  assert.equal(yulong.planning.primaryEntrance.lng, 100.258755);
  assert.equal(yulong.planning.primaryEntrance.lat, 27.097522);
  assert.equal(yulong.planning.access.baseName, '丽江古城四方街');
  assert.equal(yulong.planning.access.driveMinutes, 62);
  assert.equal(yulong.planning.access.driveKm, 29.8);
  assert.equal(yulong.planning.access.transferRequired, true);
});
