import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  webSearch,
  fetchWebPage,
  isBlockedResult,
  extractQueryPlan,
  evaluateRelevance,
  rewriteSearchQuery,
} from '../lib/mango/web-search.mjs';

test('isBlockedResult blocks adult and gambling domains and keywords without false positives on normal travel text', () => {
  assert.equal(isBlockedResult({
    title: 'Pornhub - 维基百科，自由的百科全书',
    url: 'https://zh.wikipedia.org/wiki/Pornhub',
    snippet: 'Pornhub 是一个成人网站，被视为色情 2.0 的先驱。',
  }).blocked, true);

  assert.equal(isBlockedResult({
    title: 'pronhub.com子域名大全',
    url: 'https://site.ip138.com/pronhub.com/domain.htm',
    snippet: 'com.pronhub.com',
  }).blocked, true);

  assert.equal(isBlockedResult({
    title: '澳门线上娱乐城百家乐入口',
    url: 'https://www.bet365.example.com/play',
    snippet: '提供体育博彩与时时彩',
  }).blocked, true);

  assert.equal(isBlockedResult({
    title: '故宫博物院票务政策',
    url: 'https://www.dpm.org.cn/Visit.html',
    snippet: 'Adult ticket 60 CNY, 旺季门票60元，需实名预约。',
  }).blocked, false);
});

test('evaluateRelevance rejects unrelated decoys and first-segment false matches while keeping matching scenic items', () => {
  const yulongPlan = extractQueryPlan('玉龙雪山 索道 预约 门票 2026年11月');
  assert.equal(evaluateRelevance({
    title: '首都医科大学邮件系统',
    url: 'https://mail.ccmu.edu.cn/',
    snippet: '首都医科大学电子邮件系统登录入口。',
  }, yulongPlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '新石器时代红山文化玉龙_百度百科',
    url: 'https://baike.baidu.com/item/玉龙',
    snippet: '新石器时代红山文化玉龙由岫岩玉雕琢而成，被誉为中华第一龙。',
  }, yulongPlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '玉龙雪山现在需要预约吗？2026最新规则',
    url: 'https://www.sina.cn/gc/article/nisapns9537541.html',
    snippet: '线上通过“玉龙雪山服务”微信小程序购买7天内的门票与冰川公园索道票。',
  }, yulongPlan).ok, true);

  const pudacuoPlan = extractQueryPlan('普达措国家公园 门票 开放时间');
  assert.equal(evaluateRelevance({
    title: '普_百度百科',
    url: 'https://baike.baidu.com/item/普',
    snippet: '普的常用义是广大，引申作修饰语。',
  }, pudacuoPlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '香格里拉普达措游览指南',
    url: 'https://example.com/pudacuo',
    snippet: '普达措位于迪庆香格里拉，含属都湖与碧塔海，门票与开放时间如下。',
  }, pudacuoPlan).ok, true);

  const xtbgPlan = extractQueryPlan('西双版纳热带植物园 门票 开放时间 观光车 儿童 2026');
  assert.equal(evaluateRelevance({
    title: '西双版纳傣族自治州_百度百科',
    url: 'https://baike.baidu.com/item/西双版纳',
    snippet: '西双版纳傣族自治州是云南省下辖自治州，政府驻地景洪市。',
  }, xtbgPlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '中国科学院',
    url: 'https://www.cas.cn/',
    snippet: '中国科学院是国家科学技术界最高学术机构。',
  }, extractQueryPlan('中科院西双版纳热带植物园 西区 观光车 门票价格')).ok, false);

  const lijiangPlan = extractQueryPlan('丽江 海拔 高原反应 预防 玉龙雪山 老人');
  assert.equal(evaluateRelevance({
    title: 'Lijiang - 丽江市人民政府',
    url: 'https://www.lijiang.gov.cn/',
    snippet: '关于公布市级防范和处置非法集资工作机制牵头部门的通告',
  }, lijiangPlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '云南丽江自由行旅游攻略（避坑高反必看）',
    url: 'https://zhuanlan.zhihu.com/p/710435441',
    snippet: '不仅坐落着丽江古城，还拥有雄伟的玉龙雪山。',
  }, lijiangPlan).ok, true);
});

