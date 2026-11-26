import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armReplyNotice, deliverReplyNotice, disarmReplyNotice, noticeBody, replyNoticeMode } from '../components/mango/travel/reply-notice.ts';

// D: 「好了叫我」 announces a finished reply only when armed and the page is out of sight.
function fakeDocument(visibilityState) {
  const listeners = new Set();
  return {
    title: 'ManGo!', visibilityState,
    addEventListener: (type, fn) => { if (type === 'visibilitychange') listeners.add(fn); },
    removeEventListener: (type, fn) => listeners.delete(fn),
    show() { this.visibilityState = 'visible'; for (const fn of [...listeners]) fn(); },
    listeners,
  };
}

test('noticeBody keeps the first sentence and trims long ones', () => {
  assert.equal(noticeBody('记得你怕人多，所以都挑傍晚去。第一天先到鼓浪屿。'), '记得你怕人多，所以都挑傍晚去。');
  assert.equal(noticeBody('第一行\n第二行'), '第一行');
  assert.equal(noticeBody('长'.repeat(80)).length, 60);
});

test('falls back to a ✓ tab title when notifications are unavailable, and restores it on return', async () => {
  globalThis.window = { isSecureContext: true };
  globalThis.document = fakeDocument('hidden');
  delete globalThis.Notification;
  assert.equal(await armReplyNotice(), 'title');
  assert.equal(replyNoticeMode(), 'title');
  await deliverReplyNotice('团团排好了', '厦门两日');
  assert.equal(document.title, '✓ 团团排好了');
  assert.equal(replyNoticeMode(), null, 'one notice per press');
  document.show();
  assert.equal(document.title, 'ManGo!');
  assert.equal(document.listeners.size, 0);
});

test('stays quiet when not armed, when disarmed, or when the page is visible', async () => {
  globalThis.window = { isSecureContext: true };
  globalThis.document = fakeDocument('hidden');
  delete globalThis.Notification;
  await deliverReplyNotice('团团排好了', 'x');
  assert.equal(document.title, 'ManGo!');

  await armReplyNotice();
  disarmReplyNotice();
  await deliverReplyNotice('团团排好了', 'x');
  assert.equal(document.title, 'ManGo!');

  document.visibilityState = 'visible';
  await armReplyNotice();
  await deliverReplyNotice('团团排好了', 'x');
  assert.equal(document.title, 'ManGo!');
});

test('uses a system notification once permission is granted', async () => {
  const shown = [];
  globalThis.window = { isSecureContext: true, focus() {} };
  globalThis.document = fakeDocument('hidden');
  globalThis.Notification = class { static permission = 'default'; static requestPermission = async () => 'granted'; constructor(title, options) { shown.push({ title, body: options.body }); } close() {} };
  assert.equal(await armReplyNotice(), 'notification');
  await deliverReplyNotice('团团排好了', '厦门两日轻松游');
  assert.deepEqual(shown, [{ title: '团团排好了', body: '厦门两日轻松游' }]);
  assert.equal(document.title, 'ManGo!');
  delete globalThis.Notification;
});
