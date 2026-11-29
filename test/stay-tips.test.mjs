import test from 'node:test';
import assert from 'node:assert/strict';
import asks from '../data/stay-tips/hotel-asks.json' with { type: 'json' };
import { stayOccasions, pickStayTips, stayMessage, stayTipLines, stayTips } from '../lib/mango/stay-tips.mjs';

test('every ask is phrased as something to ask, never a promise about this hotel', () => {
  const ids = new Set();
  for (const ask of asks) {
    assert.ok(!ids.has(ask.id), `重复的编号 ${ask.id}`);
    ids.add(ask.id);
    assert.match(ask.when, /^(anniversary|kids|late|early|resort|sleep|any)$/, `${ask.id} 的场合写错了`);
    assert.ok(!/一定|保证|必送|免费送/.test(ask.text), `${ask.id} 写成了承诺：只能说「可以问问」，不能说一定有`);
    assert.ok(!/丽思|瑞吉|康莱德|柏悦|四季|半岛|安达仕/.test(ask.text), `${ask.id} 点了具体品牌：没法逐家核实，改成一般说法`);
  }
});

test('occasions come from words, companions, hotel and intercity trains', () => {
  assert.deepEqual(stayOccasions({ text: '下周六结婚纪念日，想住一晚好酒店' }), ['anniversary']);
  assert.deepEqual(stayOccasions({ text: '周末住一晚', companions: '带孩子' }), ['kids']);
  assert.deepEqual(stayOccasions({ text: '住一晚', intercity: true }), ['late']);
  assert.deepEqual(stayOccasions({ text: '住一晚', hotel: { name: '杭州富春山居度假村' } }), ['resort']);
  assert.deepEqual(stayOccasions({ text: '住一晚', hotel: { name: '某酒店', slot: '睡眠回血性价比' } }), ['sleep']);
  assert.deepEqual(stayOccasions({ text: '住一晚' }), []);
});

test('picks occasion tips first, at most three, and fills with general ones', () => {
  const both = pickStayTips(['anniversary', 'kids']);
  assert.deepEqual(both.map(tip => tip.id), ['anniversary-setup', 'anniversary-dinner', 'kids-items']);
  const none = pickStayTips([]);
  assert.equal(none.length, 3);
  assert.ok(none.every(tip => tip.id.startsWith('any-')));
});

test('message to the hotel only when it is worth telling ahead', () => {
  assert.equal(stayMessage({ hotel: '某酒店', checkIn: '2026-12-05', occasions: ['sleep'] }), null);
  const message = stayMessage({ hotel: '杭州西子湖四季酒店', checkIn: '2026-12-05', nights: 1, occasions: ['anniversary', 'late'], text: '结婚纪念日' });
  assert.equal(message, '您好，我预订了12月5日入住杭州西子湖四季酒店，住1晚。这次是结婚纪念日，想问问能不能帮忙简单布置一下房间或准备一张卡片；退房后还要赶车，想问问退房后能不能寄存行李、用一下泳池或淋浴间。如果不方便也没关系，谢谢！');
});

test('narrate lines say these are asks, and nothing when empty', () => {
  assert.deepEqual(stayTipLines({}), []);
  const result = stayTips({ text: '带宝宝住一晚', hotel: { name: '某度假酒店' }, checkIn: '2026-12-05' });
  assert.deepEqual(result.occasions, ['kids', 'resort']);
  const lines = stayTipLines(result);
  assert.match(lines[0], /可以问一句/);
  assert.match(lines[1], /婴儿床/);
});
