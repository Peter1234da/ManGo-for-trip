import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTravelProfileStore } from '../lib/mango/travel-profile.mjs';

function fakeDb() {
  const rows = new Map();
  return {
    prepare(sql) {
      return { bind: (...args) => ({
        async first() { return sql.startsWith('SELECT') ? rows.get(args[0]) || null : null; },
        async run() {
          if (sql.startsWith('INSERT')) { const [user, entries, updatedAt] = args; rows.set(user, { entries, revision: 1, updated_at: updatedAt }); return { meta: { changes: 1 } }; }
          const [entries, updatedAt, user, revision] = args, row = rows.get(user);
          if (!row || row.revision !== revision) return { meta: { changes: 0 } };
          rows.set(user, { entries, revision: row.revision + 1, updated_at: updatedAt }); return { meta: { changes: 1 } };
        },
      }) };
    },
  };
}
const said = '12月5号出发，广州飞过去，我自己去，想打卡雪山';
const change = quote => ({ action: 'set', key: 'trip.origin', category: 'transport', value: '广州', quote });

test('a quote that differs only in punctuation or spacing still counts as the user\'s words', async () => {
  const store = createTravelProfileStore(fakeDb(), 'u1');
  const profile = await store.update({ expectedRevision: 0, changes: [change('12月5号出发, 广州飞过去')] }, said);
  assert.equal(profile.entries.find(entry => entry.key === 'trip.origin').value, '广州');
});

test('a quote with different words is still rejected', async () => {
  const store = createTravelProfileStore(fakeDb(), 'u2');
  await assert.rejects(store.update({ expectedRevision: 0, changes: [change('12月5日从广州出发')] }, said), error => error.code === 'INVALID_PROFILE_QUOTE');
  await assert.rejects(store.update({ expectedRevision: 0, changes: [change('，，')] }, said), error => error.code === 'INVALID_PROFILE_QUOTE');
});
