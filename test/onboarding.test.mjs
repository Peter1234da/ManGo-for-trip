import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTravelProfileStore, profilePreferences } from '../lib/mango/travel-profile.mjs';
import { onboardingChanges, needsOnboarding, saveOnboarding, withoutMeta, ONBOARDED_KEY, ONBOARDING_GROUPS, LOYALTY_TIERS } from '../lib/mango/onboarding.mjs';
import { readMemberships, membershipChange } from '../lib/mango/loyalty.mjs';
import { coreInstructions } from '../lib/mango/agent.mjs';

// A: first-run onboarding seeds the profile through the normal store.

/** Just enough of D1 for travel_profiles: one row per user. */
function fakeDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return { bind: (...args) => ({
        async first() { return sql.startsWith('SELECT') ? rows.get(args[0]) || null : null; },
        async run() {
          if (sql.startsWith('INSERT')) {
            const [user, entries, updatedAt] = args;
            if (rows.has(user)) return { meta: { changes: 0 } };
            rows.set(user, { entries, revision: 1, updated_at: updatedAt });
            return { meta: { changes: 1 } };
          }
          const [entries, updatedAt, user, revision] = args, row = rows.get(user);
          if (!row || row.revision !== revision) return { meta: { changes: 0 } };
          rows.set(user, { entries, revision: row.revision + 1, updated_at: updatedAt });
          return { meta: { changes: 1 } };
        },
      }) };
    },
  };
}

test('option ids become fixed Chinese values with a 首次引导 quote, in the existing categories', () => {
  const changes = onboardingChanges({ companions: ['solo', 'friends'], budgetLevel: 'value', accommodation: 'upscale', splurge: [] });
  const byKey = Object.fromEntries(changes.map(change => [change.key, change]));
  assert.deepEqual(byKey['companions.usual'], { action: 'set', key: 'companions.usual', category: 'other', value: '独自、朋友', quote: '首次引导：独自、朋友' });
  assert.equal(byKey['budget.level'].category, 'budget');
  assert.equal(byKey['budget.level'].value, '追求性价比');
  assert.equal(byKey['accommodation.style'].value, '高档型（四星）');
  assert.equal(byKey['accommodation.style'].category, 'accommodation');
  assert.equal(byKey['budget.splurge'], undefined, 'nothing picked, nothing saved');
  assert.equal(byKey[ONBOARDED_KEY].value, '完成');
  assert.equal(onboardingChanges({}, { skipped: true }).at(-1).value, '跳过');
});

test('anything but known option ids is a 400', () => {
  for (const answers of [{ hobbies: ['x'] }, { companions: ['alone'] }, { companions: '独自' }, { budgetLevel: ['value'] }, { accommodation: ['upscale'] }, { foodAvoid: ['no_spicy'] }, ['solo']]) {
    assert.throws(() => onboardingChanges(answers), error => error.status === 400 && error.code === 'INVALID_ONBOARDING', JSON.stringify(answers));
  }
});

test('answers pass the real profile store checks and show up as memories', async () => {
  const db = fakeDb(), store = createTravelProfileStore(db, 'u1');
  const result = await saveOnboarding(store, { companions: ['family'], budgetLevel: 'shoestring', splurge: ['stay', 'food'], accommodation: 'luxury' });
  assert.deepEqual(result.saved, ['companions.usual', 'budget.level', 'budget.splurge', 'accommodation.style', ONBOARDED_KEY]);
  const profile = await store.get();
  assert.equal(profile.entries.find(entry => entry.key === 'budget.splurge').value, '住、吃');
  assert.ok(profile.entries.every(entry => entry.quote.startsWith('首次引导：')));
  assert.equal(profilePreferences(profile).lowBudget, true, '精打细算 counts as budget.low');
});

