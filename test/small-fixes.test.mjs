import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeNamesMatch, catalogCity } from '../lib/mango/place-identity.mjs';
import { ensureNextStepOption } from '../lib/mango/reply-check.mjs';

test('a map POI named <景区><景点> matches the 景点, but gates and services do not', () => {
  assert.ok(placeNamesMatch('蓝月谷', '玉龙雪山国家级风景名胜区蓝月谷', '丽江'));
  assert.ok(!placeNamesMatch('蓝月谷', '蓝月谷景区-讲解服务中心', '丽江'));
  assert.ok(!placeNamesMatch('蓝月谷', '蓝月谷发车点', '丽江'));
  assert.ok(!placeNamesMatch('公园', '人民公园公园', '成都'));
});

test('county-level city names resolve to the catalog prefecture', () => {
  assert.equal(catalogCity('香格里拉市'), '迪庆');
  assert.equal(catalogCity('景洪'), '西双版纳');
  assert.equal(catalogCity('迪庆藏族自治州'), '迪庆');
  assert.equal(catalogCity('丽江市'), '丽江');
});

test('no second next-step line when the reply already offers one', () => {
  const reply = '半天就够。\n你要是打算把这趟排成完整行程，跟我说从哪出发、几号走、几天，我直接给你铺开。';
  assert.equal(ensureNextStepOption(reply, [], '普达措值得去吗').reply, reply);
  const offer = '你要是说个出发日期和待几天，我就把龙龛、才村、喜洲这几处按天接起来。';
  assert.equal(ensureNextStepOption(offer, [], '洱海怎么玩').reply, offer);
  assert.match(ensureNextStepOption('石林半天够。', [], '石林半天够吗').reply, /要不要我接着/);
});

test('with an itinerary on screen, no stale "排成完整行程" offer and no save chips', () => {
  const result = ensureNextStepOption('换好了，第二天只动了一处。', ['好，帮我确认保存', '把韩文公祠挪到第一天'], '第二天换成韩文公祠', true);
  assert.equal(result.reply, '换好了，第二天只动了一处。');
  assert.deepEqual(result.suggestions, ['把韩文公祠挪到第一天']);
});
