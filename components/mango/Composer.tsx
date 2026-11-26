"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Icon } from './Icon';
import { composerMenu } from './menus';
import type { MenuItem } from './PopoverMenu';
import { useTravel } from './travel/TravelProvider';
import './travel/preferences.css';
import type { ChatIntent, ChatImage } from './travel/types';
import { ChatImages } from './ChatImages';
import { IMAGE_ONLY_PROMPT } from '@/lib/mango/chat-images.mjs';
import { ComposerPet } from './ComposerPet';
import type { MangoGear } from './MangoBot';
import { viewTransitions } from './motion';
import { useVoiceInput } from './useVoiceInput';

type ComposerProps = {
  /** Left empty by default: the bar speaks for itself. */
  placeholder?: string; disabled?: boolean;
  onSend?: (text: string, images: ChatImage[]) => void | boolean;
  onNewConversation?: (intent: ChatIntent) => void;
  value?: string; onValueChange?: (value: string) => void; menu?: MenuItem[];
  /** 团团 sits on the bar as a little pet and follows the reply (the chat screen). */
  pet?: boolean;
  /** The pet's outfit on the home page: backpack and suitcase, or towel and a hot cup. */
  petGear?: MangoGear;
  /** Places picked elsewhere (发现) that ride along with the next message; each can be taken off with ×. */
  chips?: ComposerChip[]; onRemoveChip?: (id: string) => void;
};
export type ComposerChip = { id: string; label: string; photo?: string };

/** Claude's pill composer, with multiline input and the user's Enter preference. Focused (or holding a draft) it
 *  opens into a writing card: the text gets the full width on top, + and send settle into a row beneath. The
 *  change morphs with a view transition, so the bar visibly grows into the card instead of jumping. */
