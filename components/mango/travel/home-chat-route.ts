/**
 * Routing and welcome-state rules for the unified Home + Chat screen on `/`.
 */

const HOME_CONVERSATION_PARAMS = ['workspace', 'chat', 'trip', 'plan'] as const;

/** Target URL when redirecting legacy `/chat` links to `/` while keeping query & hash intact. */
export function chatRedirectTarget(search = '', hash = ''): string {
  const cleanSearch = search ? (search.startsWith('?') ? search : `?${search}`) : '';
  const cleanHash = hash ? (hash.startsWith('#') ? hash : `#${hash}`) : '';
  return `/${cleanSearch}${cleanHash}`;
}

/** True when the URL explicitly points at an existing workspace, chat, or trip (e.g. `/?workspace=...`). */
export function hasExplicitChatQuery(search = ''): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return HOME_CONVERSATION_PARAMS.some(key => params.has(key));
}

/**
 * Whether `/` should show the welcome view (greeting, 接着上次, 先逛逛) instead of
 * the conversation thread. Any explicit `?workspace=` / `?chat=` / `?trip=` query,
 * any message, or any loaded draft/trip switches immediately to the conversation view.
 */
export function shouldShowHomeWelcome(input: {
  editing?: boolean;
  role: 'owner' | 'editor' | 'viewer';
  search: string;
  messageCount: number;
  hasDraft: boolean;
  hasTrip: boolean;
}): boolean {
  if (input.editing || input.role === 'viewer') return false;
  if (hasExplicitChatQuery(input.search)) return false;
  if (input.messageCount > 0 || input.hasDraft || input.hasTrip) return false;
  return true;
}

/** Canonical home/chat URL for the currently active workspace in TravelProvider. */
export function workspaceChatHref(input: {
  userId: string | null | undefined;
  workspaceBase: string;
  storageKey: string;
  tripId?: string | null;
  hasContent?: boolean;
}): string {
  if (!input.userId) return '/';
  if (input.tripId) return `/?trip=${encodeURIComponent(input.tripId)}`;
  if (!input.hasContent) return '/';
  const chatPrefix = `${input.workspaceBase}:chat:`;
  if (input.storageKey.startsWith(chatPrefix)) {
    const chatId = input.storageKey.slice(chatPrefix.length);
    return chatId ? `/?chat=${encodeURIComponent(chatId)}` : '/';
  }
  if (input.storageKey === input.workspaceBase || input.storageKey.startsWith(`${input.workspaceBase}:`)) {
    return `/?workspace=${encodeURIComponent(input.storageKey.slice(input.workspaceBase.length))}`;
  }
  return '/';
}
