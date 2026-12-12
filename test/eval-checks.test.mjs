import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCase, cityDays, noteBody } from '../scripts/eval/checks.mjs';

const item = (day, type, name, cityName, time = '') => ({ id: `${day}-${name}`, day, type, name, cityName, time });
const verdict = (checks, id) => checks.find(c => c.id === id)?.pass;

test('a note that is only a time of day says nothing', () => {
  assert.equal(noteBody('上午十点半出门'), '');
  assert.equal(noteBody('中午'), '');
  assert.equal(noteBody('14:00 建议湖边散步，不必绕完整圈'), '湖边散步，不必绕完整圈');
  assert.equal(noteBody('上午从龙龛码头进，沿湖骑到磻溪S湾'), '从龙龛码头进，沿湖骑到磻溪S湾');
});

test('the 云南 5 天 draft the user complained about fails the checks it should', () => {
  const items = [
    item(0, 'leave', '白云国际机场', '广州'), item(0, 'arrive', '丽江三义国际机场', '丽江'), item(0, 'rest', '古城客栈落脚', '丽江'),
    item(1, 'place', '白沙古镇', '丽江', '上午十点半出门'), item(1, 'food', '白沙主街小吃当午饭', '丽江', '中午'), item(1, 'place', '丽江古城', '丽江', '傍晚'),
    item(2, 'food', '古城附近吃午饭', '丽江', '中午'), item(2, 'place', '丽江古城', '丽江', '下午'),
    item(3, 'leave', '丽江站', '丽江'), item(3, 'arrive', '大理站', '大理'), item(3, 'place', '大理古城', '大理', '傍晚'),
    item(4, 'place', '龙龛码头', '大理', '上午'), item(4, 'leave', '大理凤仪机场', '大理'),
  ];
  const checks = checkCase({ kind: 'plan', expect: { cityDaysAtLeast: { city: '大理', than: '丽江' } } },
    { reply: '草稿排好了：11月23日—27日，丽江、大理 5 天 4 晚', proposal: { dayCount: 5, items } });
  assert.equal(verdict(checks, 'norepeat'), false);
  assert.equal(verdict(checks, 'howto'), false);
  assert.equal(verdict(checks, 'allocation'), false);
  assert.equal(verdict(checks, 'template'), false);
  assert.equal(verdict(checks, 'dense'), false);
});

test('错误出发地、游览城市、天数以及两地都排零天的行程不能通过', () => {
  const expected = { kind: 'plan', expect: { origin: '广州', cities: ['大理', '丽江'], days: 5, cityDaysAtLeast: { city: '大理', than: '丽江' } } };
  const items = [item(0, 'leave', '北京南站', '北京'), item(0, 'place', '广州塔', '广州'), item(1, 'arrive', '广州南站', '广州')];
  const checks = checkCase(expected, { tripBrief: { origin: '广州' }, proposal: { cityName: '大理', dayCount: 2, items } });
  for (const id of ['origin', 'destination', 'days', 'allocation']) assert.equal(verdict(checks, id), false, id);
});

test('a full, well-written draft passes', () => {
  const items = [
    item(0, 'arrive', '大理站', '大理'), item(0, 'place', '大理古城', '大理', '傍晚从南门进城，先去人民路吃晚饭'),
    item(1, 'place', '洱海生态廊道', '大理', '上午从龙龛码头进，沿湖骑到磻溪S湾'), item(1, 'food', '才村吃饭', '大理', '才村码头边的农家菜，吃酸辣鱼'), item(1, 'place', '喜洲古镇', '大理', '下午逛麦田和严家大院，傍晚光最好'),
    item(2, 'place', '双廊', '大理', '上午坐车过去，在海边咖啡馆拍湖景'), item(2, 'leave', '大理凤仪机场', '大理'),
  ];
  const checks = checkCase({ kind: 'plan' }, { reply: '大理三天，洱海一圈最出片。', proposal: { dayCount: 3, items } });
  for (const id of ['draft', 'dense', 'norepeat', 'howto', 'template', 'nosource']) assert.equal(verdict(checks, id), true, id);
  assert.deepEqual(cityDays(items), { 大理: 3 });
});

test('卡片地点在大理却先写已到丽江时，不能当成完整可用的行程', () => {
  const check = text => verdict(checkCase({ kind: 'plan' }, { proposal: { dayCount: 2, items: [
    item(0, 'place', '才村码头', '大理', text), item(1, 'place', '白沙古镇', '丽江', '走进小巷看雪山'),
  ] } }), 'route');
  assert.equal(check('从大理坐城际车到丽江，先到住处放行李再去洱海边。'), false);
  assert.equal(check('先在码头看晨光，逛完再坐车去丽江。'), true);
});

test('a question answered with a form to fill fails noform', () => {
  const fail = checkCase({ kind: 'qa' }, { reply: '石林精华线大约七千步。想排行程的话：你打算哪天出发、玩几天？' });
  const pass = checkCase({ kind: 'qa' }, { reply: '石林精华线大约七千步，观光车能省一段。要不要我顺手把石林排进行程？' });
  assert.equal(verdict(fail, 'noform'), false);
  assert.equal(verdict(pass, 'noform'), true);
  assert.equal(verdict(pass, 'draft'), null);
});

test('模式评测按最后一轮的模式和纠偏标志打分，追问也能检查', () => {
  const sample = { kind: 'plan', tripMode: { mode: 'stay', manual: true }, expect: { staycation: false, switched: true } };
  const result = { reply: '哪天出发？', tripMode: { mode: 'explore', manual: true, switched: true } };
  const checks = checkCase(sample, result);
  assert.equal(verdict(checks, 'tripMode'), true);
  assert.equal(verdict(checks, 'switched'), true);
  assert.equal(verdict(checkCase(sample, { ...result, tripMode: { mode: 'stay', switched: false } }), 'tripMode'), false);
  assert.equal(verdict(checkCase(sample, { ...result, tripMode: { mode: 'explore', switched: false } }), 'switched'), false);
  assert.equal(verdict(checkCase({ kind: 'plan' }, result), 'switched'), undefined);
});

test('报房价时，查询时的参考价和还没预订两件事都要说明', () => {
  const check = reply => verdict(checkCase({ kind: 'plan', expect: { staycation: true } },
    { proposal: { dayCount: 2, items: [item(0, 'place', '滨江酒店', '上海')] }, reply }), 'hotelprice');
  assert.equal(check('房价 688 元，还没预订。'), false);
  assert.equal(check('飞猪查询时每晚 ¥688。'), false);
  assert.equal(check('飞猪查询时每晚 ¥688 起，还没预订。'), true);
});

test('Staycation 第一轮：点卡片的用例检查挑了几家、有没有定位、多快出来', () => {
  const sample = { kind: 'plan', expect: { staycation: true }, turns: ['杭州住一晚', '@pick'] };
  const turns = [{ ms: 21000, result: { stayPicks: [{ slot: '景观出片', name: 'A' }, { slot: '馆内玩乐', name: 'B' }] } }, { ms: 80000, result: {} }];
  const checks = checkCase(sample, { reply: '' }, turns);
  assert.equal(checks.find(c => c.id === 'picks').pass, true);
  assert.equal(checks.find(c => c.id === 'picksfast').pass, true);
  const slow = checkCase(sample, { reply: '' }, [{ ...turns[0], ms: 45000 }, turns[1]]);
  assert.equal(slow.find(c => c.id === 'picksfast').pass, false);
  assert.equal(checkCase({ ...sample, turns: ['杭州住一晚'] }, { reply: '' }, turns).find(c => c.id === 'picks'), undefined);
});
