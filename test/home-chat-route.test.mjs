import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chatRedirectTarget,
  hasExplicitChatQuery,
  shouldShowHomeWelcome,
  workspaceChatHref,
} from '../components/mango/travel/home-chat-route.ts';

test('chatRedirectTarget maps /chat and /chat?... to / while preserving query and hash', () => {
  assert.equal(chatRedirectTarget(''), '/');
  assert.equal(chatRedirectTarget('?workspace=%3Achat%3Aabc'), '/?workspace=%3Achat%3Aabc');
  assert.equal(chatRedirectTarget('?chat=123'), '/?chat=123');
  assert.equal(chatRedirectTarget('?trip=t1', '#access=tok'), '/?trip=t1#access=tok');
});

test('shouldShowHomeWelcome shows welcome only on clean empty home and never when workspace/chat/trip query is present', () => {
  const empty = {
    editing: false,
    role: 'owner',
    search: '',
    messageCount: 0,
    hasDraft: false,
    hasTrip: false,
  };
  assert.equal(shouldShowHomeWelcome(empty), true);

  // Rule ③: 带 workspace 参数时首页不显示空状态 (even if 0 messages and no trip/draft yet).
  assert.equal(shouldShowHomeWelcome({ ...empty, search: '?workspace=%3Achat%3A1' }), false);
  assert.equal(shouldShowHomeWelcome({ ...empty, search: '?workspace=' }), false);
  assert.equal(shouldShowHomeWelcome({ ...empty, search: '?chat=abc' }), false);
  assert.equal(shouldShowHomeWelcome({ ...empty, search: '?trip=t-1' }), false);

  // Sending the first message or having a draft/trip immediately collapses welcome in place.
  assert.equal(shouldShowHomeWelcome({ ...empty, messageCount: 1 }), false);
  assert.equal(shouldShowHomeWelcome({ ...empty, hasDraft: true }), false);
  assert.equal(shouldShowHomeWelcome({ ...empty, hasTrip: true }), false);

  // /chat/edit and read-only viewer never show welcome.
  assert.equal(shouldShowHomeWelcome({ ...empty, editing: true }), false);
  assert.equal(shouldShowHomeWelcome({ ...empty, role: 'viewer' }), false);

  assert.equal(hasExplicitChatQuery('?utm_source=share'), false);
});

test('workspaceChatHref points Canvas and sub-screens to the new /?trip= or /?chat= or /?workspace= routes', () => {
  const base = 'mango-account-v1:u1:workspace';
  assert.equal(workspaceChatHref({ userId: null, workspaceBase: base, storageKey: '', hasContent: true }), '/');
  assert.equal(workspaceChatHref({ userId: 'u1', workspaceBase: base, storageKey: `${base}:chat:c1`, hasContent: false }), '/');
  assert.equal(workspaceChatHref({ userId: 'u1', workspaceBase: base, storageKey: `${base}:chat:c1`, hasContent: true }), '/?chat=c1');
  assert.equal(workspaceChatHref({ userId: 'u1', workspaceBase: base, storageKey: `${base}:trip:t9`, tripId: 't9', hasContent: false }), '/?trip=t9');
  assert.equal(workspaceChatHref({ userId: 'u1', workspaceBase: base, storageKey: `${base}:imported:old`, hasContent: true }), '/?workspace=%3Aimported%3Aold');
});
