import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  webSearch,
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

test('webSearch retries once with rewritten query when initial results are irrelevant, and returns empty when all fail', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const requestedUrls = [];
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    requestedUrls.push({ href, headers: init?.headers || {} });
    const q = new URL(href).searchParams.get('q');
    if (q === '玉龙雪山 测试索道 预约 2026年11月') {
      return new Response(
        '<?xml version="1.0" encoding="utf-8"?><rss><channel>' +
          '<item><title>新石器时代红山文化玉龙</title><link>https://baike.baidu.com/item/yulong</link><description>红山文化玉器。</description></item>' +
          '<item><title>Pornhub</title><link>https://zh.wikipedia.org/wiki/Pornhub</link><description>成人网站。</description></item>' +
          '</channel></rss>',
        { status: 200 },
      );
    }
    if (q === '玉龙雪山 测试索道 门票' || q === '测试索道 门票') {
      return new Response('<?xml version="1.0" encoding="utf-8"?><rss><channel></channel></rss>', { status: 200 });
    }
    if (q === '玉龙雪山 门票') {
      return new Response(
        '<?xml version="1.0" encoding="utf-8"?><rss><channel>' +
          '<item><title>玉龙雪山&#xB7;索道预约规则</title><link>https://example.com/yulong-ticket</link><description>通过玉龙雪山服务小程序预约门票与索道。</description></item>' +
          '</channel></rss>',
        { status: 200 },
      );
    }
    return new Response(
      '<?xml version="1.0" encoding="utf-8"?><rss><channel>' +
        '<item><title>普_百度百科</title><link>https://baike.baidu.com/item/pu</link><description>汉字释义。</description></item>' +
        '</channel></rss>',
      { status: 200 },
    );
  };

  const hit = await webSearch('玉龙雪山 索道 预约 2026年11月', { provider: 'bing', count: 4 });
  assert.ok(requestedUrls[0].href.startsWith('https://cn.bing.com/search?q='));
  assert.ok(!requestedUrls[0].href.includes('mkt='));
  assert.equal(requestedUrls[0].headers['Accept-Language'], 'zh-CN,zh;q=0.9');
  assert.equal(hit.status, 'ok');
  assert.equal(hit.effectiveQuery, '玉龙雪山 门票');
  assert.equal(hit.results.length, 1);
  assert.equal(hit.results[0].title, '玉龙雪山·索道预约规则');
  assert.equal('dropped' in hit, false);

  const miss = await webSearch('普达措虚构测试景 门票 2026年11月', { provider: 'bing', includeDropped: true });
  assert.equal(miss.status, 'empty');
  assert.deepEqual(miss.results, []);
  assert.equal(miss.attempts.length, 2);
  assert.equal(miss.attempts[1].rewritten, true);
  assert.ok(miss.dropped.length >= 2);
  assert.match(miss.note, /没有查到相关结果/);
});

test('doubao: auto tries 豆包搜索 first with the API key and maps WebResults', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ href: String(url), init });
    return new Response(JSON.stringify({ Result: { WebResults: [
      { Title: '玉龙雪山带老人游玩攻略', Url: 'https://example.com/yulong-elder', SiteName: '示例游记', Summary: '玉龙雪山海拔高，带老人建议走云杉坪线路。', PublishTime: '2026-10-01' },
    ] } }), { status: 200 });
  };
  const hit = await webSearch('玉龙雪山 带老人 测试甲', { provider: 'auto', doubaoKey: 'test-doubao-key', count: 4 });
  assert.equal(calls[0].href, 'https://open.feedcoopapi.com/search_api/web_search');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-doubao-key');
  assert.equal(JSON.parse(calls[0].init.body).Query, '玉龙雪山 带老人 测试甲');
  assert.equal(hit.provider, 'doubao');
  assert.equal(hit.status, 'ok');
  assert.equal(hit.results[0].siteName, '示例游记');
  assert.equal(hit.results[0].publishedAt, '2026-10-01');
});

test('doubao: an error response falls through to the next channel without exposing the key', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const hosts = [];
  globalThis.fetch = async url => {
    const href = String(url); hosts.push(new URL(href).hostname);
    if (href.startsWith('https://open.feedcoopapi.com/')) return new Response(JSON.stringify({ ResponseMetadata: { Error: { Code: 'InvalidApiKey' } } }), { status: 200 });
    return new Response('<?xml version="1.0" encoding="utf-8"?><rss><channel><item><title>玉龙雪山测试乙 介绍</title><link>https://example.com/yulong-b</link><description>玉龙雪山测试乙。</description></item></channel></rss>', { status: 200 });
  };
  const hit = await webSearch('玉龙雪山测试乙', { provider: 'auto', doubaoKey: 'test-doubao-key', count: 4 });
  assert.equal(hosts[0], 'open.feedcoopapi.com');
  assert.equal(hit.attempts[0].provider, 'doubao');
  assert.equal(hit.attempts[0].status, 'unavailable');
  assert.ok(!JSON.stringify(hit).includes('test-doubao-key'));
});
