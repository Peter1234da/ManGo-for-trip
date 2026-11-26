import type { Message, PlaceCard, TravelSettings, TravelState, Trip, TripItem } from './types';

type Stored<T> = { value: T | null; failed: boolean };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const item = (value: unknown): value is TripItem => record(value) && typeof value.id === 'string' && typeof value.name === 'string' && typeof value.day === 'number' && typeof value.period === 'number';
const trip = (value: unknown): value is Trip => record(value) && typeof value.title === 'string' && typeof value.dayCount === 'number' && Array.isArray(value.items) && value.items.every(item) && (value.extras === undefined || (record(value.extras) && (value.extras.stash === undefined || (Array.isArray(value.extras.stash) && value.extras.stash.every(item))) && (value.extras.connections === undefined || Array.isArray(value.extras.connections))));
const images = (value: unknown) => value === undefined || (Array.isArray(value) && value.length <= 3 && value.every(image => record(image) && typeof image.id === 'string' && typeof image.name === 'string' && typeof image.width === 'number' && typeof image.height === 'number'));
const message = (value: unknown): value is Message => record(value) && typeof value.id === 'string' && typeof value.text === 'string' && images(value.images) && (value.role === 'user' || value.role === 'agent' || value.role === 'system');
export const isStoredFavorites = (value: unknown): value is PlaceCard[] => Array.isArray(value) && value.every(card => record(card) && typeof card.id === 'string' && typeof card.title === 'string');

function readStored<T>(key: string, valid: (value: unknown) => value is T): Stored<T> {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return { value: null, failed: false };
    const value: unknown = JSON.parse(raw);
    return valid(value) ? { value, failed: false } : { value: null, failed: true };
  } catch { return { value: null, failed: true }; }
}

// Reject an unreadable workspace before any write can replace its original text.
// Settings and favorites are deliberately read independently from this payload.
export function readStoredWorkspace(key: string): Stored<Partial<TravelState>> {
  return readStored(key, (value): value is Partial<TravelState> => record(value)
    && (value.trip == null || trip(value.trip)) && (value.draft == null || trip(value.draft))
    && (value.messages === undefined || (Array.isArray(value.messages) && value.messages.every(message)))
    && (value.cards === undefined || isStoredFavorites(value.cards))
    && (value.suggestions === undefined || (Array.isArray(value.suggestions) && value.suggestions.every(v => typeof v === 'string')))
    && (value.tripPreferences === undefined || record(value.tripPreferences))
    && (value.tripBrief == null || record(value.tripBrief))
    && (value.tripTagChoices === undefined || record(value.tripTagChoices))
    && (value.tripMode == null || (record(value.tripMode) && ['explore', 'stay'].includes(String(value.tripMode.mode)) && typeof value.tripMode.manual === 'boolean'))
    && images(value.composerImages)
    && (value.composerDraft === undefined || typeof value.composerDraft === 'string')
    && (value.selectedDestination == null || (record(value.selectedDestination) && typeof value.selectedDestination.city === 'string' && typeof value.selectedDestination.cityName === 'string'))
    && (value.events === undefined || (Array.isArray(value.events) && value.events.every(event => typeof event === 'string' || (record(event) && typeof event.text === 'string'))))
    && (value.role === undefined || ['owner', 'editor', 'viewer'].includes(String(value.role))));
}

const choices: { [K in keyof TravelSettings]: readonly TravelSettings[K][] } = {
  tone: ['friendly', 'gentle', 'concise', 'lively'], replyLength: ['brief', 'balanced', 'detailed'],
  emoji: [true, false], localVoice: [true, false], theme: ['system', 'light', 'dark'],
  font: ['sans', 'serif'], textScale: [1, 1.35, 2], reduced: [true, false], transparency: [true, false],
  enterToSend: [true, false], replyHaptics: [true, false],
};
export function storedSettings(value: unknown): Partial<TravelSettings> {
  if (!record(value)) return {};
  const settings: Partial<TravelSettings> = {};
  for (const key of Object.keys(choices) as (keyof TravelSettings)[]) {
    if (choices[key].some(option => option === value[key])) Object.assign(settings, { [key]: value[key] });
  }
  return settings;
}
export function readStoredSettings(key: string): Stored<Partial<TravelSettings>> {
  const result = readStored(key, record);
  return { value: result.value ? storedSettings(result.value) : null, failed: result.failed };
}
export function readStoredFavorites(key: string): Stored<PlaceCard[]> {
  return readStored(key, isStoredFavorites);
}

export function accountKeys(userId:string){
 const prefix=`mango-account-v1:${encodeURIComponent(userId)}`;
 return {workspace:`${prefix}:workspace`,tripIndex:`${prefix}:trip-workspaces`,favorites:`${prefix}:favorites`,settings:`${prefix}:settings`,activeWorkspace:`${prefix}:active-workspace`,activeAccess:`${prefix}:active-access`};
}
export function isAccountWorkspace(key:string,userId:string){const base=accountKeys(userId).workspace;return key===base||key.startsWith(`${base}:`);}
export function resolveTripWorkspace(id:string,userId:string):{key:string;failed:boolean}{
 const {workspace:WORKSPACE,tripIndex:TRIP_WORKSPACES}=accountKeys(userId);
 const workspaceIndex=(value:unknown):value is Record<string,string>=>record(value)&&Object.values(value).every(key=>typeof key==='string'&&isAccountWorkspace(key,userId));
 const direct=`${WORKSPACE}:trip:${id}`;
 try{if(localStorage.getItem(direct)!==null)return {key:direct,failed:false};}catch{return {key:direct,failed:true};}
 const index=readStored(TRIP_WORKSPACES,workspaceIndex);
 return {key:index.value?.[id]||direct,failed:index.failed};
}
export function rememberTripWorkspace(id:string,key:string,userId:string):boolean{
 if(!isAccountWorkspace(key,userId))return false;
 const {tripIndex:TRIP_WORKSPACES}=accountKeys(userId);
 const workspaceIndex=(value:unknown):value is Record<string,string>=>record(value)&&Object.values(value).every(key=>typeof key==='string'&&isAccountWorkspace(key,userId));
 const index=readStored(TRIP_WORKSPACES,workspaceIndex);
 if(index.failed)return false;
 if(index.value&&Object.hasOwn(index.value,id))return index.value[id]===key;
 try{localStorage.setItem(TRIP_WORKSPACES,JSON.stringify({...index.value,[id]:key}));return true;}catch{return false;}
}
