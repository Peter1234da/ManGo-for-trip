"use client";
import { receiveAgentJob } from './agent-transport';
import { verifyDraft } from './verify';
import { readJson } from './read-json';
import { Fragment, createContext, useContext, useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode, type Context as ReactContext } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { reconcileProposal } from './proposal';
import { createTripEditor, type TripDocument, type TripItem as EditorItem, type Connection, type TripEditor, type EditorContent, type EditorSnapshot } from './CanvasKit';
import { mergeTripChanges, type MergeChoice } from './merge';
import { applyReadingPreferences, notifyReplyHaptic } from './preferences';
import { deliverReplyNotice, disarmReplyNotice, noticeBody } from './reply-notice';
import { inspectLegacyImport, copyClaimedLegacy, listAccountWorkspaces, type LegacyImportSummary, type LocalWorkspace } from './account-storage';
import { isStoredFavorites, readStoredFavorites, readStoredSettings, readStoredWorkspace, storedSettings, resolveTripWorkspace, rememberTripWorkspace, accountKeys, isAccountWorkspace } from './recovery';
import type { ActivityStep, ChatIntent, Trip, TripItem, TravelState, Message, ChatImage, PlaceCard, TravelSettings, TripMode, StayPick } from './types';
import { publishIdentity, type AccountSession, type AccountProfile, type AvatarInput } from './identity';
import { createSessionRefreshState, invalidateSessionRefresh, runSessionRefresh } from './session-refresh';
import { hasConversationContent, persistOnLeave } from './conversation-exit';
import { hasExplicitChatQuery, workspaceChatHref } from './home-chat-route';
import { MangoBot } from '../MangoBot';
import {SplashScreen} from "@/components/mango/screens/SplashScreen";
import { prepareChatImage, imageRequest } from './chat-images';
import { CHAT_IMAGE_LIMITS } from '@/lib/mango/chat-images.mjs';
/** Where login leads once it is done: the page that sent the user here, when that is a page of ours, else home. */
export function loginReturnPath(){
 const target=typeof location==='undefined'?null:new URLSearchParams(location.search).get('return_to');
 if(!target||!/^\/(?![/\\])/.test(target)||/[\\\r\n]/.test(target))return '/';
 const parsed=new URL(target,location.origin);return parsed.pathname==='/login'||parsed.pathname.startsWith('/api/')?'/':parsed.pathname+parsed.search;
}
const ACCOUNT_SIGNAL='mango-account-change-v1';
/** A shared link opened while signed out, kept until login finishes so its access token is not lost. */
const PENDING_SHARE_KEY='mango-pending-share-v1';
// How ManGo opens a chat started in a mode, before the user has said anything.
const INTENT_OPENERS:Record<ChatIntent,string>={
 guide:'把攻略贴过来吧，文字或链接都行。我帮你理出去哪些地方、怎么排，哪些信息要再核实，再按它排一份能改的行程。',
};
// Only unfinished messages need their edit base to resume or retry after a reload.
function restoreMessage(message:Message):Message{
 if(message.status==='pending'&&!message.jobKey)return {...message,status:'cancelled'};
 if(message.status==='sent'&&message.jobBaseSignature)return {...message,jobBaseSignature:undefined};
 return message;
}
const initial: TravelState = { conversationSavedAt:null,editorHistory:null,composerDraft:'',composerImages:[],selectedDestination:null,events:[],syncError:'',syncing:false,ready:false,trip:null,draft:null,role:'owner',messages:[],cards:[],favorites:[],suggestions:[],tripPreferences:{},settings:{tone:'friendly',replyLength:'balanced',emoji:true,localVoice:false,theme:'system',font:'sans',textScale:1,reduced:false,transparency:false,enterToSend:true,replyHaptics:true},busy:false,saving:false,stage:'',error:'',conflict:null,offline:false };
export class ApiError extends Error { constructor(message:string, public status:number, public body:Record<string,unknown>){super(message);} }
type ApiOptions = Omit<RequestInit,'body'> & {body?: unknown};
type TravelContext = {
 activitySignalAt:number;
 session:AccountSession; account:AccountProfile|null; updateAvatar:(input:AvatarInput)=>Promise<void>; guest:boolean; enterAsGuest:()=>Promise<void>; leaveGuest:()=>void; refreshSession:()=>Promise<string|null>; signIn:()=>Promise<boolean>; signOut:()=>Promise<void>; deleteAccount:()=>Promise<void>; inspectLegacyImport:()=>LegacyImportSummary; importLegacy:(confirmed:boolean)=>Promise<{imported:number;skipped:number;warnings:string[]}>; listWorkspaces:()=>LocalWorkspace[]; openWorkspace:(key:string)=>Promise<string>; saveConversation:(options?:{notifyOnFailure?:boolean})=>boolean;
 state:TravelState; editor:TripEditor|null; undoDraft:()=>void; redoDraft:()=>void; setComposerDraft:(value:string)=>void; setTripMode:(mode:TripMode)=>void; chooseStayHotel:(hotel:StayPick,text:string)=>Promise<string>; setTripTagChoice:(key:'companions'|'budget',value:string)=>void; addComposerImages:(files:File[])=>Promise<void>; removeComposerImage:(id:string)=>void; retrySync:()=>Promise<void>; request:<T>(path:string,options?:ApiOptions)=>Promise<T>;
 send:(text:string,images?:ChatImage[])=>Promise<string>; cancel:()=>void; retry:(id:string)=>Promise<string>;
 setDraft:(trip:Trip)=>void; discardDraft:()=>void; saveDraft:()=>Promise<void>;
 loadTrip:(id:string)=>Promise<void>; loadYunnan:()=>Promise<void>; newConversation:(intent?:ChatIntent)=>string|null; chatHref:()=>string;
 toggleFavorite:(card:PlaceCard)=>void; updateSettings:(patch:Partial<TravelSettings>)=>void;
 resolveConflict:(choice:MergeChoice)=>void; acceptRemote:()=>void; clearError:()=>void;
};
// Keep only the context identity across Vite hot replacement. User data stays
// in each Provider's React state, never in this module registry.
const contextKey=Symbol.for('mango.travel.context.v1');
const contextRegistry=globalThis as typeof globalThis & {[contextKey]?:ReactContext<TravelContext|null>};
const Context=contextRegistry[contextKey]??(contextRegistry[contextKey]=createContext<TravelContext|null>(null));
export function useTravel(){const value=useContext(Context);if(!value)throw new Error('TravelProvider missing');return value;}
export function TravelProvider({children}:{children:ReactNode}){
 const [activitySignalAt,setActivitySignalAt]=useState(0);
 const [exitNotice,setExitNotice]=useState('');
 useEffect(()=>{if(!exitNotice)return;const timer=window.setTimeout(()=>setExitNotice(''),4000);return()=>window.clearTimeout(timer);},[exitNotice]);
 const [state,setState]=useState(initial), current=useRef(state), abort=useRef<AbortController|null>(null), sequence=useRef(0), saving=useRef(false),storageFailed=useRef(false),storageKey=useRef(''),access=useRef<{id:string;token:string}|null>(null);
 const pathname=usePathname(),router=useRouter(),leftOnPurpose=useRef(false);
 const [account,setAccountState]=useState<AccountProfile|null>(null),accountRef=useRef<AccountProfile|null>(null);
 const guest=account?.kind==='guest';
 function setAccount(value:AccountProfile|null){accountRef.current=value;setAccountState(value);}
 const [session,setSessionState]=useState<AccountSession>({status:'checking',userId:null}),identity=useRef<string|null|undefined>(undefined),identityVersion=useRef(0),sessionRefresh=useRef(createSessionRefreshState()),mounted=useRef(false),accountChannel=useRef<BroadcastChannel|null>(null);
 const workspace=useRef(0),loadSequence=useRef(0),saveSequence=useRef(0),loadAbort=useRef<AbortController|null>(null),blockedStorage=useRef(new Set<string>()),syncSequence=useRef(0),syncAbort=useRef<AbortController|null>(null);
 const editorRef=useRef<TripEditor|null>(null),editorUnsubscribe=useRef<(()=>void)|null>(null),silentEditor=useRef(false);
 const verifying=useRef<AbortController|null>(null);
 const conflictReview=useRef<{trip:Trip;draft:Trip;conflict:Trip}|null>(null);
 function setSession(next:AccountSession){publishIdentity(next);setSessionState(next);}
 const sameWorkspace=(generation:number,key:string)=>workspace.current===generation&&storageKey.current===key;
 function invalidateWorkspace(){
  conflictReview.current=null;lastWrite.current=null;
  editorUnsubscribe.current?.();editorUnsubscribe.current=null;editorRef.current=null;
  workspace.current++;loadSequence.current++;saveSequence.current++;sequence.current++;syncSequence.current++;
  loadAbort.current?.abort();loadAbort.current=null;syncAbort.current?.abort();syncAbort.current=null;abort.current?.abort();abort.current=null;saving.current=false;
 }
 function rememberWorkspace(){const user=identity.current;if(!user)return;const keys=accountKeys(user);try{sessionStorage.setItem(keys.activeWorkspace,storageKey.current);sessionStorage.setItem(keys.activeAccess,JSON.stringify(access.current));}catch{/* The URL still identifies the workspace. */}}
 function patch(update:Partial<TravelState>){current.current={...current.current,...update};setState(current.current);}
 const lastWrite=useRef<{key:string;fields:Partial<TravelState>}|null>(null);
 function persistWorkspace(automatic=false):boolean{
  if(!identity.current||!storageKey.current||!current.current.ready)return false;
  if(blockedStorage.current.has(storageKey.current)){patch({error:'当前对话的本地保存不可用，请先保留当前内容再新建对话。'});return false;}
  try{
   const {busy,saving,loadingTrip,syncError,syncing,stage,error,conflict,conflictDetails,offline,ready,...stored}=current.current;
   void busy;void saving;void loadingTrip;void syncError;void syncing;void stage;void error;void conflict;void conflictDetails;void offline;void ready;
   const last=lastWrite.current;
   if(automatic&&last?.key===storageKey.current
    &&Object.keys(stored).length===Object.keys(last.fields).length
    &&Object.keys(stored).every(k=>Object.is(stored[k as keyof typeof stored],last.fields[k as keyof TravelState])))return true;
   localStorage.setItem(storageKey.current,JSON.stringify(stored));
   lastWrite.current={key:storageKey.current,fields:stored};storageFailed.current=false;return true;
  }catch{
   if(!storageFailed.current){storageFailed.current=true;patch({error:'浏览器无法保存本地草稿。请保持页面打开，联网确认保存后再离开。'});}
   return false;
  }
 }
 function persistBeforeLeaving(){return persistOnLeave(current.current,persistWorkspace,notice=>setExitNotice(prev=>prev||notice));}
 function chatHref(){
  const user=identity.current;if(!user)return '/';
  const s=current.current;
  return workspaceChatHref({userId:user,workspaceBase:accountKeys(user).workspace,storageKey:storageKey.current,tripId:s.trip?.id,hasContent:hasConversationContent(s)||s.messages.length>0});
 }
 // The Provider owns the only editor and history. Screens never keep a second
 // stack; whole-document Agent edits and command edits enter this same session.
 function editorContent(trip:Trip):EditorContent{
  const document=structuredClone(trip),extras={...document.extras,schemaVersion:1};
  delete extras.stash;delete extras.connections;document.extras=extras;
  return {trip:document as TripDocument,stash:(trip.extras?.stash||[]) as EditorItem[],connections:(trip.extras?.connections||[]) as Connection[]};
 }
 function editorDocument(snapshot:EditorSnapshot,base:Trip|null=current.current.trip):Trip{
  return {...structuredClone(snapshot.trip),...(base?{id:base.id,revision:base.revision}:{}),extras:{...snapshot.trip.extras as Trip['extras'],schemaVersion:1,stash:structuredClone(snapshot.stash) as TripItem[],connections:structuredClone(snapshot.connections) as unknown[]}} as Trip;
 }
 function publishEditor(editor:TripEditor){
  if(silentEditor.current||editor!==editorRef.current)return;
  const snapshot=editor.snapshot(),before=current.current,document=editorDocument(snapshot);
  conflictReview.current=null;
  patch({conflictDetails:[],draft:snapshot.dirty?document:null,editorHistory:editor.exportHistory(),
   draftRestoreDestination:before.draft?before.draftRestoreDestination:before.selectedDestination,
   selectedDestination:{city:document.city,cityName:document.cityName},events:[...before.events,{text:snapshot.dirty?'行程草稿已更新，尚未确认保存。':'草稿已回到当前保存版本。',at:new Date().toISOString()}].slice(-12),error:''});
 }
 function installEditor(base:Trip|null,draft:Trip|null,history:TravelState['editorHistory'],legacy:Trip[]=[],warnings:string[]=[]){
  editorUnsubscribe.current?.();editorUnsubscribe.current=null;editorRef.current=null;
  const source=draft||base;if(!source)return null;
  const initial=editorContent(source),baseline=base?editorContent(base):null;
  let editor:TripEditor;
  try{
   let restored=history??undefined;
   if(history===undefined&&legacy.length){
    const older=legacy.map(editorContent).slice(-3);
    restored={schemaVersion:1,past:[...older,...(draft&&baseline?[baseline]:[])],future:[],checkpointPast:older};
   }
   editor=createTripEditor(initial.trip,{...initial,baseline,history:restored});
  }
  catch{
   // A damaged history must not destroy a readable current itinerary or replace
   // the raw workspace. Continue showing it, but pause writes to that key.
   blockedStorage.current.add(storageKey.current);
   warnings.push('撤销历史未能完整恢复，原始数据已保留，此工作区暂停本地自动保存。');
   try{editor=createTripEditor(initial.trip,{...initial,baseline});}
   catch{warnings.push('当前行程格式暂不兼容，原草稿仍保留。');return null;}
  }
  editorRef.current=editor;
  const generation=workspace.current,key=storageKey.current;
  editorUnsubscribe.current=editor.subscribe(()=>{if(sameWorkspace(generation,key))publishEditor(editor);});
  return editor.exportHistory();
 }
 function adoptRemoteTrip(trip:Trip){
  conflictReview.current=null;
  const s=current.current,keepHistory=s.trip?.id===trip.id&&s.trip?.revision===trip.revision;
  const warnings:string[]=[];
  const editorHistory=installEditor(trip,null,keepHistory?s.editorHistory:null,[],warnings);
  patch({trip,editorHistory,conflict:null,conflictDetails:[],...(warnings.length?{error:warnings.join(' ')}:{})});
 }
 function undoDraft(){if(current.current.role==='viewer'||current.current.saving||current.current.busy||current.current.loadingTrip)return;editorRef.current?.undo();}
 function redoDraft(){if(current.current.role==='viewer'||current.current.saving||current.current.busy||current.current.loadingTrip)return;editorRef.current?.redo();}
 function discardDraft(){
  const s=current.current;if(s.role==='viewer'||s.saving||s.busy)return;
  conflictReview.current=null;
  if(s.trip&&editorRef.current)editorRef.current.discard();else installEditor(null,null,null);
  patch({draft:null,conflictDetails:[],editorHistory:editorRef.current?.exportHistory()||null,selectedDestination:s.trip?{city:s.trip.city,cityName:s.trip.cityName}:s.draftRestoreDestination||null,draftRestoreDestination:null,events:[...s.events,{text:'用户放弃了这轮草稿，保留原行程。',at:new Date().toISOString()}].slice(-12),error:''});
 }
 function recoverWorkspace(key:string,warnings:string[]):Partial<TravelState>|null{
  const restored=readStoredWorkspace(key);
  if(restored.failed){blockedStorage.current.add(key);warnings.push('本地草稿未能读取，原始数据已保留，此工作区暂停本地自动保存。');}
  // Unowned legacy storage is read only by the explicit import action.
  return restored.value;
 }
 function announceIdentity(type:'changed'|'lock'='changed'){
  const signal={type,nonce:crypto.randomUUID()};accountChannel.current?.postMessage(signal);
  try{localStorage.setItem(ACCOUNT_SIGNAL,JSON.stringify(signal));}catch{/* Broadcast/focus checks remain available. */}
 }
 function restoreAccount(user:string){
  const keys=accountKeys(user),url=new URL(location.href),id=url.searchParams.get('trip'),chat=url.searchParams.get('chat'),token=new URLSearchParams(url.hash.slice(1)).get('access'),selected=url.searchParams.get('workspace');
  const cleanHome=(url.pathname==='/'||url.pathname==='/chat')&&!hasExplicitChatQuery(url.search)&&!token;
  const warnings:string[]=[];let activeKey=keys.workspace;
  if(!cleanHome)try{const saved=sessionStorage.getItem(keys.activeWorkspace);if(saved&&isAccountWorkspace(saved,user))activeKey=saved;}catch{/* Explicit URLs remain usable. */}
  const tripWorkspace=id?resolveTripWorkspace(id,user):null;
  if(tripWorkspace?.failed)warnings.push('行程与聊天的本地关联未能读取，原始数据仍保留。');
  storageKey.current=cleanHome?`${keys.workspace}:chat:${crypto.randomUUID()}`:selected!==null&&(selected===''||selected.startsWith(':'))?`${keys.workspace}${selected}`:tripWorkspace?tripWorkspace.key:chat?`${keys.workspace}:chat:${chat}`:url.searchParams.get('plan')==='yunnan'?`${keys.workspace}:yunnan`:activeKey;
  access.current=null;
  if(id&&token)access.current={id,token};
  else try{const raw=sessionStorage.getItem(keys.activeAccess);if(raw){const value=JSON.parse(raw);if(typeof value?.id==='string'&&typeof value?.token==='string'&&storageKey.current===resolveTripWorkspace(value.id,user).key)access.current=value;}}catch{warnings.push('分享凭证未能恢复，请重新打开原分享链接。');}
  rememberWorkspace();
  const saved=recoverWorkspace(storageKey.current,warnings),savedSettings=readStoredSettings(keys.settings),savedFavorites=readStoredFavorites(keys.favorites);
  if(savedSettings.failed)warnings.push('部分设置未能恢复，原始设置仍保留。');
  if(savedFavorites.failed)warnings.push('收藏未能完整恢复，原始收藏仍保留。');
  const settings={...initial.settings,...storedSettings(saved?.settings),...savedSettings.value},favorites=savedFavorites.value??(isStoredFavorites(saved?.favorites)?saved.favorites:[]);
  const editorHistory=installEditor(saved?.trip||null,saved?.draft||null,saved?.editorHistory,saved?.legacyHistory,warnings);
  patch({...initial,...saved,editorHistory,loadingTrip:false,settings,favorites,ready:true,busy:false,saving:false,syncError:'',syncing:false,error:warnings.join(' '),conflict:null,conflictDetails:[],messages:(saved?.messages||[]).map(restoreMessage),offline:!navigator.onLine});
  const tripId=id||saved?.trip?.id;
  if(tripId&&accountRef.current&&!accountRef.current.requiresPhoneBinding){
   const generation=workspace.current,key=storageKey.current,load=++loadSequence.current,controller=new AbortController();loadAbort.current=controller;
   const active=()=>sameWorkspace(generation,key)&&loadSequence.current===load;
   patch({loadingTrip:true});
   void request<{trip:Trip;role:TravelState['role']}>(`/api/trips/${encodeURIComponent(tripId)}`,{signal:controller.signal}).then(data=>{
    if(!active())return;const local=current.current;
    if(local.draft&&local.trip?.id===tripId)patch({role:data.role,...((data.trip.revision||0)>(local.trip.revision||0)?{conflict:data.trip}:{trip:data.trip})});
    else if(!local.draft&&!local.busy&&!local.saving){adoptRemoteTrip(data.trip);patch({role:data.role});}
   }).catch(e=>{if(active())patch({error:e.message});}).finally(()=>{if(active()){loadAbort.current=null;patch({loadingTrip:false});}});
  }
 }
 function clearShareAccessFromUrl(){
  const url=new URL(location.href),fragment=new URLSearchParams(url.hash.slice(1));if(!fragment.has('access'))return;
  fragment.delete('access');url.hash=fragment.toString();history.replaceState(null,'',`${url.pathname}${url.search}${url.hash}`);
 }
 function changeIdentity(user:string|null){
  if(!user)setAccount(null);
  if(identity.current===user){
   // Effect cleanup during hot replacement releases the editor subscription. Restore
   // the same saved history after rechecking the account, without resetting the draft.
   const state=current.current;
   if(user&&!editorRef.current&&(state.trip||state.draft)){const warnings:string[]=[];const editorHistory=installEditor(state.trip,state.draft,state.editorHistory,state.legacyHistory,warnings);patch({editorHistory,...(warnings.length?{error:warnings.join(' ')}:{})});}
   setSession({status:user?'authenticated':'signed-out',userId:user});return;
  }
  if(typeof identity.current==='string'&&identity.current!==user)clearShareAccessFromUrl();
  identityVersion.current++;identity.current=user;invalidateWorkspace();storageKey.current='';access.current=null;
  patch({...initial,offline:!navigator.onLine,ready:!user});
  setSession({status:user?'authenticated':'signed-out',userId:user});
  if(user)restoreAccount(user);
  announceIdentity();
 }
 async function refreshSession(force=false):Promise<string|null>{
  return runSessionRefresh(sessionRefresh.current,force,{
   isMounted:()=>mounted.current,
   onResolved:value=>{
    const previous=accountRef.current;
    setAccount(value.userId&&value.account?.id===value.userId?value.account:null);
    changeIdentity(value.userId);
    if(previous&&previous.id===value.userId){
     if(previous.requiresPhoneBinding&&value.account?.phoneBound)restoreAccount(value.userId!);
     if(previous.kind!==value.account?.kind||previous.phoneBound!==value.account?.phoneBound)announceIdentity();
    }
   },
   onFailed:()=>setSession({status:identity.current?'authenticated':identity.current===null?'signed-out':'unavailable',userId:identity.current||null}),
  });
 }
 async function requireAccount(){
  const before=identity.current;
  if(!before)throw new ApiError('请先登录，再使用自己的旅行内容。',401,{});
  const user=await refreshSession();
  if(user!==before)throw new ApiError('登录账户已变化，请在当前账户重新操作。',409,{code:'ACCOUNT_CHANGED'});
  if(accountRef.current?.requiresPhoneBinding)throw new ApiError('请先验证并绑定手机号。',403,{code:'PHONE_REQUIRED'});
  return before;
 }
 function hideDeniedTrip(path:string){
  const id=current.current.trip?.id;
  if(!id||!path.startsWith(`/api/trips/${encodeURIComponent(id)}`))return;
  const {settings,favorites}=current.current;invalidateWorkspace();access.current=null;
  const user=identity.current,chat=crypto.randomUUID();storageKey.current=user?`${accountKeys(user).workspace}:chat:${chat}`:'';
  history.replaceState(null,'',`${location.pathname}?chat=${chat}`);rememberWorkspace();
  patch({...initial,settings,favorites,ready:true,offline:!navigator.onLine,error:'当前账户已无权访问这份行程。本地原始副本仍保留。'});
 }
 async function handleAccountFailure(response:Response,data:Record<string,unknown>,path:string){
  if(response.status===401){lockAccount();changeIdentity(null);return;}
  if(data.code==='ACCOUNT_CHANGED'){
   lockAccount();
   try{await refreshSession(true);}catch{/* Keep private data hidden until the identity is known. */}
  }else if(data.code==='PHONE_REQUIRED'){
   await refreshSession(true);
   router.replace(`/login?mode=bind&return_to=${encodeURIComponent(location.pathname+location.search)}`);
  }else if(response.status===403)hideDeniedTrip(path);
 }
 async function request<T>(path:string,options:ApiOptions={}):Promise<T>{
  const publicRead=(!options.method||options.method==='GET')&&['/api/agent/status','/api/config','/api/health'].includes(path);
  const user=publicRead?null:await requireAccount(),epoch=identityVersion.current;
  const headers=new Headers(options.headers);if(options.body!==undefined)headers.set('Content-Type','application/json');
  if(user)headers.set('X-Mango-Account',encodeURIComponent(user));
  if(access.current && path.startsWith(`/api/trips/${encodeURIComponent(access.current.id)}`))headers.set('Authorization',`Bearer ${access.current.token}`);
  const res=await fetch(path,{...options,headers,body:options.body===undefined?undefined:JSON.stringify(options.body),cache:'no-store'});
  const data=await readJson(res);
  if(user&&(identity.current!==user||identityVersion.current!==epoch))throw new ApiError('账户已变化，旧账户结果已忽略。',409,{code:'ACCOUNT_CHANGED'});
  if(!res.ok){if(user)await handleAccountFailure(res,data,path);throw new ApiError(data.error||'请求未完成，请重试。',res.status,data);}
  if(user){try{await refreshSession();}catch{/* A completed authenticated response remains valid during a network outage. */}if(identity.current!==user||identityVersion.current!==epoch)throw new ApiError('登录账户已变化，旧账户结果已忽略。',409,{code:'ACCOUNT_CHANGED'});}
  return data as T;
 }
 function lockAccount(){
  setAccount(null);setExitNotice('');
  clearShareAccessFromUrl();
  invalidateSessionRefresh(sessionRefresh.current);identityVersion.current++;identity.current=undefined;
  invalidateWorkspace();storageKey.current='';access.current=null;patch({...initial,offline:!navigator.onLine});setSession({status:'checking',userId:null});
 }
 async function signIn():Promise<boolean>{router.push(`/login?return_to=${encodeURIComponent(location.pathname+location.search)}`);return false;}
 async function enterAsGuest(){
  const response=await fetch('/api/auth/guest',{method:'POST',credentials:'same-origin'});
  const data=await readJson(response);if(!response.ok)throw new Error(data.error||'暂时无法开始试用。');
  await refreshSession(true);
 }
 async function updateAvatar(input:AvatarInput){
  const data=await request<{account:AccountProfile}>('/api/account/avatar',{method:'POST',body:input});
  if(data.account.id!==identity.current)throw new Error('账户已变化，请重新选择头像。');
  setAccount(data.account);announceIdentity();
 }
 async function deleteAccount(){
  const userId=identity.current;
  const response=await fetch('/api/auth/account/delete',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:'注销'})});
  const data=await readJson(response);if(!response.ok)throw new Error(data.error||'注销没有完成，请稍后再试。');
  // What this device kept for the account goes with it.
  leftOnPurpose.current=true;lockAccount();
  try{if(userId){const marks=[userId,encodeURIComponent(userId)];for(const key of Object.keys(localStorage))if(marks.some(mark=>key.includes(mark)))localStorage.removeItem(key);}localStorage.setItem('mango-active-account-v1','null');}catch{/* Storage may be blocked; the server copy is already gone. */}
  announceIdentity('lock');await refreshSession(true).catch(()=>{});
 }
 async function signOut(){
  // Logout intent immediately hides this tab and its peers, even if the redirect goes offline.
  leftOnPurpose.current=true;lockAccount();try{localStorage.setItem('mango-active-account-v1','null');}catch{/* Keep all original account caches. */}announceIdentity('lock');
  try{const response=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin'});if(!response.ok)throw new Error('退出未完成，请重新连接后确认账户。');await refreshSession(true);}
  catch(e){setSession({status:'unavailable',userId:null});throw e;}
 }
 useEffect(()=>{
  const sessionState=sessionRefresh.current;
  mounted.current=true;setSession({status:'checking',userId:identity.current||null});
  // Routine re-checks (focus, tab visible, back online) keep the page shown: hiding it here
  // swallowed the tap that focused the window. changeIdentity still hides data if the account changed.
  const recheck=()=>{void refreshSession(true).catch(()=>{});};
  const check=()=>{setSession({status:'checking',userId:identity.current||null});recheck();};
  const signal=(value:unknown)=>{if(value&&typeof value==='object'&&'type' in value&&value.type==='lock'){lockAccount();setSession({status:'unavailable',userId:null});}else check();};
  const storage=(event:StorageEvent)=>{if(event.key===ACCOUNT_SIGNAL){try{signal(JSON.parse(event.newValue||'null'));}catch{check();}}};
  const online=()=>{patch({offline:!navigator.onLine});if(navigator.onLine)recheck();};
  try{accountChannel.current=new BroadcastChannel(ACCOUNT_SIGNAL);accountChannel.current.onmessage=event=>signal(event.data);} catch{/* Storage/focus events are sufficient where BroadcastChannel is unavailable. */}
  void refreshSession().catch(()=>{});
  window.addEventListener('focus',recheck);document.addEventListener('visibilitychange',recheck);window.addEventListener('storage',storage);window.addEventListener('online',online);window.addEventListener('offline',online);
  return()=>{mounted.current=false;invalidateSessionRefresh(sessionState);invalidateWorkspace();accountChannel.current?.close();accountChannel.current=null;window.removeEventListener('focus',recheck);document.removeEventListener('visibilitychange',recheck);window.removeEventListener('storage',storage);window.removeEventListener('online',online);window.removeEventListener('offline',online);};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 useEffect(()=>{if(state!==current.current||blockedStorage.current.has(storageKey.current))return;
  // The pending job key is written synchronously. Coalesce progress bursts, never the sent answer.
  if(state.busy&&!state.composerDraft){const timer=window.setTimeout(()=>persistWorkspace(true),450);return()=>window.clearTimeout(timer);}
  persistWorkspace(true);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[state]);
 useEffect(()=>applyReadingPreferences(state.settings),[state.settings]);
 useEffect(()=>{const media=matchMedia('(prefers-color-scheme: dark)');const apply=()=>{document.documentElement.dataset.theme=state.settings.theme==='system'?(media.matches?'dark':'light'):state.settings.theme;};apply();media.addEventListener('change',apply);return()=>media.removeEventListener('change',apply);},[state.settings.theme]);
 async function retrySync(){
  const s=current.current,id=s.trip?.id;
  if(!id||s.loadingTrip||s.saving||s.syncing)return;
  if(s.offline){if(!s.syncError)patch({syncError:'现在没有网络，联网后会同步最新的行程。'});return;}
  const generation=workspace.current,key=storageKey.current,token=++syncSequence.current,controller=new AbortController();syncAbort.current=controller;
  const active=()=>sameWorkspace(generation,key)&&syncSequence.current===token&&current.current.trip?.id===id;
  patch({syncing:true});
  try{
   const data=await request<{trip:Trip;role:TravelState['role']}>(`/api/trips/${encodeURIComponent(id)}`,{signal:controller.signal});
   if(!active()||current.current.saving)return;
   const local=current.current,update:Partial<TravelState>={role:data.role,syncError:''};
   if((data.trip.revision||0)>(local.trip?.revision||0)){
    if(local.draft||local.busy){
     if(!local.conflict||(data.trip.revision||0)>(local.conflict.revision||0)){conflictReview.current=null;update.conflict=data.trip;update.conflictDetails=[];}
    }else adoptRemoteTrip(data.trip);
   }
   patch(update);
  }catch{if(active())patch({syncError:'暂时没能同步最新的行程，你的内容都还在。'});}
  finally{if(active()){syncAbort.current=null;patch({syncing:false});}}
 }
 const checkSync=useEffectEvent(()=>{if(!document.hidden)void retrySync();});
 const stopSync=useEffectEvent(()=>{syncSequence.current++;syncAbort.current?.abort();syncAbort.current=null;});
 useEffect(()=>{
  if(!state.trip?.id)return;
  const timer=setInterval(checkSync,5000);
  document.addEventListener('visibilitychange',checkSync);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',checkSync);stopSync();};
 },[state.trip?.id]);
 async function loadTrip(id:string){
  if(current.current.saving)throw new Error('请等当前保存结束，再打开其他行程。');
  const generation=workspace.current,key=storageKey.current,load=++loadSequence.current,controller=new AbortController();
  loadAbort.current?.abort();loadAbort.current=controller;
  const active=()=>sameWorkspace(generation,key)&&loadSequence.current===load;
  patch({loadingTrip:true});
  try{
   const data=await request<{trip:Trip;role:TravelState['role']}>(`/api/trips/${encodeURIComponent(id)}`,{signal:controller.signal});
   if(!active())throw new Error('已取消打开行程。');
   if(current.current.saving)throw new Error('请等当前保存结束，再打开其他行程。');
   const target=resolveTripWorkspace(id,identity.current!),targetKey=target.key,warnings:string[]=[];
   if(target.failed)warnings.push('行程与聊天的本地关联未能读取，原始数据仍保留。');
   if(targetKey!==key)persistBeforeLeaving();
   const restored=recoverWorkspace(targetKey,warnings),saved=targetKey===key?current.current:restored;
   const base=saved?.trip?.id===id?saved.trip:data.trip,draft=saved?.draft||null;
   const conflict=draft&&(data.trip.revision||0)>(base.revision||0)?data.trip:null;
   invalidateWorkspace();storageKey.current=targetKey;
   if(access.current?.id!==id)access.current=null;
   rememberWorkspace();
   const editorHistory=installEditor(draft?base:data.trip,draft,(draft||base.revision===data.trip.revision)?saved?.editorHistory:null,saved?.legacyHistory,warnings);
   patch({...initial,...saved,editorHistory,trip:draft?base:data.trip,draft,messages:(saved?.messages||[]).map(restoreMessage),cards:saved?.cards||[],suggestions:saved?.suggestions||[],tripPreferences:saved?.tripPreferences||{},settings:current.current.settings,favorites:current.current.favorites,ready:true,loadingTrip:false,busy:false,saving:false,syncing:false,syncError:'',selectedDestination:saved?.selectedDestination||{city:(draft||data.trip).city,cityName:(draft||data.trip).cityName},offline:!navigator.onLine,role:data.role,conflict,conflictDetails:[],error:warnings.join(' ')||(blockedStorage.current.has(targetKey)?'原始数据已保留，此工作区暂停本地自动保存。':'')});
  }finally{if(active()){loadAbort.current=null;patch({loadingTrip:false});}}
 }

 /** After 团团 drafts a trip: find its places on the map and fill in travel times, in the background. */
 function checkDraftOnMap(){
  const editor=editorRef.current;if(!editor||current.current.role==='viewer')return;
  verifying.current?.abort();const controller=new AbortController();verifying.current=controller;
  void verifyDraft(editor,(path,options)=>request(path,options),controller.signal).catch(()=>{}).finally(()=>{if(verifying.current===controller)verifying.current=null;});
 }
 function setDraft(trip:Trip){
  const s=current.current;if(s.role==='viewer'||s.loadingTrip)return;
  try{
   if(!editorRef.current){const warnings:string[]=[];installEditor(s.trip,trip,s.editorHistory,s.legacyHistory,warnings);if(!editorRef.current)throw new Error(warnings.join(' '));publishEditor(editorRef.current);}
   else{const content=editorContent({...trip,...(s.trip?{id:s.trip.id,revision:s.trip.revision}:{})});editorRef.current.replace(content.trip,content);}
   patch({events:[...current.current.events,{text:'用户调整了行程草稿，尚未确认保存。',at:new Date().toISOString()}].slice(-12),error:''});
  }catch(e){patch({error:(e as Error).message});throw e;}
 }
 async function saveDraft(){
  const s=current.current;
  if(!s.draft||s.role==='viewer'||saving.current)return;
  if(accountRef.current?.kind==='guest'&&!accountRef.current.canSave){
   if(!persistWorkspace())throw new Error('草稿暂时无法保留，请保持页面打开。');
   router.push(`/login?return_to=${encodeURIComponent(location.pathname+location.search)}`);
   throw new ApiError('登录后可确认保存，试用草稿已保留。',403,{code:'LOGIN_REQUIRED'});
  }
  if(s.loadingTrip)throw new Error('请等行程打开后再保存。');
  if(s.conflict){patch({error:'请先合并同行的新版本，再确认保存。'});throw new Error('请先处理版本冲突。');}
  const editor=editorRef.current;if(!editor)throw new Error('当前行程尚未恢复为可编辑状态，原草稿仍保留。');
  const generation=workspace.current,key=storageKey.current,save=++saveSequence.current;
  const active=()=>sameWorkspace(generation,key)&&saveSequence.current===save;
  saving.current=true;patch({saving:true,error:''});
  const payload=editor.prepareSave();
  try{
   const draft=editorDocument(editor.snapshot()),id=s.trip?.id;
   const data=await request<{trip:Trip;role:TravelState['role']}>(id?`/api/trips/${encodeURIComponent(id)}`:'/api/trips',{method:id?'PUT':'POST',body:{...draft,...(id?{revision:s.trip?.revision}:{})}});
   if(!active())throw new Error('工作区已切换，保存结果未更新当前页面。');
   const linked=id||!data.trip.id?true:rememberTripWorkspace(data.trip.id,key,identity.current!);
   const savedContent=editorContent(data.trip);
   silentEditor.current=true;
   try{editor.acknowledgeSave(payload.token,{revision:data.trip.revision!,trip:savedContent.trip,extras:savedContent});}finally{silentEditor.current=false;}
   const snapshot=editor.snapshot(),draftAfterSave=snapshot.dirty?editorDocument(snapshot,data.trip):null;
   patch({error:linked?'':'行程已保存，但本地聊天关联未能写入；原对话内容仍保留。',trip:data.trip,role:data.role,draft:draftAfterSave,editorHistory:editor.exportHistory(),draftRestoreDestination:null,selectedDestination:{city:(draftAfterSave||data.trip).city,cityName:(draftAfterSave||data.trip).cityName},events:[...current.current.events,{text:'用户已确认并保存当前行程。',at:new Date().toISOString()}].slice(-12),conflict:null});
  }catch(e){if(active()){const err=e as ApiError;if(err.status===409&&err.body.code==='REVISION_CONFLICT'&&err.body.trip){conflictReview.current=null;patch({error:err.message,conflict:err.body.trip as Trip,conflictDetails:[]});}else patch({error:err.message});}throw e;}
  finally{if(active()){saving.current=false;patch({saving:false});}}
 }

 function cancel(){
  for(const message of current.current.messages.filter(m=>m.status==='pending'&&m.jobKey)){
   void request(`/api/agent/jobs/${encodeURIComponent(message.jobKey!)}/cancel`,{method:'POST'}).catch(()=>{});
  }
  sequence.current++;abort.current?.abort();abort.current=null;disarmReplyNotice();
  patch({busy:false,stage:'',messages:current.current.messages.map(m=>m.status==='pending'?{...m,status:'cancelled',...(m.activity?{activity:{...m.activity,status:'cancelled',finishedAt:Date.now()}}:{})}:m)});
 }
 async function addComposerImages(files:File[]):Promise<void>{
  const user=identity.current,generation=workspace.current,key=storageKey.current;
  if(!user||!current.current.ready||current.current.loadingTrip||current.current.role==='viewer')throw new Error('请先打开自己的对话，再添加图片。');
  if(current.current.saving)throw new Error('正在保存，请稍后添加图片。');
  if(!files.length)return;
  if((current.current.composerImages||[]).length+files.length>CHAT_IMAGE_LIMITS.perMessage)throw new Error('每条消息最多添加3张图片。');
  const added=[];
  for(const file of files)added.push(await prepareChatImage(user,file));
  if(!sameWorkspace(generation,key)||identity.current!==user)return;
  patch({composerImages:[...(current.current.composerImages||[]),...added],error:''});
 }
 function removeComposerImage(id:string){patch({composerImages:(current.current.composerImages||[]).filter(image=>image.id!==id)});}
 async function send(text:string,images:ChatImage[]=[],retryId?:string,resumeOnly=false):Promise<string>{
  text=text.trim();if(!text)return '';
  // A new message wins over the background map check, so the draft it is based on stays put.
  verifying.current?.abort();verifying.current=null;
  if(current.current.saving)return '';
  if(current.current.loadingTrip){patch({error:'请等行程打开后再继续对话。'});throw new Error('请等行程打开后再继续对话。');}
  if(current.current.role==='viewer'){patch({error:'当前行程是只读分享。'});throw new Error('当前行程是只读分享。');}
  const user=identity.current;if(!user){patch({error:'请先登录，再使用自己的旅行内容。'});throw new Error('请先登录，再使用自己的旅行内容。');}
  // A new message interrupts this turn, while keeping the earlier user request in context.
  if(current.current.busy)cancel();
  if(!storageKey.current){storageKey.current=`${accountKeys(user).workspace}:chat:${crypto.randomUUID()}`;rememberWorkspace();}
  const generation=workspace.current,key=storageKey.current;
  const accountEpoch=identityVersion.current,s=current.current;
  const history=s.messages.filter(m=>!m.legacy&&m.role!=='system'&&m.id!==retryId&&m.status!=='failed'&&(m.status!=='cancelled'||m.role==='user')&&m.status!=='pending').slice(-32).map(({id,role,text,images,draftProposed})=>({id,role,text,images,...(draftProposed?{draftProposed}:{})}));
  const attached=retryId?s.messages.find(m=>m.id===retryId)?.images||[]:images;
  const previous=retryId?s.messages.find(m=>m.id===retryId):undefined;
  const message:Message={jobKey:previous?.jobKey||retryId||crypto.randomUUID(),jobBaseSignature:previous?.jobBaseSignature||JSON.stringify([s.trip,s.draft]),id:retryId||crypto.randomUUID(),role:'user',text,images:attached,status:'pending',activity:{startedAt:Date.now(),status:'running',steps:[]},...(retryId?{profileMemory:s.messages.find(m=>m.id===retryId)?.profileMemory}:{})};const messages=retryId?s.messages.map(m=>m.id===retryId?message:m):[...s.messages,message];
  const token=++sequence.current,controller=new AbortController();const active=()=>sameWorkspace(generation,key)&&sequence.current===token;abort.current=controller;setActivitySignalAt(0);patch({messages,...(!retryId?{composerDraft:'',composerImages:(s.composerImages||[]).filter(image=>!attached.some(sent=>sent.id===image.id))}:{}),busy:true,error:'',stage:'connect'});persistWorkspace();
  if(typeof window!=='undefined'&&(window.location.pathname==='/'||window.location.pathname==='/chat')&&!hasExplicitChatQuery(window.location.search)){const href=chatHref();if(href!=='/')window.history.replaceState(window.history.state,'',href);}
  const recordActivity=(step:ActivityStep)=>{
   if(!active())return;
   patch({messages:current.current.messages.map(m=>{
    if(m.id!==message.id||!m.activity)return m;
    const steps=m.activity.steps.some(item=>item.id===step.id)?m.activity.steps.map(item=>item.id===step.id?step:item):[...m.activity.steps,step];
    return {...m,activity:{...m.activity,steps}};
   })});
  };
  const recordProfileMemory=(receipt:Message['profileMemory'])=>{
   if(!receipt||!active()||identity.current!==user||identityVersion.current!==accountEpoch)return;
   patch({messages:current.current.messages.map(m=>{
    if(m.id!==message.id)return m;
    const prior=m.profileMemory;
    // Keep one canonical confirmed receipt, separate from the latest attempt.
    // Retry failures never feed their combined display text back into history.
    const previous=prior?.lastConfirmed||(prior?.status==='saved'&&prior.changes?.length?{message:prior.message,changes:prior.changes}:undefined);
    const lastConfirmed=receipt.status==='saved'&&receipt.changes?.length?{message:receipt.message,changes:receipt.changes}:previous;
    const showPrevious=lastConfirmed&&!receipt.changes?.length&&['unavailable','conflict'].includes(receipt.status||'');
    const profileMemory={...receipt,...(lastConfirmed?{lastConfirmed}:{}),...(showPrevious?{message:`此前已确认的结果：${lastConfirmed.message||'旅行偏好已保存。'} 本轮结果：${receipt.message||'记忆读取或保存未完成，请查看个人档案后重试。'} 此前回执不代表本轮保存成功。`}:{})};
    return {...m,profileMemory};
   })});
  };
  const timeout=setTimeout(()=>controller.abort(),600000);
  try{
   await requireAccount();if(!active())return '';
   const result=await receiveAgentJob({
    user,requestKey:message.jobKey!,resume:!!previous?.jobKey,retryFailed:!!retryId&&!resumeOnly,signal:controller.signal,
    onRequestKey:jobKey=>{message.jobKey=jobKey;message.jobBaseSignature=JSON.stringify([s.trip,s.draft]);patch({messages:current.current.messages.map(m=>m.id===message.id?{...m,jobKey,jobBaseSignature:message.jobBaseSignature}:m)});persistWorkspace();},
    createInput:async()=>{const imagePayload=await imageRequest(user,history,attached);if(!active())throw new Error('当前对话已切换。');return {input:text,messageId:message.id,...imagePayload,context:{proposalContractVersion:1,trip:s.trip,draft:s.draft,candidateCards:s.cards,recentEvidence:s.messages.filter(m=>m.evidence).slice(-6).map(m=>m.evidence),selectedDestination:(s.draft||s.trip)?{city:(s.draft||s.trip)!.city,cityName:(s.draft||s.trip)!.cityName}:s.selectedDestination,lastEvents:s.events.slice(-8),tripPreferences:s.tripPreferences,tripMode:s.tripMode||undefined,stayChoice:s.stayChoice||undefined,intent:s.chatIntent||undefined,savedCardIds:s.favorites.map(c=>c.id),...s.settings}};},
    onEvent:event=>{if(!active())return;setActivitySignalAt(Date.now());if((event.type==='status'||event.type==='heartbeat')&&event.stage&&event.stage!==current.current.stage)patch({stage:event.stage});if(event.type==='activity'&&event.activity)recordActivity(event.activity);if(event.type==='profile_memory'||event.type==='error')recordProfileMemory(event.profileMemory);},
   });
   try{await refreshSession();}catch{/* Retain a valid response if the network just went offline. */}
   if(identity.current!==user||identityVersion.current!==accountEpoch||!active())return '';if(!result?.reply)throw new Error('助手没有返回有效回复，请重试。');
   if(message.jobBaseSignature!==JSON.stringify([current.current.trip,current.current.draft]))throw new Error('行程已变化，请基于最新草稿重新发送。');
   const r=result;
   if(r.profileMemory?.changes?.length||['unavailable','conflict'].includes(r.profileMemory?.status||''))recordProfileMemory(r.profileMemory);
   const hasMemoryReceipt=!!current.current.messages.find(m=>m.id===message.id)?.profileMemory;
   const replyId=crypto.randomUUID();
   if(r.proposal){setDraft(reconcileProposal(r.proposal,s.draft||s.trip,r.proposalChange));checkDraftOnMap();}
   patch({stage:'reply',messages:[...current.current.messages.map(m=>m.id===message.id?{...m,jobBaseSignature:undefined,status:'sent' as const,...(m.activity?{activity:{...m.activity,status:'complete' as const,finishedAt:Date.now()}}:{})}:m),{id:replyId,role:'agent',text:r.reply,status:'sent',...(r.proposal?{draftProposed:true}:{}),evidence:r.evidence,cards:r.cards,profileMemory:hasMemoryReceipt?undefined:r.profileMemory,searchReports:r.searchReports,knowledgeImports:r.knowledgeImports,...(r.stayPicks?.length?{stayPicks:r.stayPicks}:{}),...(r.form?{form:r.form}:{})}],stayChoice:null,cards:r.cards?.length?r.cards:s.cards,suggestions:r.suggestions||[],askLocation:r.askLocation===true,tripPreferences:r.tripPreferences||s.tripPreferences,tripMode:r.tripMode?{mode:r.tripMode.mode,manual:r.tripMode.manual}:s.tripMode,tripBrief:r.tripBrief?{...r.tripBrief,...(!r.tripBrief.destination&&current.current.tripBrief?.destination?{destination:current.current.tripBrief.destination}:{})}:current.current.tripBrief,...(r.proposal?{events:[...current.current.events,{text:'助手提出了新的行程草稿，尚未确认保存。',at:new Date().toISOString()}].slice(-12)}:{})});
   persistWorkspace();
   void deliverReplyNotice(r.proposal?'团团排好了':'团团回复你了',r.proposal?.title||noticeBody(r.reply));
   notifyReplyHaptic(current.current.settings);return r.reply;
  }catch(e){
   if(!active())return '';
   const failure=e as Error & {status?:number;body?:Record<string,unknown>};
   if(failure.status&&failure.body)await handleAccountFailure({status:failure.status} as Response,failure.body,'/api/agent/chat');
   if(!active())return '';
   const rejected=failure.status===429&&failure.body?.code==='AGENT_USAGE_LIMIT';
   const messageText=controller.signal.aborted?'连接已暂停，重新打开对话或点击重试可恢复任务。':failure.message;
   if(!rejected)void deliverReplyNotice('团团这次没想完',messageText);
   patch({error:messageText,messages:current.current.messages.map(m=>{
    if(m.id!==message.id)return m;
    // Admission was refused before the server created a job. Retry can submit
    // directly. A dropped connection, in contrast, must resume the original job.
    if(rejected)return {...m,status:'failed',jobKey:undefined,activity:undefined};
    return {...m,status:'failed',...(m.activity?{activity:{...m.activity,status:'failed',finishedAt:Date.now()}}:{})};
   })});
   throw new Error(messageText);
  }finally{
   clearTimeout(timeout);
   if(active()){abort.current=null;patch({busy:false,stage:''});}
  }
 }
 const resumeMessage=useEffectEvent((pending:Message)=>void send(pending.text,[],pending.id,true).catch(()=>{}));
 useEffect(()=>{
  if(!state.ready||state.loadingTrip||state.busy||session.status!=='authenticated'||account?.requiresPhoneBinding!==false)return;
  const pending=state.messages.find(message=>message.role==='user'&&message.status==='pending'&&message.jobKey);
  if(!pending)return;
  const timer=window.setTimeout(()=>resumeMessage(pending),0);
  return ()=>window.clearTimeout(timer);
 },[state.ready,state.loadingTrip,state.busy,state.messages,session.status,account?.requiresPhoneBinding]);
 async function loadYunnan(){
  if(current.current.role==='viewer'||current.current.busy||current.current.saving)return;
  if(current.current.loadingTrip){const message='请等当前行程打开后再载入模板。';patch({error:message});throw new Error(message);}
  if(current.current.draft||current.current.trip){const message='请先保存或放弃当前草稿，再新建对话载入模板。';patch({error:message});throw new Error(message);}
  const generation=workspace.current,key=storageKey.current,token=++sequence.current,controller=new AbortController();const active=()=>sameWorkspace(generation,key)&&sequence.current===token;abort.current=controller;patch({busy:true,stage:'template',error:''});const timer=setTimeout(()=>controller.abort(),120000);
  try{const data=await request<{trip:Trip;cards?:PlaceCard[];evidence?:Message['evidence'];warnings?:string[]}>('/api/templates/yunnan',{signal:controller.signal});if(!active())return;setDraft(data.trip);patch({cards:data.cards||[],messages:[...current.current.messages,{id:crypto.randomUUID(),role:'agent',text:`云南 ${data.trip.dayCount} 天行程已放入草稿。${data.warnings?.length?`还有 ${data.warnings.length} 个地点需要核对，请在地图中确认。`:''}`,status:'sent',cards:data.cards,evidence:data.evidence||data.trip.evidence}]});}
  catch(e){if(!active())return;patch({error:controller.signal.aborted?'地点核对超时，可以重试。':(e as Error).message});throw e;}
  finally{clearTimeout(timer);if(active()){abort.current=null;patch({busy:false,stage:''});}}
 }

 /** Keeps the old workspace (including its draft) and returns the new chat's route. */
 function newConversation(intent?:ChatIntent):string|null{
  if(!identity.current){patch({error:'请先登录，再创建自己的对话。'});return null;}
  if(current.current.saving){patch({error:'请等当前保存完成后再新建对话。'});return null;}
  persistBeforeLeaving();
  invalidateWorkspace();access.current=null;
  const chatId=crypto.randomUUID();storageKey.current=`${accountKeys(identity.current!).workspace}:chat:${chatId}`;
  rememberWorkspace();
  patch({conversationSavedAt:null,editorHistory:null,legacyHistory:undefined,composerDraft:'',composerImages:[],selectedDestination:null,draftRestoreDestination:null,events:[],syncError:'',syncing:false,trip:null,draft:null,role:'owner',cards:[],suggestions:[],askLocation:false,tripPreferences:{},tripBrief:null,tripTagChoices:{},tripMode:null,stayChoice:null,loadingTrip:false,busy:false,saving:false,stage:'',conflict:null,conflictDetails:[],error:'',
   chatIntent:intent||null,messages:intent?[{id:crypto.randomUUID(),role:'agent',text:INTENT_OPENERS[intent],status:'sent'}]:[]});
  return intent?`/?chat=${encodeURIComponent(chatId)}`:'/';
 }

 function acceptRemote(choice?:MergeChoice){
  const {trip,draft,conflict,busy,saving,loadingTrip}=current.current;if(!conflict)return;
  if(busy||saving||loadingTrip){patch({error:'请等当前操作结束后再合并新版本。'});return;}
  if(!trip||!draft){adoptRemoteTrip(conflict);patch({conflict:null,conflictDetails:[],error:''});return;}
  // A global mine/remote choice applies only to the conflict list the user saw.
  // A new partner revision or another draft edit requires a fresh comparison.
  const reviewed=conflictReview.current;
  if(choice&&(!reviewed||reviewed.trip!==trip||reviewed.draft!==draft||reviewed.conflict!==conflict)){
   conflictReview.current=null;patch({conflictDetails:[],error:'行程或草稿已有变化，请重新比较后再选择。'});return;
  }
  const result=mergeTripChanges(trip,draft,conflict,choice);
  if(result.conflicts.length&&!choice){conflictReview.current={trip,draft,conflict};patch({conflictDetails:result.conflicts,error:'发现同时修改的内容，请选择冲突处保留哪一边。'});return;}
  const editorHistory=installEditor(conflict,result.trip,undefined);conflictReview.current=null;
  patch({trip:conflict,draft:result.trip,editorHistory,conflict:null,conflictDetails:[],error:''});
 }
 function updateSettings(settings:Partial<TravelSettings>){if(!identity.current)return;const next={...current.current.settings,...settings};patch({settings:next});try{localStorage.setItem(accountKeys(identity.current!).settings,JSON.stringify(next));}catch{patch({error:'设置本次已生效，但浏览器无法长期保存。'});}}
 function toggleFavorite(card:PlaceCard){if(!identity.current){patch({error:'请先登录，再保存自己的收藏。'});return;}const favorites=current.current.favorites.some(c=>c.id===card.id)?current.current.favorites.filter(c=>c.id!==card.id):[...current.current.favorites,card];patch({favorites});try{localStorage.setItem(accountKeys(identity.current!).favorites,JSON.stringify(favorites));}catch{patch({error:'收藏已在本页更新，但浏览器无法长期保存。'});}}
 const listWorkspaces=useCallback(()=>identity.current?listAccountWorkspaces(identity.current):[],[]);
 function saveConversation(options?:{notifyOnFailure?:boolean}):boolean{
  if(!identity.current||current.current.role==='viewer'){if(options?.notifyOnFailure)setExitNotice('这段对话没存上');return false;}
  const previous=current.current.conversationSavedAt||null,previousError=current.current.error;
  patch({conversationSavedAt:new Date().toISOString(),error:''});
  if(persistWorkspace())return true;
  patch({conversationSavedAt:previous,error:options?.notifyOnFailure?previousError:(current.current.error||'对话暂时没能保存，请再试一次。')});
  if(options?.notifyOnFailure)setExitNotice('这段对话没存上');
  return false;
 }
 async function importLegacy(confirmed:boolean){
  if(!confirmed)throw new Error('请先确认这些旧数据属于你。');
  const user=await requireAccount(),result=copyClaimedLegacy(user),keys=accountKeys(user);
  patch({favorites:readStoredFavorites(keys.favorites).value??current.current.favorites,settings:{...current.current.settings,...readStoredSettings(keys.settings).value}});
  return result;
 }
 async function openWorkspace(key:string){
  const user=await requireAccount();if(!isAccountWorkspace(key,user))throw new Error('这份工作区不属于当前账户。');
  if(current.current.saving)throw new Error('请等当前保存完成，再打开另一段对话。');
  if(key===storageKey.current&&current.current.busy){
   const url=new URL(location.href);url.search='';url.hash='';url.searchParams.set('workspace',key.slice(accountKeys(user).workspace.length));
   return `/${url.search}`;
  }
  persistBeforeLeaving();
  const saved=readStoredWorkspace(key);if(saved.failed||!saved.value)throw new Error('工作区未能读取，原始数据仍保留。');
  if(saved.value.trip?.id)await request(`/api/trips/${encodeURIComponent(saved.value.trip.id)}`);
  if(identity.current!==user)throw new Error('账户已变化，请重新打开。');
  invalidateWorkspace();const url=new URL(location.href);url.search='';url.hash='';url.searchParams.set('workspace',key.slice(accountKeys(user).workspace.length));history.replaceState(null,'',`${url.pathname}${url.search}`);restoreAccount(user);
  return `/${url.search}`;
 }
 const viewIdentity=identity.current,viewEpoch=identityVersion.current;
 function requestFromView<T>(path:string,options:ApiOptions={}){if(viewIdentity!==identity.current||viewEpoch!==identityVersion.current)return Promise.reject<T>(new ApiError('账户已变化，请在当前页面重新操作。',409,{code:'ACCOUNT_CHANGED'}));return request<T>(path,options);}
 // Signed out, every page leads to login. The site is private, so a shared link needs an account too;
 // its access token rides in the hash, which return_to drops, so it waits in this tab's storage instead.
 // The agreement and privacy policy are read before signing up, so they stay open to everyone.
 const publicPage=pathname==='/terms'||pathname==='/privacy';
 const needsLogin=session.status==='signed-out'&&pathname!=='/login'&&!publicPage&&!access.current;
 const needsPhoneBinding=session.status==='authenticated'&&Boolean(account?.requiresPhoneBinding)&&pathname!=='/login'&&!publicPage;
 const leavingLogin=session.status==='authenticated'&&Boolean(account&&!account.requiresPhoneBinding)&&pathname==='/login';
 useEffect(()=>{
  if(leavingLogin){
   let pendingShare:string|null=null;
   try{pendingShare=sessionStorage.getItem(PENDING_SHARE_KEY);sessionStorage.removeItem(PENDING_SHARE_KEY);}catch{/* Login still lands on its usual page. */}
   // A full load, so the new account opens the shared trip with its token from the start.
   if(pendingShare&&/^\/trip\?/.test(pendingShare)){location.replace(pendingShare);return;}
   router.replace(loginReturnPath());return;
  }
  if(needsPhoneBinding){router.replace(`/login?mode=bind&return_to=${encodeURIComponent(location.pathname+location.search)}`);return;}
  if(!needsLogin)return;
  if(new URLSearchParams(location.hash.slice(1)).has('access'))try{sessionStorage.setItem(PENDING_SHARE_KEY,location.pathname+location.search+location.hash);}catch{/* They can open the link again after login. */}
  // Choosing to sign out starts over at home next time; being sent here from a page comes back to that page.
  const here=location.pathname+location.search,returnTo=!leftOnPurpose.current&&here!=='/'?`?return_to=${encodeURIComponent(here)}`:'';
  leftOnPurpose.current=false;router.replace(`/login${returnTo}`);
 },[needsLogin,needsPhoneBinding,leavingLogin,router]);
 // Keep a mounted editor during a session recheck. A redirect to login, however,
 // should not mount the private page, fetch its photos or run its effects.
 const redirectingToLogin=needsLogin||needsPhoneBinding;
 const privateView=!publicPage&&(session.status==='checking'||session.status==='unavailable')||redirectingToLogin||leavingLogin;
 return <Context.Provider value={{activitySignalAt,session,account,updateAvatar,guest,enterAsGuest,leaveGuest:()=>{router.push(`/login?return_to=${encodeURIComponent(location.pathname+location.search)}`);},refreshSession,signIn,signOut,deleteAccount,inspectLegacyImport,importLegacy,listWorkspaces,openWorkspace,saveConversation,state,editor:editorRef.current,undoDraft,redoDraft,setComposerDraft:composerDraft=>patch({composerDraft}),setTripMode:tripMode=>{patch({tripMode});persistWorkspace();},chooseStayHotel:(hotel,text)=>{patch({stayChoice:hotel});return send(text,[]);},setTripTagChoice:(key,value)=>{patch({tripTagChoices:{...current.current.tripTagChoices,[key]:value}});persistWorkspace();},addComposerImages,removeComposerImage,retrySync,request:requestFromView,send,retry:(id)=>send(current.current.messages.find(m=>m.id===id)?.text||'',[],id),cancel,setDraft,saveDraft,loadTrip,loadYunnan,newConversation,chatHref,discardDraft,toggleFavorite,updateSettings,acceptRemote:()=>acceptRemote(),resolveConflict:choice=>acceptRemote(choice),clearError:()=>patch({error:''})}}>
  <SplashScreen settled={!privateView||session.status==='unavailable'}/>
  {exitNotice&&!privateView&&<div role="status" aria-live="polite" className="mg mg-exit-notice" onClick={()=>setExitNotice('')}>{exitNotice}</div>}
  {privateView&&<div className="mg mg-screen" style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:16,padding:24,textAlign:'center'}} role="status" aria-label={session.status==='checking'?'正在打开':undefined}><MangoBot static size={64}/>{session.status==='unavailable'&&<><p>网络好像不太好，连上后再试试。</p><div style={{display:'flex',gap:8}}><button className="mg-btn mg-btn--soft" onClick={()=>void refreshSession().catch(()=>{})}>重新连接</button><button className="mg-btn mg-btn--soft" onClick={()=>{router.push('/login');}}>登录</button></div></>}</div>}
  {identity.current!==undefined&&!redirectingToLogin&&<div style={{display:privateView?'none':'contents'}} aria-hidden={privateView} inert={privateView}><Fragment key={session.userId||'signed-out'}>{children}</Fragment></div>}
 </Context.Provider>;
}
