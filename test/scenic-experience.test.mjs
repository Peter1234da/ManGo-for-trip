import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createKnowledgeService } from '../lib/mango/knowledge-store.mjs';
import { attachItineraryProfiles } from '../lib/mango/itinerary-profile-references.mjs';
import { normalizeSource, normalizeEvidence, classificationLabel } from '../lib/mango/evidence.mjs';
import { stripMetaReferencePhrasing, replyConflicts } from '../lib/mango/reply-check.mjs';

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

function buildSeededKnowledgeService() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE knowledge_places (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      province TEXT,
      district TEXT,
      adcode TEXT,
      aliases TEXT NOT NULL DEFAULT '[]',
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

  const expUrl = new URL('../artifacts/scenic-experience-20261114/yunnan/experience.json', import.meta.url);
  const expRecords = JSON.parse(readFileSync(expUrl, 'utf8'));
  const byId = new Map(expRecords.map(item => [item.placeId, item]));

  const sampleStatic = JSON.stringify({
    introduction: { value: '核心游览景区。', classification: 'official', sourceUrls: ['https://www.lijiang.gov.cn/intro'], collectedAt: '2026-11-10' },
    highlights: { value: '代表自然与人文景观。', classification: 'official', sourceUrls: ['https://www.lijiang.gov.cn/hl'], collectedAt: '2026-11-10' },
    suggestedDuration: { value: '半天至一天。', classification: 'editorial', sourceUrls: ['https://example.com/dur'], collectedAt: '2026-11-10' },
    entrances: { value: '游客中心正门。', classification: 'official', sourceUrls: ['https://www.lijiang.gov.cn/gate'], collectedAt: '2026-11-10' },
    routes: { value: '乘观光车游核心段。', classification: 'editorial', sourceUrls: ['https://example.com/route'], collectedAt: '2026-11-10' },
    suitability: { value: '老少皆宜，注意步程。', classification: 'editorial', sourceUrls: ['https://example.com/suit'], collectedAt: '2026-11-10' },
  });

  const places = [
    ['cn-yn-lijiang-oldtown', '丽江古城', '丽江', '云南', ['大研古城', '大研古镇']],
    ['cn-mct-5a-552', '丽江市玉龙雪山景区', '丽江', '云南', ['玉龙雪山']],
    ['cn-mct-5a-563', '昆明市石林风景区', '昆明', '云南', ['石林', '大小石林']],
    ['cn-mct-5a-556', '迪庆州香格里拉普达措景区', '迪庆', '云南', ['普达措', '普达措国家公园']],
    ['cn-bj-palace', '故宫博物院', '北京', '北京', ['故宫']],
  ];

  const insertPlace = sqlite.prepare('INSERT INTO knowledge_places (id,name,city,province,aliases) VALUES (?,?,?,?,?)');
  const insertProfile = sqlite.prepare('INSERT INTO scenic_profiles (place_id,schema_version,province,name,static_json,experience_json,updated_at,merged_at) VALUES (?,?,?,?,?,?,?,?)');
  for (const [id, name, city, province, aliases] of places) {
    insertPlace.run(id, name, city, province, JSON.stringify(aliases));
    const exp = byId.get(id)?.experience ? JSON.stringify(byId.get(id).experience) : null;
    insertProfile.run(id, 2, province, name, sampleStatic, exp, '2026-11-14', '2026-11-15T12:00:00Z');
  }

  return { sqlite, service: createKnowledgeService({ db: wrapSqliteAsD1(sqlite) }) };
}

test('evidence.mjs accepts ugc classification and labels it 游客经验 rather than official', () => {
  assert.equal(classificationLabel('ugc'), '游客经验');
  assert.equal(classificationLabel('ugc', { staticTitle: true }), '游客经验');
  assert.equal(classificationLabel('editorial'), '编辑建议');
  assert.equal(classificationLabel('official'), '官方资料摘要');

  const source = normalizeSource({
    id: 'ksp-cn-mct-5a-552-onTheGround',
    knowledgeSourceId: 'ksp-cn-mct-5a-552-onTheGround',
    url: 'https://www.lijiang.gov.cn/ugc-summary',
    title: '丽江市玉龙雪山景区｜实地体感与避坑｜官方资料静态整理',
    queriedAt: '2026-11-15',
    collectedAt: '2026-11-14',
    sourceType: 'official',
    classification: 'ugc',
    excerpt: '氧气瓶与防寒衣在市区购置远较山脚划算，勿信门口黄牛代买包票。',
  });
  assert.equal(source.classification, 'ugc');
  assert.equal(source.classificationLabel, '游客经验');
  assert.equal(source.sourceType, 'experience');
  assert.equal(source.title, '丽江市玉龙雪山景区｜实地体感与避坑｜游客经验');

  const bundle = normalizeEvidence({
    sources: [source],
    facts: [{
      kind: 'pitfall',
      text: '氧气瓶和防寒衣在市区买更划算。',
      quote: '氧气瓶与防寒衣在市区购置远较山脚划算',
      sourceIds: [source.id],
      status: 'sourced',
    }],
  });
  assert.equal(bundle.facts[0].status, 'sourced');
  assert.equal(bundle.sources[0].sourceType, 'experience');
});