test('rewriteSearchQuery strips dates and modifiers to canonical scenic + ticket query', () => {
  assert.equal(rewriteSearchQuery('玉龙雪山 索道 预约 门票 2026年11月'), '玉龙雪山 门票');
  assert.equal(rewriteSearchQuery('玉龙雪山 索道 预约 官方'), '玉龙雪山 门票');
  assert.equal(rewriteSearchQuery('普达措国家公园 门票 开放时间'), '普达措国家公园 门票');
  assert.equal(rewriteSearchQuery('中科院西双版纳热带植物园 西区 观光车 门票价格'), '中国科学院西双版纳热带植物园 门票');
  assert.equal(rewriteSearchQuery('大理 洱海 生态廊道'), '洱海');
  assert.equal(rewriteSearchQuery('玉龙雪山 门票'), '玉龙雪山');
  assert.equal(rewriteSearchQuery('玉龙雪山 索道票 分时预约 提前购票'), '玉龙雪山 门票');
  assert.equal(rewriteSearchQuery('玉龙雪山 冰川公园大索道 提前几天放票 "丽江旅游集团"'), '玉龙雪山 门票');
  assert.equal(rewriteSearchQuery('提前 门票'), null);
});

test('N3-fix: relevance gate requires scenic proper noun and drops results matching only generic words like 提前 or 门票', () => {
  const cablePlan = extractQueryPlan('玉龙雪山 索道票 分时预约 提前购票');
  assert.deepEqual(cablePlan.coreGroups.map(g => g.label), ['玉龙雪山']);
  assert.equal(evaluateRelevance({
    title: '提前_百度百科',
    url: 'https://baike.baidu.com/item/%E6%8F%90%E5%89%8D',
    snippet: '提前指把预定的时间往前移，常用于提前预约、提前购票等语境。',
  }, cablePlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '提前在剑桥汉语（简体）-英语词典中的翻译',
    url: 'https://dictionary.cambridge.org/zhs/%E8%AF%8D%E5%85%B8/%E6%B1%89%E8%AF%AD-%E7%AE%80%E4%BD%93-%E8%8B%B1%E8%AF%AD/%E6%8F%90%E5%89%8D',
    snippet: '玉龙雪山门票需要提前买。',
  }, cablePlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '景区门票分时预约与索道票提前购票通用说明',
    url: 'https://example.com/generic-ticket-guide',
    snippet: '游客购买门票与索道票需提前进行分时预约。',
  }, cablePlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '玉龙雪山冰川公园大索道票分时预约须知',
    url: 'https://example.com/yulong-cableway',
    snippet: '玉龙雪山大索道票实行实名分时预约，可提前通过小程序购票。',
  }, cablePlan).ok, true);

  const operatorPlan = extractQueryPlan('玉龙雪山 冰川公园大索道 提前几天放票 丽江旅游集团');
  assert.equal(evaluateRelevance({
    title: '丽江旅游集团股份有限公司年度报告',
    url: 'https://example.com/lj-group-ir',
    snippet: '丽江旅游集团主营旅游索道与酒店业务。',
  }, operatorPlan).ok, false);
  assert.equal(evaluateRelevance({
    title: '四川海螺沟冰川公园索道门票价格',
    url: 'https://example.com/hailuogou',
    snippet: '海螺沟冰川公园大索道提前购票说明。',
  }, operatorPlan).ok, false);

  const cityScenicPlan = extractQueryPlan('丽江 玉龙雪山 提前 门票');
  assert.equal(evaluateRelevance({
    title: '丽江各大景区门票优惠汇总',
    url: 'https://example.com/lijiang-tickets',
    snippet: '丽江古城区部分景点支持提前网上预约门票。',
  }, cityScenicPlan).ok, false);

  const genericOnlyPlan = extractQueryPlan('提前 门票');
  assert.deepEqual(genericOnlyPlan.coreGroups, []);
  assert.equal(evaluateRelevance({
    title: '门票提前预约常见问题解答',
    url: 'https://example.com/faq',
    snippet: '提前购买门票需要注意实名信息。',
  }, genericOnlyPlan).ok, false);
});