export function Composer({ placeholder, onSend, onNewConversation, value, onValueChange, menu, disabled = false, pet = false, petGear, chips = [], onRemoveChip }: ComposerProps) {
  const travel = useTravel(), router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false), panelId = useId();
  const [preparing, setPreparing] = useState(false), [imageError, setImageError] = useState('');
  const picker = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null), stack = useRef<HTMLDivElement>(null);
  const blurTimer = useRef<number | undefined>(undefined);
  const plus = useRef<HTMLButtonElement>(null), bar = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), composing = useRef(false);
  const text = value ?? travel.state.composerDraft ?? '', images = travel.state.composerImages || [], ready = text.trim().length > 0 || images.length > 0 || chips.length > 0;
  const settings = travel.state.settings;
  const [cardOpen, setCardOpen] = useState(() => text.length > 0);
  const inputDisabled = disabled || preparing || !travel.state.ready || travel.state.loadingTrip === true;
  const stopping = travel.state.busy && !ready;
  const enterToSend = settings.enterToSend !== false;
  const change = (next: string) => { if (value === undefined) travel.setComposerDraft(next); onValueChange?.(next); };
  const fire = () => {
    const trimmed = text.trim() || (images.length ? IMAGE_ONLY_PROMPT : '');
    if ((!trimmed && !chips.length) || inputDisabled || !onSend) return;
    if (onSend(trimmed, images) === false) return;
    setImageError('');
    change('');
    if (document.activeElement !== field.current) morph(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && enterToSend && !e.nativeEvent.isComposing && !composing.current && e.keyCode !== 229) {
      e.preventDefault(); fire();
    }
  };
  useLayoutEffect(() => {
    const input = field.current;
    if (!input) return;
    const fit = () => {
      input.style.height = 'auto';
      const lineHeight = parseFloat(getComputedStyle(input).lineHeight) || 22;
      input.style.height = `${Math.min(lineHeight * 5, Math.max(lineHeight, input.scrollHeight))}px`;
    };
    fit();
    let width = input.clientWidth;
    let resizeFrame = 0;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth !== width) {
        width = input.clientWidth;
        // Resize after this observer delivery so fitting the same textarea
        // does not enqueue another size change inside the current delivery.
        cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(fit);
      }
    });
    observer.observe(input);
    return () => { observer.disconnect(); cancelAnimationFrame(resizeFrame); };
  }, [text, settings.textScale, settings.font]);
  // Morph between bar and card. Only the composer and its parts are named during the change, so page pushes
  // keep animating the page as a whole.
  const morph = (next: boolean) => {
    if (next === cardOpen) return;
    const root = document.documentElement;
    const reduce = settings.reduced || matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !viewTransitions() || root.dataset.mgNav !== undefined) { setCardOpen(next); return; }
    root.dataset.mgMorph = '';
    const transition = document.startViewTransition(() => flushSync(() => setCardOpen(next)));
    transition.ready.catch(() => {});
    transition.finished.catch(() => {}).finally(() => { delete root.dataset.mgMorph; });
  };
  // 说完的话接在已经写的字后面，打开输入卡片让人看一眼再发。
  const voice = useVoiceInput(spoken => { change(text.trim() ? `${text.replace(/\s+$/, '')}${spoken}` : spoken); morph(true); field.current?.focus(); });
  const listening = voice.state === 'recording', transcribing = voice.state === 'transcribing';
  useEffect(() => () => window.clearTimeout(blurTimer.current), []);
  // Leaving the field folds the card a beat later, so a tap on + lands before the buttons move; a draft keeps it open.
  // Typing and the panel take turns, as in WeChat: the keyboard coming up folds the panel away.
  const onFocus = () => { window.clearTimeout(blurTimer.current); setMenuOpen(false); morph(true); };
  const onBlur = () => { blurTimer.current = window.setTimeout(() => { if (!field.current?.value) morph(false); }, 160); };
  // Sending keeps the keyboard up for the next message.
  const keepFocus = (e: PointerEvent) => { if (document.activeElement === field.current) e.preventDefault(); };
  const addImages = async (files: File[]) => {
    if (inputDisabled || preparing || !files.length) return;
    setPreparing(true); setImageError('');
    try { await travel.addComposerImages(files); }
    catch (error) { setImageError((error as Error).message); }
    finally { setPreparing(false); }
  };
  const items: MenuItem[] = [
    { label: '相册', icon: 'photo', immediate: true, onSelect: () => picker.current?.click() },
    { label: '拍照', icon: 'camera', immediate: true, onSelect: () => camera.current?.click() },
    ...(menu ?? composerMenu(intent => {
      if (onNewConversation) { onNewConversation(intent); return; }
      const href = travel.newConversation(intent);
      if (href) { change(''); router.push(href); }
    })),
    { label: '逛逛发现', icon: 'map', href: '/discover' },
  ];
  const openPanel = (next: boolean) => {
    // Opening hides the keyboard so the panel takes its place instead of stacking on top of it.
    if (next) field.current?.blur();
    setMenuOpen(next);
  };
  const choose = (item: MenuItem) => {
    // A file picker must open inside the tap itself, before anything re-renders.
    if (item.immediate) { item.onSelect?.(); setMenuOpen(false); return; }
    setMenuOpen(false);
    if (item.href) router.push(item.href); else item.onSelect?.();
  };
  // A tap anywhere outside the composer and its panel puts the panel away.
  useEffect(() => {
    if (!menuOpen) return;
    const away = (event: globalThis.PointerEvent) => { if (!stack.current?.contains(event.target as Node)) setMenuOpen(false); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); };
  }, [menuOpen]);
  const attached = images.length > 0 || chips.length > 0 || preparing || !!imageError || !!voice.error;
  const composer = (
    <div ref={bar} data-mg-composer="" className={`mg-composer mg-composer--multiline${ready ? ' is-ready' : ''}${travel.state.busy && !travel.state.replyReveal ? ' is-loading' : ''}${cardOpen || attached ? ' is-open' : ''}${attached ? ' has-images' : ''}`}>
      <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden aria-label="选择图片" onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; void addImages(files); }} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="拍照" onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; void addImages(files); }} />
      {attached && <div className="mg-composer__attachments">
        {!!chips.length && <div className="mg-composer__chips">{chips.map(chip => <span key={chip.id} className="mg-composer-chip">
          {chip.photo ? <img src={chip.photo} alt="" draggable={false} referrerPolicy="no-referrer" /> : <Icon name="pin" size={14} />}
          <b className="mg-ellipsis">{chip.label}</b>
          {onRemoveChip && <button type="button" className="mg-press" aria-label={`去掉${chip.label}`} onClick={() => onRemoveChip(chip.id)}><Icon name="close" size={12} /></button>}
        </span>)}</div>}
        {!!images.length && <ChatImages images={images} onRemove={travel.removeComposerImage} />}
        {preparing && <span role="status">正在准备图片…</span>}
        {imageError && <span role="alert">{imageError}</span>}
        {voice.error && <span role="alert">{voice.error}</span>}
      </div>}
      <button ref={plus} type="button" className={`mg-icon-btn mg-icon-btn--plain mg-icon-btn--sm mg-press mg-composer__plus${menuOpen ? ' is-on' : ''}`} aria-label="更多功能" aria-expanded={menuOpen} aria-controls={panelId} disabled={inputDisabled} onClick={() => openPanel(!menuOpen)}><Icon name="plus" /></button>
      <textarea ref={field} className="mg-composer__input" rows={1} placeholder={listening ? '正在听，说完再点一下话筒' : transcribing ? '正在转成文字…' : placeholder || (images.length ? '想了解图片里的哪个地方？' : undefined)} aria-label="消息" disabled={inputDisabled} value={text} onFocus={onFocus} onBlur={onBlur} onChange={e => change(e.target.value)} onKeyDown={onKeyDown} onPaste={event => { const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/')); if (files.length) { event.preventDefault(); void addImages(files); } }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      {voice.supported && <button type="button" className={`mg-icon-btn mg-icon-btn--plain mg-icon-btn--sm mg-press mg-composer__mic${listening ? ' is-recording' : ''}`} aria-label={listening ? '说完了' : '语音输入'} aria-pressed={listening} aria-busy={transcribing} title={listening ? '说完了' : '语音输入'} disabled={inputDisabled || transcribing} onPointerDown={keepFocus} onClick={voice.toggle}>{listening ? <span className="mg-composer__mic-stop" aria-hidden="true" /> : <Icon name="mic" />}</button>}
      <button type="button" className="mg-icon-btn mg-icon-btn--solid mg-send mg-press" disabled={stopping ? false : inputDisabled || !ready || !onSend} aria-label={stopping ? '停止回复' : '发送'} title={stopping ? '停止回复' : '发送'} onPointerDown={keepFocus} onClick={stopping ? travel.cancel : fire}>{stopping ? <span className="mg-send__stop" aria-hidden="true" /> : <Icon name="up" strokeWidth={2} />}</button>
    </div>
  );
  // The function panel opens under the bar, the way WeChat's + panel replaces the keyboard.
  const panel = <div id={panelId} className={`mg-composer-panel${menuOpen ? ' is-open' : ''}`} role="group" aria-label="更多功能" aria-hidden={!menuOpen} inert={!menuOpen}>
    <div className="mg-composer-panel__clip"><div className="mg-composer-panel__grid">
      {items.map(item => <button key={item.label} type="button" className="mg-composer-panel__item mg-press" onClick={() => choose(item)}>
        <span className="mg-composer-panel__icon">{item.icon && <Icon name={item.icon} size={26} />}</span>{item.label}
      </button>)}
    </div></div>
  </div>;
  return <div ref={stack} className="mg-composer-stack">{pet ? <div className="mg-composer-dock"><ComposerPet bar={bar} gear={petGear} />{composer}</div> : composer}{panel}</div>;
}
