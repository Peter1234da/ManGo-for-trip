// 「好了叫我」: once armed during a long turn, the finished reply is announced while
// the page is in the background — a system notification when allowed, otherwise
// a ✓ in the tab title that is put back as soon as the user returns.
type ReplyNoticeMode = 'notification' | 'title';

let armed: ReplyNoticeMode | null = null;
let restoreTitle: (() => void) | null = null;

export function replyNoticeMode(): ReplyNoticeMode | null { return armed; }

/** Call from the button's click so the permission prompt counts as a user gesture. */
export async function armReplyNotice(): Promise<ReplyNoticeMode> {
  let mode: ReplyNoticeMode = 'title';
  if (typeof Notification !== 'undefined' && window.isSecureContext) {
    try {
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permission === 'granted') mode = 'notification';
    } catch { /* Old or locked-down browsers fall back to the tab title. */ }
  }
  armed = mode;
  return mode;
}

export function disarmReplyNotice() { armed = null; }

function markTitle(text: string) {
  restoreTitle?.();
  const original = document.title;
  document.title = text;
  const back = () => { if (document.visibilityState !== 'visible') return; document.title = original; done(); };
  const done = () => { document.removeEventListener('visibilitychange', back); restoreTitle = null; };
  restoreTitle = () => { document.title = original; done(); };
  document.addEventListener('visibilitychange', back);
}

async function showNotification(title: string, body: string): Promise<boolean> {
  try {
    const notice = new Notification(title, { body, icon: '/mango-app-icon.png', tag: 'mango-reply' });
    notice.onclick = () => { window.focus(); notice.close(); };
    return true;
  } catch {
    // Android Chrome only allows notifications through the service worker.
    try {
      const registration = await navigator.serviceWorker?.getRegistration('/');
      if (!registration) return false;
      await registration.showNotification(title, { body, icon: '/mango-app-icon.png', tag: 'mango-reply' });
      return true;
    } catch { return false; }
  }
}

/** The turn ended. Nothing happens unless 「好了叫我」 was pressed and the page is out of sight. */
export async function deliverReplyNotice(title: string, body: string) {
  const mode = armed;
  armed = null;
  if (!mode || typeof document === 'undefined' || document.visibilityState === 'visible') return;
  if (mode === 'notification' && await showNotification(title, body)) return;
  markTitle(`✓ ${title}`);
}

/** First sentence of a reply, short enough for a notification body. */
export function noticeBody(reply: string): string {
  const first = reply.trim().split(/(?<=[。！？!?])|\n/u)[0]?.trim() || '';
  return first.length > 60 ? first.slice(0, 59) + '…' : first;
}
