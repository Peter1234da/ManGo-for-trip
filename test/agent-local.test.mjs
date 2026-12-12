import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAgent } from '../lib/mango/agent.mjs';
import { localAnswer, dayLines, stopDescription } from '../lib/mango/agent-local.mjs';
import { proposalScope } from '../lib/mango/agent-proposal-scope.mjs';

const draft = { title: '杭州两天', city: 'hangzhou', cityName: '杭州', dayCount: 2, startDate: '2027-01-16', items: [
  { id: 'lake', type: 'place', day: 0, period: 0, name: '西湖', time: '去湖边走走', note: '保留这段私人笔记' },
  { id: 'temple', type: 'place', day: 1, period: 0, name: '灵隐寺', time: '从正门进去慢慢走', timing: { startMinute: 540 } },
  { id: 'meal', type: 'food', day: 1, period: 1, name: '午饭', time: '在附近吃个午饭' },
  { id: 'tea', type: 'place', day: 1, period: 2, name: '龙井村', time: '沿着茶园走一段' },
] };
const request = (input, context = {}) => runAgent({ input, messages: [], context: { proposalContractVersion: 1, ...context } },
  { provider: 'bailian', key: 'mock' }, undefined, { beforeModel: () => assert.fail('不应请求模型'), loadTripHistory: () => assert.fail('本地答复不用查历史行程') });

test('简单招呼和查看指定日期使用当前草稿，保留餐饮与实际时段，不产生模型用量', async () => {
  for (const input of ['你好', '嗨！', '谢谢你']) {
    const result = await request(input);
    assert.equal(result.usage.total_tokens, 0);
    assert.equal(result.provider, '本地');
    assert.equal(result.model, null);
    assert.equal(result.metrics.modelCalls, 0);
    assert.ok(result.reply);
  }
  for (const input of ['第2天都有哪些安排？', '看看第二天的行程']) {
    const result = await request(input, { draft, trip: { ...draft, items: [draft.items[0]] } });
    assert.match(result.reply, /第2天 · 1月17日\n上午\n· 灵隐寺｜09:00 .*\n下午\n· 午饭｜.*\n傍晚\n· 龙井村｜/);
    assert.doesNotMatch(result.reply, /西湖/);
    assert.equal(result.proposal, null);
    assert.equal(result.metrics.modelCalls, 0);
  }
});

test('已编辑行程按画布计算出的到达时间回答，时段标题只显示一次', () => {
  const trip = structuredClone(draft);
  trip.items[1].timing.durationMinutes = 120;
  trip.items[2].time = '第2天中午｜09:00 在附近吃一碗片儿川';
  trip.items[2].timing = { startMinute: 540, durationMinutes: 45 };
  trip.extras = { connections: [{ id: 'p', kind: 'travel', fromId: 'temple', toId: 'meal', mode: 'taxi', status: 'ready', durationMinutes: 26 }] };
  const reply = localAnswer('第二天的行程', { draft: trip }, {}).reply;
  assert.match(reply, /午饭｜11:26 在附近吃一碗片儿川/);
  assert.doesNotMatch(reply, /｜第2天/);
  assert.match(dayLines(trip, 1), /午饭｜09:00 在附近/);
  assert.equal(stopDescription('下午从南门进'), '下午从南门进');
  assert.equal(stopDescription('第2天再取行李'), '第2天再取行李');
  assert.equal(stopDescription('第 2 天上午 | 走过茶园去喝茶'), '走过茶园去喝茶');
});

test('仅在草稿天数和首尾城市都对上时，重复确认出发地不用再请求模型', async () => {
  const plan = { ...draft, items: [
    { ...draft.items[0], id: 'start', type: 'leave', cityName: '广州市', name: '广州南站' },
    ...draft.items,
    { ...draft.items[3], id: 'end', type: 'arrive', cityName: '广州', name: '广州南站' },
  ] };
  const result = await request('就两天，广州出发', { draft: plan });
  assert.equal(result.metrics.localAction, 'confirmed_route');
  assert.equal(result.usage.total_tokens, 0);
  assert.equal(result.proposal, null);
  for (const text of ['三天，广州出发', '两天，上海出发', '两天，广州出发？', '两天，广州出发，不要坐飞机']) {
    assert.equal(localAnswer(text, { draft: plan }, proposalScope(text, plan)), null);
  }
  assert.equal(localAnswer('就两天，广州出发', { draft }, proposalScope('就两天，广州出发', draft)), null);
});

test('明确将一个时段改为自由活动仍需确认，无关卡片和原始数据完整保留', async () => {
  const before = structuredClone(draft);
  const result = await request('帮我把第二天上午改成自由活动', { draft });
  assert.equal(result.metrics.modelCalls, 0);
  assert.equal(result.proposalChange.mode, 'patch');
  assert.equal(result.proposal.items.find(i => i.name === '自由活动')?.day, 1);
  assert.equal(result.proposal.items.find(i => i.name === '自由活动')?.period, 0);
  assert.deepEqual(result.proposal.items.filter(i => i.name !== '自由活动'), draft.items.filter(i => i.id !== 'temple'));
  assert.deepEqual(draft, before);
  assert.match(result.reply, /确认/);
});

test('涉及额外需求、锁定时间、交通、图片或疑问时不直接改动', () => {
  const input = '把第二天上午改成自由活动';
  const scope = proposalScope(input, draft);
  for (const patch of [{ type: 'arrive' }, { timing: { locked: true } }, { name: '入住酒店' }]) {
    const copy = structuredClone(draft);
    Object.assign(copy.items[1], patch);
    assert.equal(localAnswer(input, { draft: copy }, scope), null);
  }
  for (const text of [input + '？', input + '，顺便订酒店', '第二天为什么这样安排', '看看第3天的安排']) {
    assert.equal(localAnswer(text, { draft }, scope), null);
  }
  assert.equal(localAnswer(input, { draft, hasImages: true }, scope), null);
});
