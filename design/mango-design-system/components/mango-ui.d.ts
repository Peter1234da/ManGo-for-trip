// ManGo! UI — types as documentation. Components are plain HTML + the classes in bundle.css;
// bundle.js registers <mango-bot> and exposes window.ManGo for the behaviours.

export type MangoState = 'idle' | 'thinking' | 'happy' | 'surprised' | 'arrived';
export type MangoPaletteName = 'mango' | 'green' | 'red' | 'sky' | 'violet';
export type IconName = 'back' | 'plus' | 'close' | 'more' | 'search' | 'grid' | 'mic' | 'voice' | 'up' | 'clock' | 'chevron' | 'external' | 'profile' | 'share' | 'photo' | 'camera' | 'folder' | 'spark' | 'map' | 'pin' | 'trash';

/** <mango-bot> — the live mascot. Width via CSS; height follows 400:480. */
export interface MangoBotProps {
  /** Current state. One-shot states (happy, surprised, arrived) return to idle by themselves. */
  state?: MangoState;
  /** Skin palette. Product default: mango. */
  palette?: MangoPaletteName;
  /** No pointer tracking, no idle hops — use inside avatars and lists. */
  static?: boolean;
  /** Draw the ground strip. Not used in chat UI. */
  ground?: boolean;
}

/** .mg-avatar — mascot in a fixed square, optional spark badge. */
export interface BotAvatarProps {
  /** CSS --mg-avatar: 72px home card, 64px sheet hero, 36px list, 28px title pill. */
  size?: number;
  /** 'live' = <mango-bot static> inside; 'disc' = .mg-avatar--disc with the cream avatar PNG. */
  kind?: 'live' | 'disc';
  /** .mg-avatar__badge with the spark icon: marks a bot. */
  badge?: boolean;
}

/** .mg-hero — big live mascot + one-line greeting; the whole home screen besides the avatar button and the composer. */
export interface HomeHeroProps {
  /** shown as "〈userName〉，这回想去哪？"; omit for no name */
  userName?: string;
  greeting?: string;
  sub?: string;
}

/** a.mg-trip — square trip card; lives in a .mg-stack on the profile page. */
export interface TripCardProps {
  title: string;
  /** dates · people · budget */
  sub: string;
  status: 'live' | 'planned' | 'done';
  /** e.g. "进行中 · 第 2 天" */
  meta: string;
  stops: { done: boolean }[];
  /** e.g. "下一站 周城 14:00" */
  next?: string;
  href: string;
}

/** .mg-stack of a.mg-trip cards (+ optional .mg-stack__count after it). Swipe the front card to send it to the back. Fires 'mg-change' {index}. */
export interface TripStackProps {
  trips: TripCardProps[];
}

/** .mg-btn — text button: default fill-200 · --primary accent (one per screen) · --soft emphasis */
export interface ButtonProps {
  variant?: 'default' | 'primary' | 'soft';
  children: string;
}

/** .mg-icon-btn — 40px round button. Always pair with aria-label. */
export interface IconButtonProps {
  icon: IconName;
  /** default glass · solid (accent fill, the one primary action) · plain (no fill, inside bars) */
  variant?: 'glass' | 'solid' | 'plain';
  /** .mg-icon-btn--sm: 32px, inside the composer only. */
  small?: boolean;
  'aria-label': string;
}

/** .mg-topbar — back · title pill · actions. */
export interface TopBarProps {
  title: string;
  /** JSON array of PopoverItem on the trailing button's data-mg-menu. */
  menu?: PopoverItem[];
}

/** .mg-chips — horizontally scrolling filter row with a sliding ink. Fires 'mg-change' {value}. */
export interface ChipsProps {
  items: { label: string; value?: string }[];
  selected?: string;
}

/** .mg-bubble / .mg-notice / .mg-timestamp inside .mg-thread. */
export interface MessageBubbleProps {
  role: 'bot' | 'user' | 'notice' | 'time';
  text: string;
  /** add .mg-enter (bubbles) or .mg-enter-fade (notice, time) when the item is new */
  animate?: boolean;
}

/** .mg-composer — one glass bar: + (feature menu) · input · voice/send. Fires 'mg-send' {text}. */
export interface ComposerProps {
  placeholder?: string;
  onSend?: (text: string) => void;
  /** items for the + button's data-mg-menu: the entry to every other feature */
  features?: PopoverItem[];
}

/** .mg-searchbar — grid button + search field; focus folds the grid button and shows close. */
export interface SearchBarProps {
  placeholder?: string;
}

export interface PopoverItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  onSelect?: (item: PopoverItem) => void;
}

/** ManGo.popover(trigger, items, opts) — grows out of the trigger, shrinks back into it. */
export interface PopoverMenuProps {
  items: PopoverItem[];
  /** default: below if the trigger is in the top half, else above */
  placement?: 'top' | 'bottom';
  /** positioned ancestor to render inside (previews, phone frames). Default: document.body, fixed. */
  container?: HTMLElement | null;
  onClose?: () => void;
}

/** ManGo.sheet(content, opts) — bottom sheet with close button, drag to dismiss. */
export interface SheetProps {
  /** distance from the top of the container. Default 48px. */
  top?: number | string;
  label?: string;
  container?: HTMLElement | null;
  onClose?: () => void;
}

/** .mg-group of .mg-cell rows, with .mg-section-label between groups. */
export interface ListGroupProps {
  rows: { title: string; sub?: string; value?: string; trailing?: 'chevron' | 'external' | 'toggle' | 'none'; danger?: boolean }[];
}

/** button.mg-toggle[aria-checked] — fires 'mg-change' {checked}. */
export interface ToggleProps {
  checked?: boolean;
  'aria-label': string;
}

export interface ManGoAPI {
  icon(name: IconName, className?: string): string;
  popover(trigger: HTMLElement, items: PopoverItem[], opts?: Omit<PopoverMenuProps, 'items'>): { el: HTMLElement; close(): void } | null;
  sheet(content: string | Node, opts?: SheetProps): { el: HTMLElement; body: HTMLElement; close(): void };
  chips(root: HTMLElement): { select(value: string): void };
  stack(root: HTMLElement): { next(): void; readonly index: number } | null;
  toggle(button: HTMLElement): void;
  composer(root: HTMLElement, onSend?: (text: string) => void): void;
  searchbar(root: HTMLElement): void;
  say(thread: HTMLElement, role: MessageBubbleProps['role'], text: string, opts?: { scroll?: boolean }): HTMLElement;
  typing(thread: HTMLElement): { el: HTMLElement; resolve(text: string): HTMLElement; remove(): void };
  /** user bubble + surprised → thinking + typing bubble → reply in place + happy/arrived */
  converse(o: { thread: HTMLElement; bot?: HTMLElement & { set(s: MangoState): unknown }; text: string; reply: string | Promise<string> | ((t: string) => string | Promise<string>); arrived?: boolean; wait?: number }): Promise<string | null>;
  /** wire every data-mg-icon, .mg-chips, .mg-stack, .mg-toggle, .mg-composer, .mg-searchbar, [data-mg-menu], [data-mg-sheet] under root. Runs once on load. */
  enhance(root?: ParentNode): ParentNode;
}

declare global { interface Window { ManGo: ManGoAPI } }
