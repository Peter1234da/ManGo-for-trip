import test from 'node:test';
import assert from 'node:assert/strict';
import { isStaycation, readStayRequest, rankHotels, hotelLines, matchingHotelSources, stayCardText } from '../lib/mango/staycation.mjs';
import { staycationHotelArgs } from '../lib/mango/flyai.mjs';
import { wantsTripEssentialsPrompt } from '../lib/mango/agent.mjs';
import { extractSpokenBrief } from '../lib/mango/planning-brief.mjs';

test('酒店设施只接受本店肯定的描述，同品牌另一分店或关闭的泳池不算', () => {
  const hotel = { name: '江景酒店（西湖店）' };
  const pool = { type: 'rest', name: '去泳池游泳', time: '趁着人少，我们下楼游两圈。' };
  const rows = [
    { title: '江景酒店（城南店）', url: 'https://example.org/south', excerpt: '这里有室内泳池。' },
    { title: '江景酒店（西湖店）', url: 'https://example.org/west', excerpt: '泳池暂停开放。' },
  ];
  const facts = matchingHotelSources(hotel.name, rows);
  assert.deepEqual(facts, [rows[1]]);
  assert.match(stayCardText(pool, hotel, facts).time, /问问前台/);
  assert.equal(stayCardText(pool, hotel, [{ excerpt: '室内泳池在一楼。' }]), pool);
});

const homeAsk = '想在杭州住一晚好酒店，就住「杭州富春山居度假村」，12月5日入住，2天1晚，预算每晚1500以内，围绕酒店帮我排一下这趟微度假。';

test('the home picker message reads as a staycation with hotel, budget, date and days', () => {
  assert.equal(isStaycation(homeAsk), true);
  assert.deepEqual(readStayRequest(homeAsk), { hotel: '杭州富春山居度假村', budget: 1500 });
  const brief = extractSpokenBrief(homeAsk, '2026-11-26');
  assert.equal(brief.startDate, '2026-12-05');
  assert.equal(brief.dayCount, 2);
});

test('a typed staycation request goes to the planner even without 排 or 天', () => {
  assert.equal(wantsTripEssentialsPrompt({ input: '杭州，预算1500，住一晚好酒店' }), true);
  assert.equal(isStaycation('大理三天怎么玩'), false);
});

test('hotel search asks 飞猪 for five-star hotels under the budget first (a mood adds its keyword), or the named hotel at any price', () => {
  assert.deepEqual(staycationHotelArgs({ city: '杭州', budget: 1500, checkIn: '2026-12-05', checkOut: '2026-12-06' }),
    { 'dest-name': '杭州', sort: 'price_desc', 'hotel-stars': '5', 'max-price': '1500', 'check-in-date': '2026-12-05', 'check-out-date': '2026-12-06' });
  assert.equal(staycationHotelArgs({ city: '杭州', keyword: '温泉' })['key-words'], '温泉');
  assert.equal(staycationHotelArgs({ city: '杭州' }, true)['hotel-stars'], '4,5', 'too few five-stars: widen to four');
  assert.deepEqual(staycationHotelArgs({ city: '杭州', budget: 1500, hotel: '安缦法云' }), { 'dest-name': '杭州', 'key-words': '安缦法云' });
  assert.equal(staycationHotelArgs({ city: '杭州' }, true)['key-words'], undefined);
});

test('the named hotel leads, and the narrator sees its 飞猪 price as not booked', () => {
  const places = [{ name: '甲酒店' }, { name: '杭州富春山居度假村' }];
  assert.equal(rankHotels(places, '富春山居度假村')[0].name, '杭州富春山居度假村');
  const lines = hotelLines([{ name: '杭州富春山居度假村', star: '豪华型', price: '¥1889起' }, { name: '甲酒店', price: '¥900起' }]);
  assert.match(lines[0], /飞猪查询时 ¥1889起\/晚.*还没预订/);
  assert.match(lines[1], /备选酒店：甲酒店/);
});

