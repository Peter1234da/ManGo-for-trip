// Type declarations for <mango-bot> (see mango-bot.js).

export type MangoState = 'idle' | 'thinking' | 'happy' | 'surprised' | 'arrived';
export type MangoPaletteName = 'mango' | 'green' | 'red' | 'sky' | 'violet';
export interface MangoPalette { base: string; shade?: string; top?: string; label?: string }

export interface MangoBotElement extends HTMLElement {
  state: MangoState;
  readonly palette: MangoPaletteName | 'custom';
  set(state: MangoState): this;
  setPalette(palette: MangoPaletteName | MangoPalette): this;
  addEventListener(type: 'mango-state', listener: (e: CustomEvent<{ state: MangoState }>) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
}

declare global {
  interface HTMLElementTagNameMap { 'mango-bot': MangoBotElement }
  interface Window {
    MangoBot: {
      new (): MangoBotElement;
      readonly states: { id: MangoState; label: string }[];
      readonly palettes: Record<MangoPaletteName, Required<MangoPalette>>;
    };
  }
  namespace JSX {
    interface IntrinsicElements {
      'mango-bot': {
        ref?: unknown;
        state?: MangoState;
        palette?: MangoPaletteName;
        ground?: boolean | '';
        static?: boolean | '';
        style?: unknown;
        class?: string;
        className?: string;
        id?: string;
      };
    }
  }
}