// 百炼 Responses 接口的假回复：sources 是工具实际搜到的网址，items 是模型整理出的 JSON。
function bailianReply(items, sources = items.map(item => item.url)) {
  return new Response(JSON.stringify({ output: [
    { type: 'web_search_call', action: { type: 'search', sources: sources.map(url => ({ type: 'url', url })) } },
    { type: 'message', content: [{ type: 'output_text', text: '```json\n' + JSON.stringify(items) + '\n```' }] },
  ] }), { status: 200 });
}
const queryOf = init => /用联网搜索查：(.*)\n/.exec(JSON.parse(init.body).input)?.[1];
const bailianOptions = { key: 'test-bailian-key', baseUrl: 'https://token-plan.example.com/compatible-mode/v1', model: 'qwen3.8-flash', count: 4 };

test('webSearch retries once with rewritten query when initial results are irrelevant, and returns empty when all fail', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ href: String(url), init });
    const q = queryOf(init);
    if (q === '玉龙雪山 测试索道 预约 2026年11月') return bailianReply([
      { title: '新石器时代红山文化玉龙', url: 'https://baike.baidu.com/item/yulong', snippet: '红山文化玉器。' },
      { title: 'Pornhub', url: 'https://zh.wikipedia.org/wiki/Pornhub', snippet: '成人网站。' },
    ]);
    if (q === '玉龙雪山 门票') return bailianReply([{ title: '玉龙雪山&#xB7;索道预约规则', url: 'https://example.com/yulong-ticket', snippet: '通过玉龙雪山服务小程序预约门票与索道。', publishedAt: '2026-10-01' }]);
    if (q === '玉龙雪山 测试索道 门票' || q === '测试索道 门票') return bailianReply([]);
    return bailianReply([{ title: '普_百度百科', url: 'https://baike.baidu.com/item/pu', snippet: '汉字释义。' }]);
  };

  const hit = await webSearch('玉龙雪山 测试索道 预约 2026年11月', bailianOptions);
  assert.equal(calls[0].href, 'https://token-plan.example.com/compatible-mode/v1/responses');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-bailian-key');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'qwen3.8-flash');
  assert.deepEqual(body.tools, [{ type: 'web_search' }]);
  assert.equal(hit.provider, 'bailian');
  assert.equal(hit.status, 'ok');
  assert.equal(hit.effectiveQuery, '玉龙雪山 门票');
  assert.equal(hit.results.length, 1);
  assert.equal(hit.results[0].title, '玉龙雪山·索道预约规则');
  assert.equal(hit.results[0].publishedAt, '2026-10-01');
  assert.equal('dropped' in hit, false);

  const miss = await webSearch('普达措虚构测试景 门票 2026年11月', { ...bailianOptions, includeDropped: true });
  assert.equal(miss.status, 'empty');
  assert.deepEqual(miss.results, []);
  assert.equal(miss.attempts.length, 2);
  assert.equal(miss.attempts[1].rewritten, true);
  assert.ok(miss.dropped.length >= 2);
  assert.match(miss.note, /没有查到相关结果/);
});

test('bailian: only URLs the search tool actually returned are kept; made-up URLs are dropped', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => bailianReply([
    { title: '玉龙雪山测试丙 攻略', url: 'https://example.com/real', snippet: '玉龙雪山测试丙。', siteName: '示例游记' },
    { title: '玉龙雪山测试丙 编的', url: 'https://example.com/made-up', snippet: '玉龙雪山测试丙。' },
  ], ['https://example.com/real']);
  const hit = await webSearch('玉龙雪山测试丙', bailianOptions);
  assert.deepEqual(hit.results.map(item => item.url), ['https://example.com/real']);
  assert.equal(hit.results[0].siteName, '示例游记');
});

