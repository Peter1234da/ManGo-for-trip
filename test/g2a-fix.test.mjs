import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { replyConflicts } from '../lib/mango/reply-check.mjs';
import { compileItineraryCreation, creationRequirements, creationReplyText, creationChangeNotes, insertCreationChangeNotes } from '../lib/mango/itinerary-creation.mjs';
import { createKnowledgeService } from '../lib/mango/knowledge-store.mjs';

const cleanScriptPath = fileURLToPath(new URL('../scripts/clean-profile-label-prefix.py', import.meta.url));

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

test('A1: replyConflicts treats lodging, settling, nearby dining, and airport pickup/dropoff as non-visit references', () => {
  const { proposal, creationSummary } = compileItineraryCreation({
    title: '丽江慢游',
    city: '丽江',
    cityName: '丽江',
    dayCount: 3,
    startDate: '2026-12-05',
    items: [
      { id: 'd1-rest', name: '到古城客栈安顿', type: 'rest', day: 0, period: 1, time: '下午放行李休整', cityName: '丽江' },
      { id: 'd1-food', name: '古城附近吃晚饭', type: 'food', day: 0, period: 2, time: '晚上简单吃饭', cityName: '丽江' },
      { id: 'd2-p1', name: '丽江古城', type: 'place', day: 1, period: 0, time: '上午慢慢逛四方街', cityName: '丽江' },
      { id: 'd3-p1', name: '白沙古镇', type: 'place', day: 2, period: 0, time: '上午看纳西老宅', cityName: '丽江' },
    ],
  }, creationRequirements('丽江三天的行程'));

  // Lodging / settling / nearby meals / pickup / dropoff must NOT trigger conflicts
  const nonVisitReplies = [
    '第1天到丽江古城住下，早点休息适应海拔。第2天慢慢逛丽江古城，第3天去白沙古镇。',
    '第1天接机送到丽江古城客栈安顿，晚上在丽江古城附近吃饭。第2天游览丽江古城，第3天逛白沙古镇。',
    '第1天飞抵后入住丽江古城外围酒店，丽江古城周边吃晚饭。第2天进丽江古城走走，第3天逛完白沙古镇后从丽江古城送机去机场。',
  ];
  for (const reply of nonVisitReplies) {
    assert.deepEqual(replyConflicts(reply, proposal, creationSummary), [], `unexpected conflict for: ${reply}`);
  }

  // Actual sightseeing on the wrong day MUST still trigger a conflict
  const wrongDayVisit = '第1天下午去丽江古城逛四方街和木府，第2天去白沙古镇。';
  const conflicts = replyConflicts(wrongDayVisit, proposal, creationSummary);
  assert.ok(conflicts.some(c => c.includes('丽江古城')), 'sightseeing on wrong day must still be flagged');
});

