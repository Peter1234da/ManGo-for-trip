import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { quoteComparable, tripOnlyInference, extractSpokenBrief, planningBrief, displayBrief, scopedTravelerProfile, saidInConversation } from '../lib/mango/planning-brief.mjs';
import { asksKnownOrigin } from '../lib/mango/reply-check.mjs';
import { createKnowledgeService } from '../lib/mango/knowledge-store.mjs';
import { tagFacts, tripTags } from '../components/mango/travel/trip-tags.ts';

function wrapSqliteAsD1(sqlite) {
  return {
    prepare(sql) {
      const makeBound = (params = []) => ({
        bind: (...next) => makeBound(next),
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async first() { return sqlite.prepare(sql).get(...params) ?? null; },
        async run() { return sqlite.prepare(sql).run(...params); },
      });
      return makeBound([]);
    },
  };
}

const previousTripProfile = {
  revision: 4,
  updatedAt: '2026-11-17T12:00:00.000Z',
  entries: [
    { key: 'trip.origin', category: 'transport', value: '广州', quote: '从广州出发去泉州玩两天' },
    { key: 'trip.start_date', category: 'schedule', value: '2026-11-28', quote: '11月28号出发' },
    { key: 'trip.day_count', category: 'schedule', value: '3', quote: '带爸妈去丽江3天，怕高反' },
    { key: 'trip.style', category: 'interests', value: '陪爸妈慢慢逛', quote: '带爸妈去丽江3天，怕高反' },
    { key: 'trip.intensity', category: 'pace', value: '轻松', quote: '节奏轻松一点' },
    { key: 'companions.usual', category: 'other', value: '带长辈', quote: '带爸妈去丽江3天' },
    { key: 'crowd.avoid', category: 'crowd', value: 'true', quote: '我平时很怕人多' },
    { key: 'schedule.wake_time', category: 'schedule', value: '不爱早起，早上起不来', quote: '早上也起不来' },
  ],
};

test('previous trip style, intensity and companions do not bleed into a new conversation, while origin and wake_time stay', () => {
  const newChatText = '丽江玩两天怎么安排';
  const brief = planningBrief(previousTripProfile, newChatText, '2026-11-18');

  assert.equal(brief.origin, '广州');
  assert.equal(brief.style, null);
  assert.equal(brief.intensity, null);
  assert.equal(brief.companions, undefined);
  assert.deepEqual(brief.missing, ['出发日期', '天数', '旅行风格', '旅行强度']);
  assert.ok(brief.notes.every(note => !note.includes('陪爸妈') && !note.includes('轻松')));

  const scoped = scopedTravelerProfile(previousTripProfile, newChatText);
  const keys = scoped.entries.map(entry => entry.key);
  assert.deepEqual(keys, ['trip.origin', 'crowd.avoid', 'schedule.wake_time']);
  assert.equal(scoped.entries.find(entry => entry.key === 'schedule.wake_time')?.value, '不爱早起，早上起不来');

  const shown = displayBrief(brief, scoped, {}, '丽江');
  assert.deepEqual(shown, { destination: '丽江', origin: '广州' });
  const labels = tripTags(tagFacts(shown, null)).map(tag => tag.label);
  assert.deepEqual(labels, ['丽江', '广州出发']);
});

test('style, intensity and companions said in this conversation appear even when punctuation or spacing differs', () => {
  assert.equal(quoteComparable('古城和束河慢慢逛，节奏轻松点！'), quoteComparable('古城和束河慢慢逛, 节奏轻松点'));
  assert.equal(saidInConversation('古城和束河慢慢逛, 节奏轻松点', '这次带娃去丽江，古城和束河慢慢逛，节奏轻松点！'), true);

  const currentProfile = {
    entries: [
      ...previousTripProfile.entries.filter(entry => !['trip.style', 'trip.intensity', 'companions.usual'].includes(entry.key)),
      { key: 'trip.style', category: 'interests', value: '古城和束河慢慢逛', quote: '古城和束河慢慢逛, 节奏轻松点' },
      { key: 'trip.intensity', category: 'pace', value: '轻松', quote: '节奏轻松点!' },
      { key: 'companions.usual', category: 'other', value: '带娃', quote: '这次带娃去丽江, 古城和束河慢慢逛' },
    ],
  };
  const chatText = '这次带娃去丽江，古城和束河慢慢逛，节奏轻松点！';
  const brief = planningBrief(currentProfile, chatText, '2026-11-18');
  assert.equal(brief.style, '古城和束河慢慢逛');
  assert.equal(brief.intensity, '轻松');
  assert.equal(brief.companions, '带娃');

  const shown = displayBrief(brief, scopedTravelerProfile(currentProfile, chatText), {}, '丽江');
  assert.equal(shown.style, '古城和束河慢慢逛');
  assert.equal(shown.intensity, '轻松');
  assert.equal(shown.companions, '带娃');
  assert.deepEqual(tripTags(tagFacts(shown, null)).map(tag => tag.label), ['丽江', '广州出发', '带娃', '轻松', '古城和束河慢慢逛']);
});