test('a 飞猪 package only attaches to the hotel it names, never to a neighbour in the same town', async () => {
  const { packageFor, parseStayChoice } = await import('../lib/mango/staycation.mjs');
  const packages = [{ title: '杭州临安湍口众安氡温泉度假酒店1晚+早餐+温泉+晚餐' }, { title: '建德云漫松间温泉美宿' }];
  const hotels = [{ name: '临安湍口众安氡温泉度假酒店' }, { name: '杭州临安湍口众安汇尊温泉度假村' }, { name: '建德云漫松间温泉美宿' }];
  assert.equal(packageFor(hotels[0], packages, hotels, '杭州')?.title, packages[0].title);
  assert.equal(packageFor(hotels[1], packages, hotels, '杭州'), null);
  assert.equal(packageFor(hotels[2], packages, hotels, '杭州')?.title, packages[1].title);
  const hotel = { name: '上海前滩雅辰悦居酒店', city: '上海' };
  const wrong = { title: '上海前滩雅辰酒店套餐', price: 1400 };
  assert.equal(packageFor(hotel, [wrong], [hotel]), null);
  assert.equal(parseStayChoice({ ...hotel, package: wrong }).package, null);
  const branch = { name: '湖畔酒店（东湖店）' };
  assert.equal(packageFor(branch, [{ title: '湖畔酒店西湖店住两晚' }]), null);
  assert.ok(packageFor(branch, [{ title: '湖畔酒店 · 东湖店 一晚含早' }]));
  assert.equal(packageFor(hotels[0], [{ title: hotels[0].name + '或' + hotels[1].name }], hotels), null);
});

test('city-centre luxury first: top brands, then international, then the rest; far from the centre drops', async () => {
  const { rankStayCandidates, brandTier } = await import('../lib/mango/staycation.mjs');
  const near = [120.16, 30.27], far = [119.6, 30.1];
  const places = [
    { id: 'a', name: '杭州郊区温泉度假村', lng: far[0], lat: far[1] },
    { id: 'b', name: '杭州钱江新城万豪酒店', brand: '万豪', lng: near[0], lat: near[1] },
    { id: 'c', name: '杭州柏悦酒店', brand: '柏悦', lng: near[0], lat: near[1] },
  ];
  assert.deepEqual(rankStayCandidates(places, '杭州').map(p => p.id), ['c', 'b', 'a']);
  assert.equal(brandTier({ name: '杭州西子湖四季酒店' }), 2);
  assert.equal(rankStayCandidates(places, '杭州', '泡汤放空').at(-1).id, 'a', 'a resort mood ignores distance but brands still lead');
});

test('Chinese names of luxury brands count, homestays and serviced flats fall behind real hotels (live 飞猪 2026-12-02)', async () => {
  const { rankStayCandidates, brandTier, notHotel } = await import('../lib/mango/staycation.mjs');
  for (const name of ['海南土福湾嘉佩乐度假酒店', '青城山六善酒店', '三亚艾迪逊酒店']) assert.equal(brandTier({ name }), 2, name);
  for (const name of ['上海南新雅皇冠假日酒店', '上海凯宾斯基大酒店', '成都尼依格罗酒店']) assert.equal(brandTier({ name }), 1, name);
  for (const name of ['传家合院·度假民宿（宽窄巷子店）', '上海闲舍shinehouse独栋别墅', '上海淮海路新天地雅诗阁酒店']) assert.ok(notHotel({ name }), name);
  for (const name of ['三亚半岭温泉海韵别墅度假酒店', '上海西郊宾馆', '成都居舍酒店']) assert.ok(!notHotel({ name }), name);
  const at = [104.07, 30.66];
  const places = [{ id: 'homestay', name: '传家合院·度假民宿（宽窄巷子店）' }, { id: 'plain', name: '成都居舍酒店' }, { id: 'niccolo', name: '成都尼依格罗酒店' }].map(p => ({ ...p, lng: at[0], lat: at[1] }));
  assert.deepEqual(rankStayCandidates(places, '成都').map(p => p.id), ['niccolo', 'plain', 'homestay']);
});

test('hotel details drop the model\'s 未提及 / 未写明 filler instead of showing it', async () => {
  const { dropUnstated } = await import('../lib/mango/staycation.mjs');
  assert.equal(dropUnstated('未提及'), '');
  assert.equal(dropUnstated('资料未写明房型朝向。'), '');
  assert.equal(dropUnstated('宠物：未提及'), '');
  assert.equal(dropUnstated('恒温泳池全天开放；SPA未提及'), '恒温泳池全天开放');
  assert.equal(dropUnstated('无边泳池看西湖。'), '无边泳池看西湖。');
});

test('a pick\'s downside never repeats the renovation or weekend reminders shown under the card (live 2026-12-02)', async () => {
  const { stayDownside } = await import('../lib/mango/staycation.mjs');
  assert.equal(stayDownside('2015年装修，公区可能显旧'), '');
  assert.equal(stayDownside('2009年翻新前底子，房间偏老式'), '');
  assert.equal(stayDownside('周六价格明显上涨'), '');
  assert.equal(stayDownside('步行街商圈，临街可能吵'), '步行街商圈，临街可能吵');
});