test('B: creationReplyText formats clean day blocks without parens or labels, merges flights, adds visit hours, and filters forecast dates', () => {
  const rawProposal = {
    title: '丽江轻松3日',
    city: '丽江',
    cityName: '丽江',
    dayCount: 3,
    startDate: '2026-12-05',
    items: [
      { id: 'f-out-1', name: '广州白云国际机场', type: 'leave', day: 0, period: 0, time: '10:00 出发', cityName: '广州' },
      { id: 'f-out-2', name: '丽江三义国际机场', type: 'arrive', day: 0, period: 1, time: '13:30 到达', cityName: '丽江' },
      { id: 'd1-r', name: '到古城客栈安顿', type: 'rest', day: 0, period: 1, time: '下午入住休整', cityName: '丽江' },
      { id: 'd1-f', name: '在古城附近吃饭', type: 'food', day: 0, period: 2, time: '晚餐', cityName: '丽江' },
      {
        id: 'd2-p1',
        name: '白沙古镇',
        type: 'place',
        day: 1,
        period: 0,
        time: '上午慢逛',
        cityName: '丽江',
        location: { id: 'B01', name: '白沙古镇', lng: 100.2, lat: 26.95 },
        planning: { visit: { minHours: 2, typicalHours: 2.5, maxHours: 3 } },
        evidence: {
          sources: [],
          facts: [
            {
              kind: 'features',
              status: 'sourced',
              text: '白沙古镇 · 看点（官方资料摘要）：看四方街和纳西老宅（明清古建群），抬头可见玉龙雪山主峰与大片开阔高山田园牧场风光，适合慢游散步。',
            },
            {
              kind: 'transport',
              status: 'sourced',
              text: '白沙古镇 · 路线（编辑建议）：编辑建议：以三元村四方街为中心向四周漫步，不可整段贴进正文。',
            },
          ],
        },
      },
      {
        id: 'd2-p2',
        name: '束河古镇',
        type: 'place',
        day: 1,
        period: 1,
        time: '下午散步',
        cityName: '丽江',
        planning: null,
        evidence: {
          sources: [],
          facts: [
            {
              kind: 'features',
              status: 'sourced',
              text: '束河古镇 · 看点（编辑建议）：编辑建议：沿青龙桥到九鼎龙潭走一小段。后半句很长很长不应该出现。',
            },
          ],
        },
      },
      { id: 'd3-p1', name: '黑龙潭公园', type: 'place', day: 2, period: 0, time: '上午看雪山倒影', cityName: '丽江', location: { id: 'B02', name: '黑龙潭公园', lng: 100.23, lat: 26.88 } },
      { id: 'f-ret-1', name: '丽江三义国际机场', type: 'leave', day: 2, period: 2, time: '17:00 出发', cityName: '丽江' },
      { id: 'f-ret-2', name: '广州白云国际机场', type: 'arrive', day: 2, period: 2, time: '20:20 到达', cityName: '广州' },
    ],
  };

  const { proposal, creationSummary } = compileItineraryCreation(
    rawProposal,
    creationRequirements('丽江3天的行程，住宿2晚每间300元，餐饮每天共200元'),
  );
  const outOfRangeWeather = [{
    city: '丽江',
    status: 'ok',
    days: [
      { date: '2026-11-18', desc: 'Sunny', minC: 3, maxC: 17 },
      { date: '2026-11-19', desc: 'Partly cloudy', minC: 4, maxC: 16 },
    ],
  }];

  const reply = creationReplyText(creationSummary, outOfRangeWeather, [], proposal);
  assert.doesNotMatch(reply, /[（()）]/, 'code reply must contain zero parentheses');
  assert.doesNotMatch(reply, /编辑建议|官方资料摘要|游客经验/, 'code reply must contain no classification labels');
  assert.doesNotMatch(reply, /白云国际机场|三义国际机场/, 'code reply must not list full airport names');
  assert.doesNotMatch(reply, /以三元村四方街为中心/, 'code reply must not paste route field');
  assert.doesNotMatch(reply, /11-18|11-19|17℃/, 'out-of-range forecast temperatures must not be shown');

  assert.match(reply, /^草稿排好了：12月5日—7日，丽江 3 天 2 晚，住宿还没订。/);
  assert.match(reply, /第1天 · 12月5日 周六\n广州飞丽江，到古城客栈安顿，晚上在古城附近吃饭。/);
  assert.match(reply, /第2天 · 12月6日 周日\n上午\n· 白沙古镇｜可以去看四方街和纳西老宅，留出2\.5小时左右慢慢逛就挺舒服。\n下午\n· 束河古镇｜可以沿青龙桥到九鼎龙潭走一小段，不用赶时间。/);
  assert.match(reply, /第3天 · 12月7日 周一\n上午\n· 黑龙潭公园｜可以去看雪山倒影，按自己的步调慢慢逛就好。\n傍晚\n· 丽江飞广州｜收拾好行李动身返程，不用匆匆忙忙赶路。/);
  assert.doesNotMatch(reply, /，约\d+(?:\.\d+)?小时(?:\n|$)/, 'must not output bare field-list duration tags');
  assert.match(reply, /^※ 出发日还没进天气预报范围，临近出发再看一眼。$/m);
  assert.match(reply, /^※ 束河古镇在地图上还没定好位，出发前我再帮你对一下具体位置。$/m);
  assert.match(reply, /^※ 预算按给定单价估算：.*两项合计 1200 元/m);
  assert.doesNotMatch(reply, /^※ 觉得顺眼/m);
  assert.match(reply, /\n\n觉得顺眼就点下面「确认」存下来，想改哪天直接说。$/);

  // System reminder notes merge into ※ box BEFORE the closing confirm sentence (or at end if absent)
  const sampleModelReply = [
    '第1天 · 12月5日',
    '上午',
    '· 白沙古镇｜慢慢走一圈。',
    '※ 早晚温差大记得带厚外套',
    '',
    '觉得这版顺就先点下方的确认保存，之后想改哪天随时说。',
  ].join('\n');
  const changeNotes = creationChangeNotes(creationSummary, outOfRangeWeather, [], sampleModelReply);
  assert.ok(changeNotes.split('\n').every(line => line.startsWith('※ ')));
  const merged = insertCreationChangeNotes(sampleModelReply, changeNotes);
  assert.match(merged, /※ 早晚温差大记得带厚外套\n※ 束河古镇[\s\S]*\n※ 出发日还没进天气预报范围，临近出发再看一眼。\n\n觉得这版顺就先点下方的确认保存，之后想改哪天随时说。$/);
  const noClosingMerged = insertCreationChangeNotes('第1天 · 12月5日\n上午\n· 白沙古镇｜慢慢走一圈。', '※ 出发日还没进天气预报范围，临近出发再看一眼。');
  assert.match(noClosingMerged, /慢慢走一圈。\n\n※ 出发日还没进天气预报范围，临近出发再看一眼。$/);

  // Same period with multiple places only writes the period heading once
  const samePeriodProposal = {
    ...proposal,
    items: proposal.items.map(it => (it.id === 'd2-p2' ? { ...it, period: 0 } : it)),
  };
  const samePeriodReply = creationReplyText(creationSummary, outOfRangeWeather, [], samePeriodProposal);
  assert.match(samePeriodReply, /第2天 · 12月6日 周日\n上午\n· 白沙古镇｜[^\n]+\n· 束河古镇｜[^\n]+/);
  assert.equal((samePeriodReply.match(/第2天[\s\S]*?(?=\n\n第3天)/)?.[0].match(/^上午$/gm) || []).length, 1);
});

