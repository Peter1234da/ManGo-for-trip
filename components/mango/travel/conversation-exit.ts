import type { TravelState } from './types';

type ConversationExitSlice = Pick<TravelState, 'role' | 'messages' | 'draft' | 'composerDraft' | 'composerImages'>;

/**
 * An empty chat (no user messages, no itinerary draft, nothing typed or attached
 * in the composer) needs no record when leaving; read-only shared views are not
 * saved into the viewer's own conversation list either.
 */
export function hasConversationContent(state: ConversationExitSlice): boolean {
  if (state.role === 'viewer') return false;
  return state.messages.some(message => message.role === 'user')
    || Boolean(state.draft)
    || Boolean(state.composerDraft.trim())
    || Boolean(state.composerImages?.length);
}

/**
 * Auto-saves non-empty chats on exit without cancelling any running reply and
 * without turning an itinerary draft into a saved trip. A save failure never
 * blocks leaving: `navigate` always runs.
 */
export function exitConversation(
  state: ConversationExitSlice,
  save: () => boolean,
  navigate: () => void,
): boolean {
  const saved = hasConversationContent(state) ? save() : true;
  navigate();
  return saved;
}

/**
 * Persists the current workspace when switching away (newConversation, loadTrip,
 * openWorkspace). Never blocks leaving; if a non-empty conversation could not be
 * written, surfaces `保存失败` on the destination page instead of dropping silently.
 */
export function persistOnLeave(
  state: ConversationExitSlice,
  persist: () => boolean,
  onFailure: (message: string) => void,
): boolean {
  const saved = persist();
  if (!saved && hasConversationContent(state)) onFailure('保存失败');
  return saved;
}