test('scenic-profile-store returns experience layer across lookupPlaceFacts, searchTravelKnowledge, readKnowledgeSource, and attachItineraryProfiles', async t => {
  const { sqlite, service } = buildSeededKnowledgeService();
  t.after(() => sqlite.close());

  // 1. lookupPlaceFacts: 玉龙雪山 + 丽江古城
  const yulong = await service.lookupPlaceFacts({ city: '丽江', name: '玉龙雪山' });
  assert.equal(yulong.status, 'ok');
  assert.ok(yulong.profile.experience);
  assert.equal(yulong.profile.experience.altitude.minMeters, 2900);
  assert.equal(yulong.profile.experience.altitude.maxMeters, 5596);
  assert.equal(yulong.profile.experience.altitude.altitudeRisk, 'high');
  assert.match(yulong.profile.experience.altitude.value, /4506米/);
  assert.match(yulong.profile.experience.altitude.value, /不得乘冰川公园大索道/);
  assert.match(yulong.profile.experience.altitude.value, /蓝月谷/);
  assert.equal(yulong.profile.experience.onTheGround.classification, 'ugc');

  const ugcSource = yulong.sources.find(s => s.id === 'ksp-cn-mct-5a-552-onTheGround');
  assert.ok(ugcSource);
  assert.equal(ugcSource.sourceType, 'experience');
  assert.match(ugcSource.title, /游客经验$/);

  const oldtown = await service.lookupPlaceFacts({ placeId: 'cn-yn-lijiang-oldtown' });
  assert.equal(oldtown.profile.experience.altitude.minMeters, 2400);
  assert.match(oldtown.profile.experience.altitude.value, /2400/);

  // 2. searchTravelKnowledge: exact name ("石林要走多少路") and city lexical search
  const shilin = await service.searchTravelKnowledge({ query: '石林要走多少路' });
  assert.equal(shilin.status, 'ok');
  assert.equal(shilin.profile.placeId, 'cn-mct-5a-563');
  assert.equal(shilin.profile.experience.walkingIntensity.walkKm, 5);
  assert.match(shilin.profile.experience.walkingIntensity.value, /7000步/);
  assert.match(shilin.profile.experience.walkingIntensity.value, /4–6公里/);
  assert.match(shilin.profile.experience.walkingIntensity.alternatives, /观光车/);

  const lexical = await service.searchTravelKnowledge({ city: '丽江', query: '老人 高反 氧气瓶 防寒衣' });
  assert.equal(lexical.status, 'ok');
  assert.ok(lexical.profiles.some(p => p.placeId === 'cn-mct-5a-552'));

  // 3. readKnowledgeSource: reads ksp-<placeId>-walkingIntensity including structured subfields
  const readWalk = await service.readKnowledgeSource({
    sourceId: 'ksp-cn-mct-5a-563-walkingIntensity',
    pattern: '省力代步',
  });
  assert.equal(readWalk.status, 'ok');
  assert.equal(readWalk.patternFound, true);
  assert.match(readWalk.content, /观光车接驳/);
  // 资料里的步行强度写的是 light / moderate / hard，读出来不能丢。
  assert.equal(shilin.profile.experience.walkingIntensity.level, 'moderate');
  assert.match(readWalk.content, /步行强度：适中/);

  // 4. attachItineraryProfiles: attaches experience facts with 游客经验 label, skips null experience cleanly
  const candidate = {
    proposal: {
      cityName: '丽江',
      items: [
        { id: 'stop-1', type: 'place', name: '玉龙雪山', cityName: '丽江' },
        { id: 'stop-2', type: 'place', name: '故宫博物院', cityName: '北京' },
      ],
    },
  };
  await attachItineraryProfiles(candidate, service);
  const yulongFacts = candidate.proposal.items[0].evidence.facts.map(f => f.text);
  assert.ok(yulongFacts.some(t => t.includes('海拔与高反（官方资料摘要）') && t.includes('4506米')));
  assert.ok(yulongFacts.some(t => t.includes('实地体感与避坑（游客经验）')));
  assert.ok(!yulongFacts.some(t => t.includes('实地体感与避坑（官方资料摘要）')));

  const palaceFacts = candidate.proposal.items[1].evidence.facts.map(f => f.text);
  assert.equal(palaceFacts.length, 6);

  // 5. stripMetaReferencePhrasing & climatological temperature guard
  assert.equal(stripMetaReferencePhrasing('丽江古城（游客经验）住边上更安静，体验资料显示石板路不好拖箱子。'), '丽江古城住边上更安静，石板路不好拖箱子。');
  assert.deepEqual(
    replyConflicts('11月常年均温约2℃，早晚记得穿羽绒服。', { dayCount: 2, items: [] }, { nightsBetweenDays: 1, nightsByCity: {} }, []),
    [],
  );
});

test('local D1 database (when present) has the Yunnan 32 and six-province 136 experience profiles merged', async t => {
  const dbPath = new URL('../.wrangler/state/v3/d1/miniflare-D1DatabaseObject/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite', import.meta.url);
  if (!existsSync(dbPath)) {
    t.skip('local D1 sqlite file not present in this environment');
    return;
  }
  const sqlite = new DatabaseSync(dbPath, { readOnly: true });
  t.after(() => sqlite.close());
  const service = createKnowledgeService({ db: wrapSqliteAsD1(sqlite) });
  const stat = await service.status();
  // 云南 32 条之后，2026-12 又补了川渝、湘鄂、京陕、广东共 136 条。
  assert.equal(stat.experienceProfileCount, 168);
  assert.equal(stat.mergedProfileCount, 500);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS c FROM scenic_profiles WHERE province='云南' AND experience_json IS NOT NULL").get().c, 32);
});
