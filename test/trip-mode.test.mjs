import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTripMode } from '../lib/mango/trip-mode.mjs';

const tc01 = '周末不想出上海，预算 1500，想找个能泡澡看夜景的酒店歇两晚';
const tc02 = '帮我做份北京 4 天特种兵攻略，故宫长城环球影城都要去';
const vague = '周末不知道干嘛，在杭州';
const spa = '周五下班太累了，帮我在杭州找个带私汤的酒店睡到周日';
const both = '这周末就想躺平不想出门，也想打卡古迹';

for (const [label, selected, manual, text, modelHint, expected, switched] of [
  ['TC-01 自动：酒店歇两晚不是强信号，按读需求的判断', 'explore', false, tc01, 'stay', 'stay', false],
  ['TC-02 手选微度假转探索', 'stay', true, tc02, 'stay', 'explore', true],
  ['TC-03 手选微度假，没有强信号', 'stay', true, vague, 'explore', 'stay', false],
  ['手选探索转私汤微度假', 'explore', true, spa, 'explore', 'stay', true],
  ['自动探索忽略反向模型提示', 'stay', false, tc02, 'stay', 'explore', false],
  ['自动遇到双信号优先微度假', 'explore', false, both, 'explore', 'stay', false],
  ['手选探索遇到双信号', 'explore', true, both, 'stay', 'explore', false],
  ['手选微度假遇到双信号', 'stay', true, both, 'explore', 'stay', false],
  ['普通酒店不影响手选探索', 'explore', true, '杭州酒店怎么选', 'stay', 'explore', false],
  ['自动采用模型判断', 'explore', false, vague, 'stay', 'stay', false],
  ['自动忽略上轮模式', 'stay', false, vague, 'explore', 'explore', false],
  ['模型看不出时默认探索', 'stay', false, vague, 'unclear', 'explore', false],
  ['没有模型判断时默认探索', 'stay', false, vague, undefined, 'explore', false],
  ['三个点名地点触发探索', 'stay', true, '想去故宫、长城和颐和园', 'stay', 'explore', true],
  ['三个不同城市触发探索', 'stay', true, '去杭州、南京、苏州', 'stay', 'explore', true],
  ['三个目录外的地名触发探索', 'stay', true, '我想去西湖、灵隐寺、雷峰塔', 'stay', 'explore', true],
  ['同一地名重复不算三个', 'stay', true, '故宫、故宫博物院、故宫', 'explore', 'stay', false],
  ['列举预算、天数和人数不算地名', 'stay', true, '预算一千，三个人，玩两天', 'explore', 'stay', false],
]) {
  test(label, () => {
    const result = resolveTripMode({ requested: { mode: selected, manual }, text, modelHint });
    assert.equal(result.mode, expected);
    assert.equal(result.manual, manual);
    assert.equal(result.switched, switched);
    assert.ok(result.reason);
  });
}

test('Staycation asks the per-night budget unless it is clear', async () => {
  const { stayBudgetKnown, readStayRequest } = await import('../lib/mango/staycation.mjs');
  assert.equal(stayBudgetKnown('杭州，预算1500，想住一晚好酒店', { count: 1 }), true, 'one night: the total is the nightly price');
  assert.equal(stayBudgetKnown('周末不想出上海，预算 1500，想找个能泡澡看夜景的酒店歇两晚', { count: 2 }), false, 'two nights: 1500 could be the total');
  assert.equal(stayBudgetKnown('周末不知道干嘛，在杭州'), false);
  assert.equal(stayBudgetKnown('每晚 800 以内', { count: 2 }), true);
  assert.equal(stayBudgetKnown('不设上限'), true);
  assert.equal(stayBudgetKnown('想在上海住一晚好酒店，就住「上海浦东丽思卡尔顿酒店」，12月12日入住，2天1晚'), true, 'a named hotel needs no budget question');
  assert.equal(readStayRequest('每晚 1500 以内').budget, 1500, 'the budget chips read back as a nightly budget');
});

test('in Staycation, answering the date, nights or budget goes on planning however the question was worded', async () => {
  const { wantsTripEssentialsPrompt } = await import('../lib/mango/agent.mjs');
  const stay = { mode: 'stay', manual: false };
  for (const input of ['这周六入住', '12月5日周六入住', '每晚 800 以内', '不设上限']) {
    assert.equal(wantsTripEssentialsPrompt({ input, messages: [{ role: 'agent', text: '你说个日子我就去挑。' }], tripMode: stay }), true, input);
  }
  assert.equal(wantsTripEssentialsPrompt({ input: '这周六入住', messages: [{ role: 'agent', text: '你说个日子我就去挑。' }], tripMode: { mode: 'explore', manual: false } }), false, 'explore keeps the old rule');
});

test('only "the hotel itself is the point" counts as a Staycation signal', async () => {
  const { hasStaySignal } = await import('../lib/mango/trip-mode.mjs');
  for (const text of ['这周末不想出门', '就在酒店待着', '躺平两天', '补觉', '睡到自然醒']) assert.equal(hasStaySignal(text), true, text);
  for (const text of ['帮我在杭州找个好酒店', '想住一晚好酒店', '找个带私汤的酒店', '温泉酒店', '就住「杭州柏悦酒店」']) assert.equal(hasStaySignal(text), false, text);
});
