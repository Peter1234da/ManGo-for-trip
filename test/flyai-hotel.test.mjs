import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFlyaiHotel, searchFlyaiHotels } from '../lib/mango/flyai.mjs';
import { FLYAI_COMMAND_ARGS, FLYAI_REQUIRED_ARG } from '../lib/mango/flyai-contract.mjs';

const sample = {
  shId: '63328033', name: '昆明官渡万象城希尔顿欢朋酒店', star: '高档型', interestsPoi: '近塘子巷(地铁站)',
  price: '¥439', rate: '4.00', longitude: '102.73508', latitude: '25.031694',
  mainPic: 'https://img.alicdn.com/imgextra/i4/600/O1CN01h3x5s-0-hotel.jpg', detailUrl: 'https://router.feizhu.com/multi/webview?url=x',
};

test('a Fliggy hotel becomes a 发现 place card with a small photo, a starting price and its link', () => {
  const place = normalizeFlyaiHotel(sample, '昆明');
  assert.equal(place.id, 'flyai-63328033');
  assert.equal(place.category, '高档型');
  assert.equal(place.district, '近塘子巷(地铁站)');
  assert.equal(place.rating, 4);
  assert.equal(place.cost, 439);
  assert.equal(place.priceLabel, '¥439起');
  assert.deepEqual(place.photos, ['https://img.alicdn.com/imgextra/i4/600/O1CN01h3x5s-0-hotel.jpg_480x480q75.jpg']);
  assert.equal(place.link, 'https://router.feizhu.com/multi/webview?url=x');
  assert.equal(place.source, 'flyai');
});

test('a zero score means not rated yet, and a missing price shows no price', () => {
  const place = normalizeFlyaiHotel({ ...sample, rate: '0', price: '' }, '昆明');
  assert.equal(place.rating, null);
  assert.equal(place.cost, null);
  assert.equal(place.priceLabel, '');
});

test('the bridge lets search-hotel through only with a destination', () => {
  assert.ok(FLYAI_COMMAND_ARGS['search-hotel'].includes('dest-name'));
  assert.ok(FLYAI_COMMAND_ARGS['search-hotel'].includes('sort'));
  assert.equal(FLYAI_REQUIRED_ARG['search-hotel'], 'dest-name');
  assert.equal(FLYAI_REQUIRED_ARG['search-train'], 'origin');
});

test('without a local bridge the stay list says so instead of calling out', async () => {
  await assert.rejects(searchFlyaiHotels({ city: '昆明' }, { url: 'https://example.com', secret: 'x'.repeat(40) }), error => error.status === 503);
});
