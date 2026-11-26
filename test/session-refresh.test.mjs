import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionRefreshState, invalidateSessionRefresh, runSessionRefresh } from '../components/mango/travel/session-refresh.ts';

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function okSession(userId, extra = {}) {
  return new Response(JSON.stringify({ userId, ...extra }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('refreshSession waits for the newer check when focus triggers refreshSession(true) mid-flight', async () => {
  const state = createSessionRefreshState();
  const first = deferred();
  const second = deferred();
  const responses = [first.promise, second.promise];
  let calls = 0;
  const resolved = [];
  let failed = 0;

  const handlers = {
    fetchSession: () => responses[calls++],
    isMounted: () => true,
    onResolved: value => resolved.push(value.userId),
    onFailed: () => { failed++; },
  };

  // 1. send() -> requireAccount() starts a session check.
  const sendCheck = runSessionRefresh(state, false, handlers);
  // 2. Window focus fires refreshSession(true), superseding the first check.
  const focusCheck = runSessionRefresh(state, true, handlers);

  // 3. First fetch finishes first — must NOT throw 账户校验已更新 or commit stale data.
  first.resolve(okSession('user-1'));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(resolved, [], 'superseded check waits for the latest check before committing');

  // 4. Focus fetch finishes — both callers receive the confirmed userId.
  second.resolve(okSession('user-1'));
  assert.equal(await sendCheck, 'user-1');
  assert.equal(await focusCheck, 'user-1');
  assert.deepEqual(resolved, ['user-1']);
  assert.equal(failed, 0);
});

test('refreshSession returns the newer result even when the newer check settles before the superseded check', async () => {
  const state = createSessionRefreshState();
  const slowFirst = deferred();
  const fastSecond = deferred();
  const responses = [slowFirst.promise, fastSecond.promise];
  let calls = 0;
  const resolved = [];

  const handlers = {
    fetchSession: () => responses[calls++],
    isMounted: () => true,
    onResolved: value => resolved.push(value.userId),
    onFailed: () => {},
  };

  const firstCall = runSessionRefresh(state, false, handlers);
  const secondCall = runSessionRefresh(state, true, handlers);

  // Newer check finishes first and clears inFlight.
  fastSecond.resolve(okSession('user-2'));
  assert.equal(await secondCall, 'user-2');
  assert.equal(state.inFlight, null);

  // Slower first check resolves afterwards — still gets 'user-2' without throwing.
  slowFirst.resolve(okSession('stale-user'));
  assert.equal(await firstCall, 'user-2');
  assert.deepEqual(resolved, ['user-2']);
});

test('refreshSession chains across multiple forced rechecks and recovers from a superseded network error', async () => {
  const state = createSessionRefreshState();
  const first = deferred();
  const second = deferred();
  const third = deferred();
  const responses = [first.promise, second.promise, third.promise];
  let calls = 0;
  const resolved = [];
  let failed = 0;

  const handlers = {
    fetchSession: () => responses[calls++],
    isMounted: () => true,
    onResolved: value => resolved.push(value.userId),
    onFailed: () => { failed++; },
  };

  const c1 = runSessionRefresh(state, false, handlers);
  const c2 = runSessionRefresh(state, true, handlers);
  const c3 = runSessionRefresh(state, true, handlers);

  first.reject(new Error('network blip on old socket'));
  second.resolve(okSession('user-3'));
  third.resolve(okSession('user-3'));

  assert.deepEqual(await Promise.all([c1, c2, c3]), ['user-3', 'user-3', 'user-3']);
  assert.deepEqual(resolved, ['user-3']);
  assert.equal(failed, 0);
});

test('invalidateSessionRefresh still aborts checks cancelled by logout or unmount', async () => {
  const state = createSessionRefreshState();
  const pending = deferred();
  const resolved = [];

  const call = runSessionRefresh(state, false, {
    fetchSession: () => pending.promise,
    isMounted: () => true,
    onResolved: value => resolved.push(value.userId),
    onFailed: () => {},
  });

  invalidateSessionRefresh(state);
  pending.resolve(okSession('user-1'));

  await assert.rejects(call, /账户校验已更新/);
  assert.deepEqual(resolved, []);
});
