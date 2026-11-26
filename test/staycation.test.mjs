import test from 'node:test';
import assert from 'node:assert/strict';
import { isStaycation, readStayRequest, rankHotels, hotelLines } from '../lib/mango/staycation.mjs';
import { staycationHotelArgs } from '../lib/mango/flyai.mjs';
import { wantsTripEssentialsPrompt } from '../lib/mango/agent.mjs';
import { extractSpokenBrief } from '../lib/mango/planning-brief.mjs';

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

test('hotel search asks 飞猪 for 4–5 star 度假 hotels under the budget, or the named hotel at any price', () => {
  assert.deepEqual(staycationHotelArgs({ city: '杭州', budget: 1500, checkIn: '2026-12-05', checkOut: '2026-12-06' }),
    { 'dest-name': '杭州', sort: 'price_desc', 'key-words': '度假', 'hotel-stars': '4,5', 'max-price': '1500', 'check-in-date': '2026-12-05', 'check-out-date': '2026-12-06' });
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
  const { packageFor } = await import('../lib/mango/staycation.mjs');
  const packages = [{ title: '杭州临安湍口众安氡温泉度假酒店1晚+早餐+温泉+晚餐' }, { title: '建德云漫松间温泉美宿' }];
  const hotels = [{ name: '临安湍口众安氡温泉度假酒店' }, { name: '杭州临安湍口众安汇尊温泉度假村' }, { name: '建德云漫松间温泉美宿' }];
  assert.equal(packageFor(hotels[0], packages, hotels, '杭州')?.title, packages[0].title);
  assert.equal(packageFor(hotels[1], packages, hotels, '杭州'), null);
  assert.equal(packageFor(hotels[2], packages, hotels, '杭州')?.title, packages[1].title);
});