test('what the user said in chat is never overwritten', async () => {
  const db = fakeDb(), store = createTravelProfileStore(db, 'u2');
  await store.update({ expectedRevision: 0, changes: [{ action: 'set', key: 'budget.level', category: 'budget', value: '舒适', quote: '我出门一般住舒服点' }] }, '我出门一般住舒服点');
  const result = await saveOnboarding(store, { budgetLevel: 'shoestring', companions: ['solo'] });
  assert.deepEqual(result.kept, ['budget.level']);
  const level = (await store.get()).entries.find(entry => entry.key === 'budget.level');
  assert.equal(level.value, '舒适');
  assert.equal(level.quote, '我出门一般住舒服点');
});

test('budget.level maps to budget.low, but an explicit budget.low wins', () => {
  assert.equal(profilePreferences({ entries: [{ key: 'budget.level', value: '性价比' }] }).lowBudget, true);
  assert.equal(profilePreferences({ entries: [{ key: 'budget.level', value: '追求性价比' }] }).lowBudget, true);
  assert.equal(profilePreferences({ entries: [{ key: 'budget.level', value: '舒适一点' }] }).lowBudget, false);
  assert.equal(profilePreferences({ entries: [{ key: 'budget.level', value: '舒适' }] }).lowBudget, false);
  assert.equal(profilePreferences({ entries: [{ key: 'budget.level', value: '穷游' }, { key: 'budget.low', value: 'false' }] }).lowBudget, false);
});

test('who sees onboarding, and meta entries stay out of sight', () => {
  assert.equal(needsOnboarding({ entries: [] }, 0, 'member'), true);
  assert.equal(needsOnboarding({ entries: [{ key: 'crowd.avoid' }] }, 0, 'member'), false, 'has memories');
  assert.equal(needsOnboarding({ entries: [] }, 2, 'member'), false, 'has saved trips');
  assert.equal(needsOnboarding({ entries: [{ key: ONBOARDED_KEY }] }, 0, 'member'), false, 'already onboarded, even if skipped');
  assert.equal(needsOnboarding({ entries: [] }, 0, 'guest'), false);
  const hidden = withoutMeta({ revision: 3, entries: [{ key: ONBOARDED_KEY }, { key: 'food.avoid' }] });
  assert.deepEqual(hidden, { revision: 3, entries: [{ key: 'food.avoid' }] });
});

test('团团 is told how to read the onboarding keys and to avoid food.avoid', () => {
  for (const key of ['companions.usual', 'budget.level', 'budget.splurge', 'accommodation.style', 'food.likes', 'food.avoid', 'interests.weekend']) assert.ok(coreInstructions.includes(key), key);
  assert.match(coreInstructions, /food\.avoid 里的忌口在挑餐厅和小吃时必须避开/);
});

test('问卷里的酒店会员：一个品牌一条，记高的那档；每个品牌每档的叫法都和权益表一致', () => {
  const changes = onboardingChanges({ loyalty: ['marriott_1', 'marriott_2', 'hilton_2', 'fliggy_3'] }).filter(change => change.category === 'loyalty');
  assert.deepEqual(changes, [
    { action: 'set', key: 'loyalty.marriott', category: 'loyalty', value: '尊贵白金卡会员', quote: '首次引导：万豪白金' },
    { action: 'set', key: 'loyalty.hilton', category: 'loyalty', value: '钻石会籍', quote: '首次引导：希尔顿钻石' },
    { action: 'set', key: 'loyalty.fliggy', category: 'loyalty', value: 'F4', quote: '首次引导：飞猪F4' },
  ].sort((a, b) => changes.findIndex(c => c.key === a.key) - changes.findIndex(c => c.key === b.key)));
  for (const [id, label] of Object.entries(ONBOARDING_GROUPS.loyalty.options)) {
    const [member] = readMemberships(label);
    assert.ok(member, `${label} 认不出`);
    const change = membershipChange(member);
    assert.deepEqual([change.key, change.value], LOYALTY_TIERS[id], `${label} 的编号或等级名和权益表对不上`);
  }
});