test('联网用量只算真实调用，缓存命中不再扣，额度拒绝也不能转成空结果', async t => {
  const stats = [], events = [];
  const options = { ...bailianOptions, meter: {
    before: () => events.push('before'),
    record: (entry, usage) => { events.push('record'); stats.push([entry.stage, entry.usageKnown, usage.total_tokens]); },
  } };
  t.mock.method(globalThis, 'fetch', async () => {
    events.push('fetch');
    const match = await bailianReply([{ title: '玉龙雪山测试丁', url: 'https://example.com/meter', snippet: '玉龙雪山测试丁的票务信息。' }]).json();
    return Response.json({ ...match, usage: { input_tokens: 980, output_tokens: 17 } });
  });
  const hit = await webSearch('玉龙雪山测试丁', options);
  assert.equal(hit.status, 'ok');
  assert.equal((await webSearch('玉龙雪山测试丁', options)).cached, true);
  options.meter.before = () => { throw Object.assign(new Error('今日额度耗尽'), { code: 'AGENT_TOKEN_LIMIT' }); };
  await assert.rejects(webSearch('杭州预报测试戊', options), { code: 'AGENT_TOKEN_LIMIT' });
  assert.deepEqual(events, ['before', 'fetch', 'record']);
  assert.deepEqual(stats, [['web', true, 997]]);
});

test('返回格式错误也记实际用量，写入失败后停止请求', async t => {
  let requests = 0;
  const totals = [];
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ usage: { input_tokens: 60, output_tokens: 10 } });
  });
  const meter = { before() {}, record: (_, usage) => totals.push(usage.total_tokens) };
  await webSearch('不完整返回甲', { ...bailianOptions, meter });
  assert.deepEqual(totals, [70]);
  meter.record = () => { throw new Error('写入失败'); };
  await assert.rejects(webSearch('不完整返回乙', { ...bailianOptions, meter }), { code: 'AGENT_METERING' });
  assert.equal(requests, 2);
});

test('bailian: an error response is reported as unavailable without exposing the key', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'invalid_api_key' } }), { status: 401 });
  const hit = await webSearch('玉龙雪山测试乙', bailianOptions);
  assert.equal(hit.status, 'unavailable');
  assert.equal(hit.attempts[0].provider, 'bailian');
  assert.equal(hit.error, '搜索密钥未被接受。');
  assert.ok(!JSON.stringify(hit).includes('test-bailian-key'));
  const unconfigured = await webSearch('玉龙雪山测试丁', { ...bailianOptions, key: '' });
  assert.equal(unconfigured.error, '该搜索渠道尚未配置密钥。');
});

test('reading a page goes to DeepSeek fetch, only for a URL from this round', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  const url = 'https://example.com/yulong-ticket';
  globalThis.fetch = async (href, init) => {
    calls.push({ href: String(href), init });
    return new Response(JSON.stringify({ title: '玉龙雪山索道预约规则', content: '旺季 7:00–16:00 开放，索道需提前一天预约。' }), { status: 200 });
  };
  const source = { id: 'src-1', url, title: '玉龙雪山索道预约规则', sourceType: 'official' };
  const page = await fetchWebPage(url, { ...bailianOptions, deepseekKey: 'test-ds-key', source });
  assert.equal(calls[0].href, 'https://api.deepseek.com/v1/tools/fetch');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-ds-key');
  assert.equal(page.status, 'ok');
  assert.equal(page.source.contentFetched, true);
  assert.match(page.content, /提前一天预约/);
  const refused = await fetchWebPage('https://example.com/other', { ...bailianOptions, deepseekKey: 'test-ds-key', source });
  assert.equal(refused.status, 'unavailable');
  assert.equal(calls.length, 1);
});
