import test from 'node:test';
import assert from 'node:assert/strict';
import { readMemberships, mergeMemberships, groupForHotel, stayBenefits, membershipChange, savedMemberships } from '../lib/mango/loyalty.mjs';

test('从用户的话里认出会员等级，长的等级名先认', () => {
  const tiers = text => readMemberships(text).map(({ group, tier }) => ({ group, tier }));
  assert.deepEqual(tiers('我是万豪白金，希尔顿钻石会员'), [{ group: '万豪', tier: '尊贵白金卡会员' }, { group: '希尔顿', tier: '钻石会籍' }]);
  assert.deepEqual(tiers('万豪金卡'), [{ group: '万豪', tier: '尊贵金卡会员' }]);
  assert.deepEqual(tiers('华住玫瑰金'), [{ group: '华住', tier: '玫瑰金会员' }]);
  assert.deepEqual(tiers('飞猪F4，还有88VIP'), [{ group: '飞猪', tier: 'F4' }, { group: '88VIP', tier: '88VIP' }]);
  assert.deepEqual(readMemberships('我是万豪白金').map(item => item.quote), ['万豪白金']);
  assert.deepEqual(readMemberships('想住万豪'), []);
});

test('同一家集团以新说的等级为准', () => {
  assert.deepEqual(mergeMemberships([{ group: '万豪', tier: '尊贵金卡会员' }, { group: '凯悦', tier: '探索者' }], [{ group: '万豪', tier: '尊贵白金卡会员' }]),
    [{ group: '凯悦', tier: '探索者' }, { group: '万豪', tier: '尊贵白金卡会员' }]);
});

test('按酒店名认集团，四季这类不在表里的认不出', () => {
  assert.equal(groupForHotel({ name: '上海浦东丽思卡尔顿酒店' }), '万豪');
  assert.equal(groupForHotel({ name: '杭州西子湖四季酒店' }), null);
});

test('只拿官方写明的权益，带出处；集团对不上不讲', () => {
  const [benefit] = stayBenefits({ name: '上海浦东丽思卡尔顿酒店' }, [{ group: '万豪', tier: '尊贵白金卡会员' }]);
  assert.equal(benefit.tier, '尊贵白金卡会员');
  assert.ok(benefit.perks.some(perk => /16:00 延迟退房/.test(perk.text) && perk.source.startsWith('https://www.marriott.com.cn')));
  assert.ok(benefit.perks.every(perk => !/定级条件|官方页未写|〔/.test(perk.text)));
  assert.ok(benefit.points.length > 0);
  assert.deepEqual(stayBenefits({ name: '杭州西子湖四季酒店' }, [{ group: '万豪', tier: '尊贵白金卡会员' }]), []);
});

test('会员等级记进档案：一个集团一条，原话作依据，读回来一样', () => {
  const [member] = readMemberships('对了我是万豪白金');
  const change = membershipChange(member);
  assert.deepEqual(change, { action: 'set', key: 'loyalty.marriott', category: 'loyalty', value: '尊贵白金卡会员', quote: '万豪白金' });
  assert.deepEqual(savedMemberships({ entries: [{ key: change.key, value: change.value }, { key: 'budget.level', value: '舒适一点' }] }), [{ group: '万豪', tier: '尊贵白金卡会员' }]);
});

test('酒廊只给官网列出的品牌：丽思卡尔顿没有，威斯汀有；档案里写成长名字也认得', () => {
  const member = [{ group: '万豪', tier: '万豪旅享家尊贵白金卡会员' }];
  const ritz = stayBenefits({ name: '上海浦东丽思卡尔顿酒店' }, member)[0];
  assert.equal(ritz.tier, '尊贵白金卡会员');
  assert.ok(!ritz.perks.some(perk => /可用指定品牌开放的酒廊/.test(perk.text)));
  assert.ok(ritz.perks.some(perk => /16:00 延迟退房/.test(perk.text)));
  const westin = stayBenefits({ name: '上海威斯汀大饭店' }, member)[0];
  assert.ok(westin.perks.some(perk => /可用指定品牌开放的酒廊/.test(perk.text)));
});

test('飞猪把丽思卡尔顿的品牌写成「万豪」时，酒廊照样不算', () => {
  const [ritz] = stayBenefits({ name: '上海浦东丽思卡尔顿酒店', brand: '万豪' }, [{ group: '万豪', tier: '尊贵白金卡会员' }]);
  assert.ok(!ritz.perks.some(perk => /可用指定品牌开放的酒廊/.test(perk.text)));
});
