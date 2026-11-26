import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayCountText, tagOptions } from '../components/mango/travel/trip-tags.ts';
import { proposalScope, assertProposalScope } from '../lib/mango/agent-proposal-scope.mjs';
import { toolUnavailable, keepTripInstructions } from '../lib/mango/agent.mjs';

// Changing the length from the 天数 tag is an edit of the draft on screen, not a redo.
const base = { title: '厦门', city: 'xiamen', cityName: '厦门', dayCount: 2, items: [
  { id: 'a', name: '鼓浪屿', type: 'place', day: 0, period: 0 },
  { id: 'b', name: '沙坡尾', type: 'place', day: 1, period: 1 },
] };

test('the 天数 tag says what to keep when a trip is on screen', () => {
  assert.equal(dayCountText(3, 2, true), '天数改成 3 天，前面排好的保留，多出来的天你来补');
  assert.equal(dayCountText(1, 2, true), '天数改成 1 天，放不下的挪到剩下几天，实在放不下就去掉，回复里说一下去掉了哪些');
  assert.equal(dayCountText(3, 2, false), '天数改成 3 天', 'no draft yet: just the number');
  const options = tagOptions('days', { dayCount: 2 }, '2026-11-17', true);
  assert.equal(options.find(option => option.label === '三天')?.send, '天数改成 3 天，前面排好的保留，多出来的天你来补');
  assert.equal(options.find(option => option.label === '一天')?.send, '天数改成 1 天，放不下的挪到剩下几天，实在放不下就去掉，回复里说一下去掉了哪些');
});

test('those sentences are edits: no whole redo, but propose_changes may change dayCount anywhere', () => {
  for (const sentence of [dayCountText(3, 2, true), dayCountText(1, 2, true)]) {
    const scope = proposalScope(sentence, base, null);
    assert.equal(scope.allowReplace, false, sentence);
    assert.deepEqual(scope.days, [], sentence);
    assert.deepEqual(scope.itemIds, [], sentence);
  }
  const scope = proposalScope(dayCountText(3, 2, true), base, null);
  const longer = { ...base, dayCount: 3, items: [...base.items, { id: 'c', name: '园林植物园', type: 'place', day: 2, period: 0 }] };
  assert.doesNotThrow(() => assertProposalScope(scope, base, longer, [{ type: 'add', item: longer.items[2] }], { dayCount: 3 }));
});

test('redoing a trip the user only asked to adjust points 团团 to propose_changes', () => {
  const scope = proposalScope(dayCountText(3, 2, true), base, null);
  const error = toolUnavailable('propose_itinerary', base, scope);
  assert.equal(error.message, keepTripInstructions);
  for (const word of ['propose_changes', 'dayCount', 'add', 'move', 'dayNumber', '不要只回一段文字']) assert.ok(error.message.includes(word), word);
  assert.equal(error.code, 'INVALID_TOOL_ARGUMENTS');
  assert.match(toolUnavailable('get_route', base, scope).message, /当前轮次未提供该工具/);
  assert.match(toolUnavailable('propose_itinerary', null, { allowReplace: true }).message, /当前轮次未提供该工具/);
});