test('the two reminders use only real numbers: renovated over ten years ago, Saturday 40% dearer than Friday', async () => {
  const { stayWarnings, weekendNights } = await import('../lib/mango/stay-picks.mjs');
  assert.deepEqual(stayWarnings({ renovated: '2012' }, null, 2026).map(w => w.kind), ['old']);
  assert.deepEqual(stayWarnings({ renovated: '2020' }, { fri: 1000, sat: 1500 }, 2026).map(w => w.kind), ['weekend']);
  assert.match(stayWarnings({}, { fri: 1000, sat: 1500 }, 2026)[0].text, /50%/);
  assert.deepEqual(stayWarnings({}, { fri: 1000, sat: 1300 }, 2026), [], 'under 40% says nothing');
  assert.deepEqual(stayWarnings({}, { fri: null, sat: 1500 }, 2026), [], 'a missing price says nothing');
  assert.deepEqual(weekendNights('2026-12-05', '2026-11-29'), { friday: '2026-12-04', saturday: '2026-12-05' });
  assert.deepEqual(weekendNights('2026-12-06', '2026-11-29'), { friday: '2026-12-04', saturday: '2026-12-05' }, 'a Sunday check-in looks at the two days before');
});

test('两晚连住要另查当周五、周六的单晚价格，用同一家酒店的编号比价', async t => {
  const { buildStayPicks } = await import('../lib/mango/stay-picks.mjs');
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { command, args } = JSON.parse(init.body);
    if (command === 'keyword-search') return Response.json({ ok: true, data: { data: { itemList: [] } } });
    requests.push(args);
    const start = args['check-in-date'], end = args['check-out-date'];
    const prices = end === '2026-12-05' ? [400, 580, 790] : start === '2026-12-05' ? [600, 575, 805] : [720, 650, 830];
    const rows = prices.map((price, i) => ({ shId: i + 101, name: '浦东' + i + '酒店', price, longitude: 121.5, latitude: 31.2 }));
    return Response.json({ ok: true, data: { status: 0, data: { itemList: start === '2026-12-05' ? rows.reverse() : rows } } });
  });
  const { picks } = await buildStayPicks({ city: '上海', budget: 900, checkIn: '2026-12-04', checkOut: '2026-12-06' },
    { flyai: { url: 'http://127.0.0.1:9876', secret: 'test' }, model: null, today: '2026-12-01' });
  assert.equal(requests.length, 3);
  assert.ok(requests.every(r => r['max-price'] === '900'));
  assert.equal(picks.length, 3);
  assert.match(picks.find(p => p.id === 'flyai-101').warnings[0].text, /50%（¥600 对 ¥400）/);
  assert.equal(picks.flatMap(p => p.warnings).length, 1);
});

test('「这周六」「下周五」「周六入住」按今天换成日期，这周已过的顺延；「周六比周五贵」不算日期', () => {
  const sunday = '2026-11-29';
  assert.equal(extractSpokenBrief('这周六入住，住一晚', sunday).startDate, '2026-12-05');
  assert.equal(extractSpokenBrief('下周五出发', sunday).startDate, '2026-12-04');
  assert.equal(extractSpokenBrief('周六入住', '2026-12-02').startDate, '2026-12-05');
  assert.equal(extractSpokenBrief('这周末想歇着', sunday).startDate, '2026-12-05');
  assert.equal(extractSpokenBrief('周六比周五贵', sunday).startDate, null);
  assert.equal(extractSpokenBrief('这周六入住，算了还是12月12日入住', sunday).startDate, '2026-12-12');
});

test('点名酒店：书名号里的、「住在杭州新新饭店」都认；「住一晚好酒店」「住个温泉酒店」「住五星酒店」不算', () => {
  assert.equal(readStayRequest('去杭州玩两天，住在杭州新新饭店').hotel, '杭州新新饭店');
  assert.equal(readStayRequest('入住上海浦东丽思卡尔顿酒店').hotel, '上海浦东丽思卡尔顿酒店');
  for (const text of ['杭州，预算1500，想住一晚好酒店', '想住个温泉酒店', '住五星酒店', '住进西湖边的酒店', '酒店我自己订']) assert.equal(readStayRequest(text).hotel, '', text);
});

test('高德照片：只取名字对得上的那家，换成 https；对不上就不给', async () => {
  const { placePhotos } = await import('../lib/mango/cloud-api.mjs');
  const pois = [{ name: '新新饭店停车场', photos: [{ url: 'https://x/a' }] }, { name: '杭州新新饭店', photos: [{ url: 'http://aos-cdn-image.amap.com/1.jpg' }, { url: 'https://store.is.autonavi.com/2' }] }];
  assert.deepEqual(placePhotos(pois, '杭州新新饭店'), ['https://aos-cdn-image.amap.com/1.jpg', 'https://store.is.autonavi.com/2']);
  assert.deepEqual(placePhotos([{ name: '西湖国宾馆', photos: [{ url: 'https://x/b' }] }], '杭州新新饭店'), []);
});
