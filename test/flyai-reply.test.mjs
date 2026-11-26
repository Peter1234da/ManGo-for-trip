import test from 'node:test';
import assert from 'node:assert/strict';
import { ticketSelfServiceHandoff } from '../lib/mango/reply-check.mjs';
import { remindUnverifiedReply } from '../lib/mango/evidence.mjs';

test('ticket replies catch the observed ways of pushing lookup back to the traveller', () => {
  for (const reply of [
    '你按上面这几个时刻去比一下当天的实际票价就行。',
    '得在订票的时候再看。',
    '买票前去 12306 确认一下最稳。',
    '买的时候再核对。',
    '去比一下。',
    '订票的时候再看。',
    '去12306确认。',
    '班期和票价都得去正式渠道再确认一遍。',
    '你在订票软件上按12月5号筛一眼比我靠谱。',
    '你可以自行查票。',
    '只能在站内或购票页面看当天的车。',
    '出票前你再看一眼。',
    '出票前再确认一下。',
  ]) assert.equal(ticketSelfServiceHandoff(reply), true, reply);
});

test('ticket replies allow Tuantuan to do the follow-up and preserve query-time caveats', () => {
  for (const reply of [
    '要不要我换个时段再查？',
    '我帮你去比一下当天的实际票价。',
    '我再去12306确认一下。',
    '不用你去12306确认，我继续查。',
    '这次没拿到可确认的票价，要不要我接着查下午的航班？',
    '查询时二等座114元，价格和余票会变化，尚未预订。',
  ]) assert.equal(ticketSelfServiceHandoff(reply), false, reply);
});

test('query-time prices do not get another automatic price reminder', () => {
  const reply = 'D8652二等座114元。这是本次查询时价格，尚未预订。';
  assert.equal(remindUnverifiedReply(reply, { sources: [], facts: [] }), reply);
});

test('prices backed by Flyai transport facts do not get an automatic price reminder', () => {
  const reply = 'D8652二等座114元，坐这班时间合适。';
  const evidence = { sources: [{ id: 'flyai-1', provider: 'flyai', isCurrent: true, excerpt: '查询时最低价114.00' }],
    facts: [{ kind: 'transport', text: 'D8652查询时最低价114元。', sourceIds: ['flyai-1'], status: 'sourced' }] };
  assert.equal(remindUnverifiedReply(reply, evidence), reply);
});

test('a query-time price caveat still leaves unrelated opening hours to check', () => {
  const reply = '车票查询时价格114元。景区每天8点开放。';
  const result = remindUnverifiedReply(reply, { sources: [], facts: [] });
  assert.doesNotMatch(result, /具体票价|费用/);
  assert.match(result, /具体开放时间/);
});

test('query-time fare wording may omit the currency unit in conversation', () => {
  const reply = '二等座查询时大概 114。这些是候选班次，价格和余票会变化。';
  assert.equal(remindUnverifiedReply(reply, { sources: [], facts: [] }), reply);
});

test('explicitly missing flight prices do not generate another request to check prices', () => {
  for (const reply of ['几个班次都还有票，价格那边暂时没显示出来。', '这次没拿到可确认的票价，要不要我换个时段再查？']) {
    assert.equal(remindUnverifiedReply(reply, { sources: [], facts: [] }), reply);
  }
});
