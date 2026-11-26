import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exitConversation, hasConversationContent, persistOnLeave } from '../components/mango/travel/conversation-exit.ts';

const baseSlice = {
  role: 'owner',
  messages: [],
  draft: null,
  composerDraft: '',
  composerImages: [],
};

test('empty chat (including an intent opener with no user words) is skipped without saving', () => {
  assert.equal(hasConversationContent(baseSlice), false);
  assert.equal(hasConversationContent({
    ...baseSlice,
    composerDraft: '   ',
    messages: [{ id: 'a1', role: 'agent', text: '还没想好去哪儿？', status: 'sent' }],
  }), false);

  let saveCalls = 0;
  let navigated = false;
  const ok = exitConversation(baseSlice, () => { saveCalls++; return true; }, () => { navigated = true; });
  assert.equal(ok, true);
  assert.equal(saveCalls, 0);
  assert.equal(navigated, true);
});

test('chat with user message, draft, typed text, or attached image auto-saves on exit', () => {
  const sampleTrip = { title: '厦门', city: 'xiamen', cityName: '厦门', dayCount: 2, items: [] };
  assert.equal(hasConversationContent({
    ...baseSlice,
    messages: [{ id: 'u1', role: 'user', text: '周末去厦门', status: 'pending' }],
  }), true);
  assert.equal(hasConversationContent({ ...baseSlice, draft: sampleTrip }), true);
  assert.equal(hasConversationContent({ ...baseSlice, composerDraft: '帮我看看' }), true);
  assert.equal(hasConversationContent({
    ...baseSlice,
    composerImages: [{ id: 'img1', name: 'a.jpg', mediaType: 'image/jpeg', width: 100, height: 100 }],
  }), true);
  assert.equal(hasConversationContent({
    ...baseSlice,
    role: 'viewer',
    messages: [{ id: 'u1', role: 'user', text: '周末去厦门', status: 'sent' }],
  }), false, 'read-only shared view is never saved into viewer history');
});

test('save failure never blocks navigation on exit', () => {
  let saveCalls = 0;
  let navigated = false;
  const ok = exitConversation(
    { ...baseSlice, messages: [{ id: 'u1', role: 'user', text: '去泉州两天', status: 'sent' }] },
    () => { saveCalls++; return false; },
    () => { navigated = true; },
  );
  assert.equal(ok, false);
  assert.equal(saveCalls, 1);
  assert.equal(navigated, true);
});

test('persistOnLeave surfaces 保存失败 when persistWorkspace fails on a non-empty workspace without blocking', () => {
  const notices = [];
  const nonEmpty = { ...baseSlice, messages: [{ id: 'u1', role: 'user', text: '周末去大理', status: 'sent' }] };
  assert.equal(persistOnLeave(nonEmpty, () => false, msg => notices.push(msg)), false);
  assert.deepEqual(notices, ['保存失败']);

  const emptyNotices = [];
  assert.equal(persistOnLeave(baseSlice, () => false, msg => emptyNotices.push(msg)), false);
  assert.deepEqual(emptyNotices, [], 'empty workspace does not trigger a false alarm');

  const okNotices = [];
  assert.equal(persistOnLeave(nonEmpty, () => true, msg => okNotices.push(msg)), true);
  assert.deepEqual(okNotices, []);
});
