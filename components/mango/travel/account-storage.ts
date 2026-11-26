import { accountKeys, isAccountWorkspace, readStoredWorkspace, readStoredFavorites, readStoredSettings, rememberTripWorkspace } from './recovery';
import { restoreLegacy, supplementLegacyWorkspace } from './legacy';
import { readLegacyPreferences } from './preferences';

type LegacyWorkspace = {key:string;suffix:string;react:boolean};
export type LegacyImportSummary = {workspaces:number;favorites:boolean;settings:boolean};
export type LocalWorkspace = {key:string;label:string;tripId?:string;savedAt?:string};
const oldBase='mango-react-workspace-v1';
function legacyWorkspaces():LegacyWorkspace[]{
 const found=new Map<string,LegacyWorkspace>();
 // Discover only storage keys before consent, never previews of another person's content.
 const keys=Object.keys(localStorage).sort();
 for(const key of keys){
  if(key===oldBase||/^mango-react-workspace-v1:(?:yunnan|chat:.+|trip:.+)$/.test(key))found.set(key.slice(oldBase.length),{key,suffix:key.slice(oldBase.length),react:true});
 }
 for(const prefix of ['mango-','atrip-','yu-'])for(const key of keys){
  if(!key.startsWith(prefix))continue;const rest=key.slice(prefix.length);
  const suffix=rest==='map-preview-v1'?'':rest==='yunnan-workspace-v1'?':yunnan':rest.startsWith('chat-v1:')?`:chat:${rest.slice(8)}`:rest.startsWith('shared-draft-v1:')?`:trip:${rest.slice(16)}`:null;
  if(suffix!==null&&!found.has(suffix))found.set(suffix,{key,suffix,react:false});
 }
 return [...found.values()];
}
export function inspectLegacyImport():LegacyImportSummary{
 return {workspaces:legacyWorkspaces().length,favorites:localStorage.getItem('mango-favorites-v1')!==null,settings:['mango-ui-settings-v1','mango-preferences-v1','atrip-preferences-v1','yu-preferences-v1'].some(key=>localStorage.getItem(key)!==null)};
}
function legacyUrl(suffix:string){
 const url=new URL('https://local.invalid/');
 if(suffix.startsWith(':trip:'))url.searchParams.set('trip',suffix.slice(6));
 else if(suffix.startsWith(':chat:'))url.searchParams.set('chat',suffix.slice(6));
 else if(suffix===':yunnan')url.searchParams.set('plan','yunnan');
 return url;
}
/** Called only after the user expressly claims the unowned old data. Copy, never move. */
export function copyClaimedLegacy(userId:string){
 const keys=accountKeys(userId),mapping=new Map<string,string>(),inferred:Array<[string,string]>=[];let imported=0,skipped=0;const warnings:string[]=[];
 for(const candidate of legacyWorkspaces()){
  const target=`${keys.workspace}:imported:${encodeURIComponent(candidate.suffix||'default')}`;
  mapping.set(candidate.key,target);
  if(localStorage.getItem(target)!==null){const existing=readStoredWorkspace(target).value;if(existing?.trip?.id)inferred.push([existing.trip.id,target]);skipped++;continue;}
  try{
   const restored=candidate.react?readStoredWorkspace(candidate.key):null;
   if(restored?.failed)throw new Error('工作区格式无法读取');
   let saved=restored?.value||null;
   try{const previous=restoreLegacy(legacyUrl(candidate.suffix));if(previous)saved=saved?supplementLegacyWorkspace(saved,previous):previous;}catch(error){if(!saved)throw error;warnings.push('一份更旧的补充记录未能读取，已保留可读取的工作区。');}
   if(!saved){skipped++;continue;}
   localStorage.setItem(target,JSON.stringify({...saved,legacyMigrationVersion:2}));imported++;
   if(saved.trip?.id)inferred.push([saved.trip.id,target]);
  }catch{skipped++;warnings.push('一份旧工作区未能导入，原始数据仍保留。');}
 }
 // Preserve old trip-to-chat associations where the account has none already.
 try{const index=JSON.parse(localStorage.getItem('mango-react-trip-workspaces-v1')||'{}');if(index&&typeof index==='object')for(const [id,source] of Object.entries(index)){const target=typeof source==='string'?mapping.get(source):null;if(target&&localStorage.getItem(target)!==null)rememberTripWorkspace(id,target,userId);}}catch{warnings.push('部分旧行程关联未能读取，各工作区仍可分别打开。');}
 // The explicit old index wins over inferred associations when several chats used one trip.
 for(const [id,target] of inferred)rememberTripWorkspace(id,target,userId);
 if(localStorage.getItem(keys.favorites)===null){const favorites=readStoredFavorites('mango-favorites-v1');if(favorites.value)localStorage.setItem(keys.favorites,JSON.stringify(favorites.value));}
 if(localStorage.getItem(keys.settings)===null){const settings={...readLegacyPreferences().settings,...readStoredSettings('mango-ui-settings-v1').value};if(Object.keys(settings).length)localStorage.setItem(keys.settings,JSON.stringify(settings));}
 return {imported,skipped,warnings};
}
export function listAccountWorkspaces(userId:string):LocalWorkspace[]{
 return Object.keys(localStorage).filter(key=>isAccountWorkspace(key,userId)).flatMap(key=>{
  const {value}=readStoredWorkspace(key);if(!value)return [];
  if(!value.trip&&!value.draft&&!value.messages?.length&&!value.composerDraft)return [];
  return [{key,...(typeof value.conversationSavedAt==='string'?{savedAt:value.conversationSavedAt}:{}),label:(value.draft||value.trip)?.title||value.messages?.find(message=>message.role==='user')?.text.slice(0,40)||'未命名对话',...(value.trip?.id?{tripId:value.trip.id}:{})}];
 });
}