test('旅行助手自拟的记忆键不会把这次的同行人、酒店和金额变成长久偏好', () => {
  const temporary = [
    { key: 'interests.parents_trip', value: '常和父母出游', quote: '带爸妈去北京玩3天，他们走不了太多路' },
    { key: 'accommodation.hotel_name', value: '湖畔酒店', quote: '就住「湖畔酒店」' },
    { key: 'accommodation.bathtub_night_view', value: '偏好带浴缸的酒店', quote: '想找个能泡澡看夜景的酒店歇两晚' },
    { key: 'budget.low', value: 'true', quote: '预算 1500' },
    { key: 'interests.food_first', value: '旅行以吃为主', quote: '主要想吃' },
    { key: 'pace.easy', value: 'false', quote: '节奏紧凑' },
    { key: 'pace.easy', value: 'true', quote: '他们走不了太多路' },
    { key: 'crowd.avoid', value: 'true', quote: '人少点的馆子更好' },
    { key: 'transport.fewer_moves', value: 'false', quote: '帮我做份北京 4 天特种兵攻略' },
  ];
  const lasting = [
    { key: 'budget.level', value: '舒适', quote: '首次引导：舒适' },
    { key: 'food.preference', value: '喜欢美食', quote: '我每次旅行都主要想吃美食' },
    { key: 'schedule.wake_time', value: '不爱早起', quote: '我不爱早起' },
    { key: 'loyalty.marriott', value: '尊贵白金卡会员', quote: '这次我还有万豪白金' },
    { key: 'trip.origin', value: '上海', quote: '这次我从上海出发' },
  ];
  assert.ok(temporary.every(tripOnlyInference));
  const profile = { entries: [...lasting, ...temporary] };
  assert.deepEqual(scopedTravelerProfile(profile, '想在上海休息两天').entries, lasting);
  assert.equal(profile.entries.length, lasting.length + temporary.length);
  assert.equal(extractSpokenBrief('想吃美食和小吃').style, '当地美食');
  assert.equal(extractSpokenBrief('不想吃小吃').style, null);
});

test('known origin is not asked again: the detector the planner uses as a guard', () => {
  assert.equal(asksKnownOrigin('出发日期是哪天？从哪儿飞/坐车过去？', '广州', '丽江玩两天怎么安排'), true);
  assert.equal(asksKnownOrigin('先告诉我你从哪里出发、哪天走？', '广州', '丽江玩两天怎么安排'), true);
  assert.equal(asksKnownOrigin('出发地是哪里？', '广州', '丽江玩两天怎么安排'), true);
  assert.equal(asksKnownOrigin('第一天从南门进大研古城，按你广州出发来算。', '广州', '丽江玩两天怎么安排'), false);
  assert.equal(asksKnownOrigin('从哪儿飞过去更划算得看你选深圳还是广州。', '广州', '我从哪出发更合适'), false);
});

