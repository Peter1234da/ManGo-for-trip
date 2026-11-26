import type { MenuItem } from './PopoverMenu';
import type { ChatIntent } from './travel/types';

/** The composer's + menu: ways to start a chat other than typing a place. Each one opens a new conversation that
 *  ManGo leads — finding where to go, or reading a guide the user pastes. Trips and today live elsewhere. */
const COMPOSER_MENU: { label: string; icon: MenuItem['icon']; intent: ChatIntent }[] = [
  { label: '解析攻略', icon: 'external', intent: 'guide' },
];
export function composerMenu(start: (intent: ChatIntent) => void): MenuItem[] {
  return COMPOSER_MENU.map(({ label, icon, intent }) => ({ label, icon, onSelect: () => start(intent) }));
}
export const CHAT_MENU: MenuItem[] = [
  { label: '打开行程画布', icon: 'map', href: '/trip' },
  { label: '分享与协作', icon: 'share', href: '/share' },
];