test('C: clean-profile-label-prefix.py supports --dry-run and --apply, and scenic-profile-store strips prefixes on read', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mango-label-clean-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'test.sqlite');
  const backupPath = join(dir, 'before.sqlite');
  const receiptPath = join(dir, 'receipt.json');

  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec(`
    CREATE TABLE knowledge_places (
      id TEXT PRIMARY KEY, city TEXT NOT NULL, name TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]',
      province TEXT, district TEXT, adcode TEXT, updated_at TEXT
    );
    CREATE TABLE scenic_profiles (
      place_id TEXT PRIMARY KEY, schema_version INTEGER NOT NULL, province TEXT NOT NULL, name TEXT NOT NULL,
      static_json TEXT NOT NULL, experience_json TEXT, updated_at TEXT NOT NULL, merged_at TEXT NOT NULL
    );
    CREATE TABLE scenic_dynamic_references (
      place_id TEXT NOT NULL, reference_index INTEGER NOT NULL, topic TEXT NOT NULL,
      official_url TEXT, last_checked_at TEXT, metadata_json TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (place_id, reference_index)
    );
  `);
  sqlite.prepare('INSERT INTO knowledge_places (id,city,name,aliases,province) VALUES (?,?,?,?,?)')
    .run('cn-yn-baisha', '丽江', '白沙古镇', '[]', '云南');
  const dirtyStatic = JSON.stringify({
    introduction: { value: '官方资料摘要：纳西族古村落。', classification: 'official', sourceUrls: ['https://www.lijiang.cn/1'], collectedAt: '2026-11-10' },
    highlights: { value: '四方街与白沙壁画。', classification: 'official', sourceUrls: ['https://www.lijiang.cn/2'], collectedAt: '2026-11-10' },
    suggestedDuration: { value: '可逛半天。编辑建议：想喝咖啡发呆可留大半天。', classification: 'editorial', sourceUrls: ['https://www.lijiang.cn/3'], collectedAt: '2026-11-10' },
    entrances: { value: '牌坊主入口。', classification: 'official', sourceUrls: ['https://www.lijiang.cn/4'], collectedAt: '2026-11-10' },
    routes: { value: '编辑建议：以三元村四方街为中心漫步。', classification: 'editorial', sourceUrls: ['https://www.lijiang.cn/5'], collectedAt: '2026-11-10' },
    suitability: { value: '编辑建议：平缓好走适合长辈。', classification: 'editorial', sourceUrls: ['https://www.lijiang.cn/6'], collectedAt: '2026-11-10' },
  });
  const dirtyExp = JSON.stringify({
    onTheGround: { value: '游客经验：上午十点前人最少。', classification: 'ugc', sourceUrls: ['https://example.com/a', 'https://example.com/b'], collectedAt: '2026-11-14' },
  });
  sqlite.prepare('INSERT INTO scenic_profiles VALUES (?,?,?,?,?,?,?,?)')
    .run('cn-yn-baisha', 2, '云南', '白沙古镇', dirtyStatic, dirtyExp, '2026-11-14', '2026-11-14T00:00:00Z');

  // Read-layer fallback strips leading prefixes even BEFORE DB cleaning runs
  const preCleanService = createKnowledgeService({ db: wrapSqliteAsD1(sqlite) });
  const preCleanHit = await preCleanService.lookupPlaceFacts({ city: '丽江', name: '白沙古镇' });
  assert.equal(preCleanHit.profile.static.routes.value, '以三元村四方街为中心漫步。');
  assert.equal(preCleanHit.profile.static.introduction.value, '纳西族古村落。');
  assert.equal(preCleanHit.profile.experience.onTheGround.value, '上午十点前人最少。');
  sqlite.close();

  // 1. --dry-run does not create backup or modify DB
  const dryOut = JSON.parse(execFileSync('python3', [cleanScriptPath, '--db', dbPath, '--backup', backupPath, '--receipt', receiptPath, '--dry-run'], { encoding: 'utf8' }));
  assert.equal(dryOut.mode, 'dry-run');
  assert.equal(dryOut.totalCleanedCount, 4);
  assert.equal(dryOut.static.total, 3);
  assert.equal(dryOut.experience.total, 1);
  assert.equal(dryOut.midFieldOccurrencesCount, 1);
  assert.equal(existsSync(backupPath), false);
  assert.equal(existsSync(receiptPath), false);

  // 2. --apply backs up DB, strips leading prefixes, keeps classification & mid-field label intact, writes receipt
  const applyOut = JSON.parse(execFileSync('python3', [cleanScriptPath, '--db', dbPath, '--backup', backupPath, '--receipt', receiptPath, '--apply'], { encoding: 'utf8' }));
  assert.equal(applyOut.mode, 'apply');
  assert.equal(applyOut.backupCreatedInThisRun, true);
  assert.equal(applyOut.remainingLeadingPrefixAfterApply, 0);
  assert.equal(existsSync(backupPath), true);
  assert.equal(existsSync(receiptPath), true);

  const checkDb = new DatabaseSync(dbPath, { readOnly: true });
  t.after(() => checkDb.close());
  const savedRow = checkDb.prepare('SELECT static_json, experience_json FROM scenic_profiles WHERE place_id=?').get('cn-yn-baisha');
  const afterStatic = JSON.parse(savedRow.static_json);
  const afterExp = JSON.parse(savedRow.experience_json);
  assert.equal(afterStatic.routes.value, '以三元村四方街为中心漫步。');
  assert.equal(afterStatic.routes.classification, 'editorial');
  assert.equal(afterStatic.suggestedDuration.value, '可逛半天。编辑建议：想喝咖啡发呆可留大半天。', 'mid-field label is reported, not auto-edited');
  assert.equal(afterExp.onTheGround.value, '上午十点前人最少。');
  assert.equal(afterExp.onTheGround.classification, 'ugc');
});

