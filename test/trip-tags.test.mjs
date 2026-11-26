import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayBrief, planningBrief } from '../lib/mango/planning-brief.mjs';
import { dateRange, dayWord, tagFacts, tagOptions, tripTags } from '../components/mango/travel/trip-tags.ts';

// C: the tag row under the chat title.
const said = '11 月 28 号从广州去厦门玩两天，轻松点';
const profile = { entries: [
  { key: 'trip.origin', value: '广州', quote: '从广州' },
  { key: 'trip.start_date', value: '2026-11-28', quote: '11 月 28 号' },
  { key: 'trip.day_count', value: '2', quote: '两天' },
  { key: 'trip.intensity', value: '轻松', quote: '轻松点' },
] };

test('displayBrief returns only what is known, plus the destination 团团 reported', () => {
  const brief = planningBrief(profile, said, '2026-11-17');
  assert.deepEqual(displayBrief(brief, profile, {}, '厦门'), { destination: '厦门', origin: '广州', startDate: '2026-11-28', dayCount: 2, intensity: '轻松' });
  assert.deepEqual(displayBrief(planningBrief({ entries: [] }, '随便聊聊', '2026-11-17'), { entries: [] }, {}, ''), {});
});

test('displayBrief shows companions only when said in this chat, while budget carries over from the profile', () => {
  const withHabits = { entries: [...profile.entries, { key: 'companions.usual', value: '独自', quote: '一个人' }, { key: 'budget.level', value: '性价比' }] };
  const shownHere = displayBrief(planningBrief(withHabits, `${said}，一个人去`, '2026-11-17'), withHabits, {}, '');
  assert.equal(shownHere.companions, '独自');
  assert.equal(shownHere.budget, '性价比');
  const shownNewChat = displayBrief(planningBrief(withHabits, '丽江玩两天怎么安排', '2026-11-17'), withHabits, {}, '');
  assert.equal(shownNewChat.companions, undefined);
  assert.equal(shownNewChat.budget, '性价比');
  assert.equal(displayBrief(null, { entries: [] }, { lowBudget: true }).budget, '省钱');
  assert.equal(displayBrief(null, { entries: [] }, { lowBudget: false }).budget, undefined);
});

test('dates and days read like the doc example', () => {
  assert.equal(dateRange('2026-11-28', 2), '11/28–29');
  assert.equal(dateRange('2026-11-30', 2), '11/30–12/1');
  assert.equal(dateRange('2026-11-28', 1), '11/28');
  assert.equal(dayWord(2), '两天');
  assert.equal(dayWord(14), '14 天');
});

test('tags list only known items in order, and the draft wins for city, date and length', () => {
  const brief = { destination: '厦门', origin: '广州', startDate: '2026-11-28', dayCount: 2, intensity: '轻松' };
  assert.deepEqual(tripTags(tagFacts(brief, null)).map(tag => tag.label), ['厦门', '11/28–29', '两天', '广州出发', '轻松']);
  const draft = { title: '泉州', city: 'quanzhou', cityName: '泉州', dayCount: 3, startDate: '2026-12-05', items: [] };
  assert.deepEqual(tripTags(tagFacts(brief, draft)).map(tag => tag.label).slice(0, 3), ['泉州', '12/5–7', '三天']);
  assert.deepEqual(tripTags(tagFacts(null, null)), []);
  assert.deepEqual(tripTags(tagFacts({ origin: '', style: '   ', dayCount: 0 }, null)), [], 'blank values are not shown');
  assert.equal(tagFacts({ companions: '独自' }, null, { companions: '朋友' }).companions, '朋友', 'a tag pick in this chat wins');
});

test('tag menus send the sentence the user would have typed', () => {
  const facts = { startDate: '2026-11-28', dayCount: 2, intensity: '轻松' };
  const days = tagOptions('days', facts, '2026-11-17');
  assert.equal(days.find(option => option.selected)?.label, '两天');
  assert.equal(days.find(option => option.label === '三天')?.send, '天数改成 3 天');
  const dates = tagOptions('dates', facts, '2026-11-17');
  assert.equal(dates.find(option => option.label.startsWith('推后一周'))?.send, '日期改成 12/5–6');
  assert.ok(!tagOptions('dates', facts, '2026-11-28').some(option => option.label.startsWith('提前一天')), 'never moves into the past');
  assert.equal(tagOptions('intensity', facts, '2026-11-17').find(option => option.label === '适中')?.send, '节奏改成适中');
  const companion = tagOptions('companions', facts, '2026-11-17').find(option => option.label === '朋友');
  assert.deepEqual(companion?.choice, { key: 'companions', value: '朋友' });
  assert.ok(tagOptions('origin', facts, '2026-11-17').some(option => option.locate));
  assert.ok(tagOptions('destination', facts, '2026-11-17').every(option => option.prefill));
});
