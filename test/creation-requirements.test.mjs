import test from 'node:test';
import assert from 'node:assert/strict';
import { creationRequirements } from '../lib/mango/itinerary-creation.mjs';

test('a whole sentence is never taken as a city', () => {
  assert.deepEqual(creationRequirements('从广州出发去泉州玩两天，12月5号到6号，两个人').cityDays, []);
  assert.deepEqual(creationRequirements('我想轻松地玩两天').cityDays, []);
});

test('a split across cities pins days to the named cities', () => {
  const req = creationRequirements('先在厦门玩两天，然后去泉州待一天');
  assert.deepEqual(req.cityDays, [{ city: '厦门', days: 2 }, { city: '泉州', days: 1 }]);
  assert.equal(req.dayCount, 3);
});