test('D: explicit user maxPlacesPerDay cap is enforced, while 轻松 without explicit cap is now governed by G2b hour-based reviewDraftFeasibility', async () => {
  const { reviewDraftFeasibility } = await import('../lib/mango/trip-feasibility.mjs');

  const easyReq = creationRequirements('12月5号出发，丽江3天的行程，走经典路线');
  assert.equal(easyReq.maxPlacesPerDay, null, 'temporary count-of-2 rule replaced by G2b hour feasibility');

  const explicitOne = creationRequirements('丽江3天的行程，每天最多1个主要景点');
  assert.equal(explicitOne.maxPlacesPerDay, 1);

  const explicitThree = creationRequirements('丽江3天的行程，每天最多3个景点');
  assert.equal(explicitThree.maxPlacesPerDay, 3);

  const baseCompiled = compileItineraryCreation({
    title: '丽江3天轻松游',
    city: '丽江',
    cityName: '丽江',
    dayCount: 3,
    startDate: '2026-12-05',
    items: [
      { id: 'd1-r', name: '到古城客栈安顿', type: 'rest', day: 0, period: 1, time: '下午入住', cityName: '丽江' },
      { id: 'd1-f', name: '古城附近吃晚饭', type: 'food', day: 0, period: 2, time: '晚餐', cityName: '丽江' },
      { id: 'd2-1', name: '白沙古镇', type: 'place', day: 1, period: 0, time: '上午', cityName: '丽江' },
      { id: 'd2-f', name: '白沙午饭', type: 'food', day: 1, period: 1, time: '中午', cityName: '丽江' },
      { id: 'd2-r', name: '咖啡馆歇脚', type: 'rest', day: 1, period: 1, time: '午后', cityName: '丽江' },
      { id: 'd2-2', name: '束河古镇', type: 'place', day: 1, period: 1, time: '下午', cityName: '丽江' },
      { id: 'd2-3', name: '丽江古城', type: 'place', day: 1, period: 2, time: '晚上', cityName: '丽江' },
      { id: 'd3-1', name: '玉龙雪山', type: 'place', day: 2, period: 0, time: '上午', cityName: '丽江' },
      { id: 'd3-2', name: '蓝月谷', type: 'place', day: 2, period: 1, time: '下午', cityName: '丽江' },
      { id: 'd3-3', name: '黑龙潭公园', type: 'place', day: 2, period: 2, time: '傍晚', cityName: '丽江' },
    ],
  }, easyReq);

  // Under G2b hour check (轻松 = 5h, default 2h per spot + 0.5h move -> 2 spots = 4.5h <= 5h, 3rd spot = 7.0h > 5h), 3rd spot on each day moves to stash
  const threeDayEasy = reviewDraftFeasibility(baseCompiled.proposal, baseCompiled.creationSummary, {
    brief: { intensity: '轻松' },
    userText: '12月5号出发，丽江3天的行程，轻松一点',
  });

  for (let day = 0; day < 3; day++) {
    const dayPlaces = threeDayEasy.proposal.items.filter(item => item.day === day && item.type === 'place');
    assert.ok(dayPlaces.length <= 2, `day ${day + 1} has ${dayPlaces.length} places, expected <= 2`);
  }
  assert.ok(threeDayEasy.proposal.items.some(i => i.id === 'd2-f'));
  assert.ok(threeDayEasy.proposal.items.some(i => i.id === 'd2-r'));
  assert.deepEqual(threeDayEasy.creationSummary.deferredItems.map(i => i.name), ['丽江古城', '黑龙潭公园']);
  assert.deepEqual(threeDayEasy.proposal.extras.stash.map(i => i.name), ['丽江古城', '黑龙潭公园']);
});