test('lookup_place_facts matches { city: "昆明", name: "石林" } on the first call without hitting same-city lookalikes', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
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
      place_id TEXT PRIMARY KEY,
      schema_version INTEGER NOT NULL DEFAULT 1,
      province TEXT NOT NULL,
      name TEXT NOT NULL,
      static_json TEXT NOT NULL,
      experience_json TEXT,
      updated_at TEXT,
      merged_at TEXT
    );
    CREATE TABLE scenic_dynamic_references (
      place_id TEXT NOT NULL,
      reference_index INTEGER NOT NULL,
      topic TEXT NOT NULL,
      official_url TEXT NOT NULL,
      last_checked_at TEXT,
      metadata_json TEXT,
      PRIMARY KEY (place_id, reference_index)
    );
  `);

  const insertPlace = sqlite.prepare('INSERT INTO knowledge_places (id, city, name, aliases, province) VALUES (?, ?, ?, ?, ?)');
  insertPlace.run('cn-mct-5a-563', '昆明', '昆明市石林风景区', JSON.stringify(['云南石林', '昆明市石林风景名胜区', '昆明石林', '石林风景区']), '云南');
  insertPlace.run('cn-local-yunnan-c2da8094f071062a', '昆明', '石林杏林大观园景区', '[]', '云南');
  insertPlace.run('cn-local-yunnan-9e7d362fb50187a5', '昆明', '昆明市石林县乃古石林景区', '[]', '云南');
  insertPlace.run('cn-local-yunnan-8c409786b8621f8f', '昆明', '石林冰雪海洋世界', '[]', '云南');
  insertPlace.run('cn-mct-5a-1320', '赤峰', '赤峰市阿斯哈图石林景区', JSON.stringify(['阿斯哈图石林', '阿斯哈图石林景区']), '内蒙古');

  const staticJson = JSON.stringify({
    introduction: { value: '喀斯特石林地貌核心景区。', classification: 'official', sourceUrls: ['http://www.chinastoneforest.com/intro'], collectedAt: '2026-11-10' },
    highlights: { value: '大石林、小石林、步哨山。', classification: 'official', sourceUrls: ['http://www.chinastoneforest.com/highlights'], collectedAt: '2026-11-10' },
    suggestedDuration: { value: '初访集中大石林与小石林约3–4小时。', classification: 'editorial', sourceUrls: ['http://www.chinastoneforest.com/route'], collectedAt: '2026-11-10' },
    entrances: { value: '检票口至老景区大门相距约1.5–3公里。', classification: 'official', sourceUrls: ['http://www.chinastoneforest.com/gate'], collectedAt: '2026-11-10' },
    routes: { value: '观光车环线衔接大小石林步游线。', classification: 'official', sourceUrls: ['http://www.chinastoneforest.com/line'], collectedAt: '2026-11-10' },
    suitability: { value: '核心区有狭窄石梯，建议穿防滑鞋。', classification: 'editorial', sourceUrls: ['http://www.chinastoneforest.com/tips'], collectedAt: '2026-11-10' },
  });
  const experienceJson = JSON.stringify({
    walkingIntensity: {
      value: '标准大小石林精华路线全程约7000步（约4–6公里）、耗1.5–3小时。',
      level: 'moderate',
      walkKm: 5,
      alternatives: '检票口至老景区大门可乘景区观光车。',
      classification: 'official',
      sourceUrls: ['http://www.chinastoneforest.com/walk'],
      collectedAt: '2026-11-15',
    },
  });
  sqlite.prepare('INSERT INTO scenic_profiles (place_id, schema_version, province, name, static_json, experience_json) VALUES (?, 2, ?, ?, ?, ?)')
    .run('cn-mct-5a-563', '云南', '昆明市石林风景区', staticJson, experienceJson);

  const service = createKnowledgeService({ db: wrapSqliteAsD1(sqlite) });
  const hit = await service.lookupPlaceFacts({ city: '昆明', name: '石林' });
  assert.equal(hit.status, 'ok');
  assert.equal(hit.place.id, 'cn-mct-5a-563');
  assert.equal(hit.place.name, '昆明市石林风景区');
  assert.match(hit.profile.experience.walkingIntensity.value, /7000步/);

  const countyHit = await service.lookupPlaceFacts({ city: '石林彝族自治县', name: '石林' });
  assert.equal(countyHit.status, 'ok');
  assert.equal(countyHit.place.id, 'cn-mct-5a-563');

  const noCity = await service.lookupPlaceFacts({ name: '石林' });
  assert.equal(noCity.status, 'empty', 'never borrows a place across cities without a region filter');
});
