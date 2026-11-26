import './preferences.css';
import { storedSettings } from './recovery';
import type { TravelSettings } from './types';

type ReadingSettings = {
  font: 'sans' | 'serif'; textScale: 1 | 1.35 | 2; reduced: boolean;
  transparency: boolean; enterToSend: boolean; replyHaptics: boolean;
};
const DEFAULT_READING_SETTINGS: ReadingSettings = {
  font: 'sans', textScale: 1, reduced: false, transparency: false, enterToSend: true, replyHaptics: true,
};
function normalizeReadingSettings(value: Partial<ReadingSettings> = {}): ReadingSettings {
  return {
    font: value.font === 'serif' ? 'serif' : 'sans',
    textScale: value.textScale === 1.35 || value.textScale === 2 ? value.textScale : 1,
    reduced: value.reduced === true, transparency: value.transparency === true,
    enterToSend: value.enterToSend !== false, replyHaptics: value.replyHaptics !== false,
  };
}
export const LEGACY_DEFAULT_SETTINGS: TravelSettings = {
  ...DEFAULT_READING_SETTINGS, tone:'friendly', replyLength:'balanced', emoji:true, localVoice:true, theme:'light',
};
export function legacySettings(value: Record<string, unknown>, workspace = false): Partial<TravelSettings> {
  const settings=storedSettings({...value,localVoice:value.local});
  if(workspace && value.themeRevision!==1)settings.theme='light';
  if(!workspace && value.fontRevision!==2)settings.font='sans';
  return settings;
}
export function readLegacyPreferences(): {settings:Partial<TravelSettings>;failed:boolean} {
  if(typeof localStorage==='undefined')return {settings:{},failed:false};
  try {
    const raw=['mango-preferences-v1','atrip-preferences-v1','yu-preferences-v1'].map(key=>localStorage.getItem(key)).find(value=>value!==null);
    if(raw===undefined)return {settings:{},failed:false};
    const value:unknown=JSON.parse(raw);
    if(!value||typeof value!=='object'||Array.isArray(value))return {settings:{},failed:true};
    return {settings:legacySettings(value as Record<string,unknown>),failed:false};
  }catch{return {settings:{},failed:true};}
}
/** Apply app preferences and system accessibility choices; returns listener cleanup. */
export function applyReadingPreferences(value: Partial<ReadingSettings>): () => void {
  if (typeof document === 'undefined') return () => {};
  const settings = normalizeReadingSettings(value), root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)'), transparency = matchMedia('(prefers-reduced-transparency: reduce)');
  const apply = () => {
    root.dataset.mgFont = settings.font;
    root.dataset.mgTextScale = String(settings.textScale);
    root.style.setProperty('--mg-text-scale', String(settings.textScale));
    root.dataset.mgReduced = String(settings.reduced || motion.matches);
    // Transparency is no longer a setting of its own: the system's reduce-transparency choice decides.
    root.dataset.mgOpaque = String(transparency.matches);
  };
  apply();
  motion.addEventListener('change', apply); transparency.addEventListener('change', apply);
  return () => {
    motion.removeEventListener('change', apply); transparency.removeEventListener('change', apply);
  };
}
export function canReplyHaptic(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && typeof matchMedia === 'function' && matchMedia('(any-pointer: coarse)').matches;
}
/** A single short pulse after an actual reply; unsupported browsers simply remain quiet. */
export function notifyReplyHaptic(settings: Partial<ReadingSettings>) {
  if (settings.replyHaptics !== false && canReplyHaptic() && document.visibilityState === 'visible') navigator.vibrate(6);
}
