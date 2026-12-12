import type { Trip } from './types';
import { getIdentitySnapshot, subscribeIdentity } from './identity';
import { buildTripTiming, createTripEditor, formatMinute, isAmapLocation, type Connection, type TripDocument, type TripItem as EditorItem } from './CanvasKit';
import type { TravelAsset, TravelLibrary } from './catalog';
import { offlineSummary, renderOfflineContent } from './offline-view.mjs';

type OfflineSource = { title: string; url: string };
type OfflineFact = { text: string; status: string };
export type OfflineArt = {
  imageId: string; name: string; kind: 'photo'|'illustration'; generic?: boolean;
  sprite?: { columns: number; rows: number; index: number };
  attribution?: { author?: string; license?: string; sourceUrl?: string; licenseUrl?: string; changes?: string };
};
export type OfflineRoute = {
  day: number; fromId: string; toId: string; fromName: string; toName: string;
  mode: string; source: string; queriedAt: string; durationMinutes: number; distanceMeters?: number;
  coordinates: [number,number][];
};
export type OfflineRecord = {
  formatVersion?: 2;
  ownerId?: string; storageId?: string;
  id: string; title: string; cityName: string; revision: number; dayCount: number;
  savedAt: string; startDate: string | null;
  sources: OfflineSource[]; facts: OfflineFact[];
  items: { id: string; day: number; period: number; name: string; time: string; cityName: string; address: string; sources: OfflineSource[]; facts: OfflineFact[]; art?: OfflineArt; imageNote?: string; imageState?: 'unavailable' | 'failed' }[];
  images?: Record<string,string>; routes?: OfflineRoute[]; routesMissing?: number; routesNotApplicable?: number; scheduledConnections?: number;
};
const DB='mango-offline-v1',STORE='trips-by-account',CACHE='mango-offline-shell-v6';
const storageId=(ownerId:string,tripId:string)=>`${encodeURIComponent(ownerId)}:${tripId}`;
const SHELL=['/offline.html','/offline.css','/offline.js','/offline-view.mjs'];
type AccountLease = ReturnType<typeof captureOfflineAccount>;
function captureOfflineAccount() {
  const account=getIdentitySnapshot();
  if(!account.ready||account.status!=='authenticated'||!account.userId)throw new Error('请先确认登录账户，再保存或下载离线副本。');
  const ownerId=account.userId;
  let invalid=false;
  const invalidators=new Set<()=>void>();
  const invalidate=()=>{invalid=true;invalidators.forEach(callback=>callback());};
  const check=()=>{
    const current=getIdentitySnapshot();
    if(current.status!=='authenticated'||!current.ready||current.userId!==ownerId)invalidate();
    let active:string|null=null;
    try{active=localStorage.getItem('mango-active-account-v1');}catch{/* In-memory confirmed identity remains available. */}
    if(active!==null){try{if(JSON.parse(active)?.userId!==ownerId)invalidate();}catch{invalidate();}}
    if(invalid)throw new Error('账户已变化，本次离线操作已取消，请在当前账户重新操作。');
  };
  const unsubscribe=subscribeIdentity(()=>{try{check();}catch{/* The next awaited stage rejects this operation. */}});
  const storage=(event:StorageEvent)=>{if(event.key===null||event.key==='mango-account-change-v1')invalidate();else if(event.key==='mango-active-account-v1'){try{check();}catch{}}};
  const focus=()=>invalidate();
  let channel:BroadcastChannel|null=null;
  try{channel=new BroadcastChannel('mango-account-change-v1');channel.onmessage=invalidate;}catch{}
  window.addEventListener('storage',storage);window.addEventListener('focus',focus);
  return {ownerId,check,onInvalid(callback:()=>void){invalidators.add(callback);return()=>{invalidators.delete(callback);};},close(){unsubscribe();channel?.close();window.removeEventListener('storage',storage);window.removeEventListener('focus',focus);invalidators.clear();}};
}

const imageData = (value: string) => /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/=\s]+$/i.test(value);
function publicUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try { const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null; } catch { return null; }
}
function dateOnly(value: unknown): value is string { return typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value; }
function sources(value: Trip['evidence']): OfflineSource[] { return (value?.sources||[]).flatMap(source=>{const url=publicUrl(source.url);return url?[{title:source.title||new URL(url).hostname,url}]:[];}); }
function facts(value: Trip['evidence']): OfflineFact[] { return (value?.facts||[]).map(fact=>({text:fact.text||fact.claim||'',status:fact.status==='sourced'&&fact.execution?.basis==='published_rule'?'published_rule':fact.status||'unverified'})).filter(fact=>fact.text); }

/** Only explicit itinerary fields enter a copy, never account/chat/profile data. */
function offlineRecord(trip: Trip): OfflineRecord {
  if(!trip.id||!Number.isInteger(trip.revision)||(trip.revision||0)<1)throw new Error('先确认并保存行程，再保存离线副本。');
  const start=[trip.startDate,trip.departureDate,trip.date].find(dateOnly);
  return {formatVersion:2,id:trip.id,title:trip.title,cityName:trip.cityName,revision:trip.revision!,dayCount:trip.dayCount,savedAt:new Date().toISOString(),startDate:typeof start==='string'?start:null,
    sources:sources(trip.evidence),facts:facts(trip.evidence),images:{},routes:[],routesMissing:0,
    items:trip.items.map(item=>({id:item.id,day:item.day,period:item.period,name:item.name,time:item.time,cityName:item.cityName||item.location?.city||'',address:item.location?.address||'',sources:sources(item.evidence),facts:facts(item.evidence)})).sort((a,b)=>a.day-b.day||a.period-b.period)};
}
function retainRoutes(trip: Trip,record: OfflineRecord) {
  // The editor rechecks adjacency and signatures, discarding stale receipts.
  const snapshot=createTripEditor(trip as TripDocument,{stash:(trip.extras?.stash||[]) as EditorItem[],connections:(trip.extras?.connections||[]) as Connection[]}).snapshot();
  const times = buildTripTiming(snapshot).byId;
  for (const item of record.items) {
    const start = times.get(item.id)?.startMinute;
    if (start != null) item.time = [formatMinute(start), item.time.replace(/^\d{1,2}[:：]\d{2}(?=\s|$)\s*/, "")].filter(Boolean).join(" ");
  }
  const stops = new Map(snapshot.trip.items.map(item => [item.id, item]));
  for(const leg of snapshot.connections){
    if(leg.kind!=='travel'||leg.category==='context'||leg.category==='same_place'){record.routesNotApplicable=(record.routesNotApplicable||0)+1;continue;}
    if(leg.category==='scheduled'){record.scheduledConnections=(record.scheduledConnections||0)+1;continue;}
    const from=stops.get(leg.fromId),to=stops.get(leg.toId);
    const points=leg.coordinates;
    const located=[from,to].every(item=>isAmapLocation(item?.location));
    const geometry=Array.isArray(points)&&points.length>=2&&points.every(point=>Array.isArray(point)&&point.length>=2&&Number.isFinite(point[0])&&Number.isFinite(point[1])&&Math.abs(point[0])<=180&&Math.abs(point[1])<=90);
    if(!from||!to||!located||leg.crs!=='GCJ-02'||leg.status!=='ready'||leg.durationMinutes===null||!leg.source||!leg.queriedAt||!geometry){record.routesMissing=(record.routesMissing||0)+1;continue;}
    record.routes!.push({day:from.day,fromId:from.id,toId:to.id,fromName:from.name,toName:to.name,mode:leg.mode,source:leg.source,queriedAt:leg.queriedAt,durationMinutes:leg.durationMinutes,
      ...(Number.isFinite(leg.distanceMeters)?{distanceMeters:leg.distanceMeters}:{}),coordinates:(points as number[][]).map(point=>[point[0],point[1]])});
  }
}
function artMeta(asset: TravelAsset,imageId: string): OfflineArt {
  const credit=asset.attribution;
  return {imageId,name:asset.name,kind:asset.kind,...(asset.generic?{generic:true}:{}),...(asset.sprite?{sprite:{...asset.sprite}}:{}),
    ...(credit?{attribution:{...(credit.author?{author:credit.author}:{}),...(credit.license?{license:credit.license}:{}),...(credit.changes?{changes:credit.changes}:{}),
      ...(publicUrl(credit.sourceUrl)?{sourceUrl:publicUrl(credit.sourceUrl)!}:{}),...(publicUrl(credit.licenseUrl)?{licenseUrl:publicUrl(credit.licenseUrl)!}:{})}}:{})};
}
async function imageBytes(src: string,account: AccountLease): Promise<string> {
  account.check();
  if(imageData(src))return src;
  const url=new URL(src,location.href);
  const packaged=(value:URL)=>value.origin===location.origin&&(/^\/(?:travel-assets|assets)\//).test(value.pathname);
  if(!packaged(url))throw new Error('图片来自外部地址，未保存到离线副本。');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    const response=await fetch(url,{credentials:'omit',cache:'force-cache',signal:controller.signal});account.check();
    if(!response.ok||!packaged(new URL(response.url)))throw new Error('图片未能下载，文字内容仍会保留。');
    const blob=await response.blob();account.check();
    if(!/^image\/(?:png|jpeg|webp|gif)$/i.test(blob.type))throw new Error('图片格式暂不支持离线保存。');
    const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('图片未能读入本地副本。'));reader.readAsDataURL(blob);});account.check();
    await new Promise<void>((resolve,reject)=>{const img=new Image();img.onload=()=>resolve();img.onerror=()=>reject(new Error('图片无法解码，文字内容仍会保留。'));img.src=data;});account.check();
    return data;
  }catch(error){account.check();throw new Error(controller.signal.aborted?'图片下载超时，文字内容仍会保留。':error instanceof Error?error.message:'图片未能保存。');}
  finally{clearTimeout(timer);}
}
async function buildOfflineTrip(trip: Trip,account: AccountLease): Promise<OfflineRecord> {
  account.check();
  // Freeze the clicked saved revision before waiting for artwork requests.
  const saved=structuredClone(trip),record={...offlineRecord(saved),ownerId:account.ownerId,storageId:storageId(account.ownerId,trip.id!)};
  retainRoutes(saved,record);
  let library: TravelLibrary;
  try {
    const { ensureTravelCatalog, getTravelLibrary } = await import('./catalog');
    account.check();
    await ensureTravelCatalog();
    account.check();
    library=getTravelLibrary();
  }
  catch{account.check();for(const item of record.items)if(saved.items.find(source=>source.id===item.id)?.type==='place'||saved.items.find(source=>source.id===item.id)?.type==='food')item.imageNote='素材目录暂时无法读取，已保留文字。';return record;}
  const bodies=new Map<string,{id:string;promise:Promise<string>}>();
  await Promise.all(record.items.map(async item=>{
    const source=saved.items.find(value=>value.id===item.id)!;
    const asset=library.resolveItem(source as EditorItem).asset;
    if(!asset?.src||asset.status!=='ready'){if(source.type==='place'||source.type==='food'){item.imageNote='当前尚未收录这个安排的对应图片。';item.imageState='unavailable';}return;}
    let body=bodies.get(asset.src);
    if(!body){body={id:`image-${bodies.size+1}`,promise:imageBytes(asset.src,account)};bodies.set(asset.src,body);}
    try{record.images![body.id]=await body.promise;account.check();item.art=artMeta(asset,body.id);}
    catch(error){account.check();item.imageState='failed';item.imageNote=error instanceof Error?error.message:'图片未能保存，文字内容仍保留。';}
  }));
  account.check();return record;
}
function openDatabase(): Promise<IDBDatabase> {
  if(!('indexedDB' in globalThis))return Promise.reject(new Error('浏览器不支持本地离线存储，请下载行程文件。'));
  return new Promise((resolve,reject)=>{const operation=indexedDB.open(DB,2);operation.onupgradeneeded=()=>{
    const db=operation.result;
    if(!db.objectStoreNames.contains('trips'))db.createObjectStore('trips',{keyPath:'id'});
    if(!db.objectStoreNames.contains(STORE)){const store=db.createObjectStore(STORE,{keyPath:'storageId'});store.createIndex('ownerId','ownerId');}
  };operation.onsuccess=()=>{const db=operation.result;db.onversionchange=()=>db.close();resolve(db);};operation.onerror=()=>reject(new Error('本地离线存储无法打开，可以下载行程文件。'));operation.onblocked=()=>reject(new Error('离线存储正在更新，请关闭其他离线页面后重试。'));});
}
async function putRecord(record: OfflineRecord,account: AccountLease) {
  const db=await openDatabase();
  try{account.check();await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite');
    const release=account.onInvalid(()=>{try{tx.abort();}catch{}});
    tx.objectStore(STORE).put(record);
    tx.oncomplete=()=>{release();resolve();};
    tx.onerror=tx.onabort=()=>{release();reject(new Error('离线副本未保存，原副本保留。请确认当前账户后重试。'));};
  });account.check();}finally{db.close();}
}
async function prepareShell(account: AccountLease): Promise<boolean> {
  if(!('serviceWorker' in navigator)||!('caches' in window)||!window.isSecureContext)return false;
  try{
    const registration=await navigator.serviceWorker.register('/mango-offline-sw.js',{scope:'/',updateViaCache:'none'});account.check();
    await registration.update();account.check();
    const worker=registration.installing||registration.waiting||registration.active;
    if(!worker)return false;
    if(worker.state!=='activated')await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>{
        worker.removeEventListener('statechange',changed);
        reject(new Error('离线页面准备超时'));
      },15000);
      function changed(){
        if(!worker||!['activated','redundant'].includes(worker.state))return;
        clearTimeout(timeout);
        worker.removeEventListener('statechange',changed);
        if(worker.state==='activated')resolve();
        else reject(new Error('离线页面没有激活'));
      }
      worker.addEventListener('statechange',changed);
      changed();
    });
    account.check();
    const cache=await caches.open(CACHE);account.check();const entries=await Promise.all(SHELL.map(path=>cache.match(path)));account.check();return entries.every(Boolean);
  }catch{account.check();return false;}
}
/** Update an existing reader after privacy/schema changes; this never saves a trip. */
export async function refreshOfflineReader() {
  if(!('serviceWorker' in navigator))return;
  try{const registration=await navigator.serviceWorker.getRegistration('/');const worker=registration?.active||registration?.waiting||registration?.installing;if(registration&&worker&&new URL(worker.scriptURL).pathname==='/mango-offline-sw.js')await registration.update();}catch{/* Saving or downloading still reports its own result. */}
}
export async function saveOfflineTrip(trip: Trip) {
  const account=captureOfflineAccount();
  try{const record=await buildOfflineTrip(trip,account);account.check();await putRecord(record,account);account.check();const offlineReady=await prepareShell(account);account.check();return {record,summary:offlineSummary(record),offlineReady};}
  finally{account.close();}
}
const escape=(value:unknown)=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
async function exportStyles(account: AccountLease) {
  try{const response=await fetch('/offline.css',{cache:'force-cache',credentials:'omit',signal:AbortSignal.timeout(4000)});account.check();if(response.ok&&response.headers.get('content-type')?.includes('text/css')){const styles=await response.text();account.check();return styles.replace(/<\/style/gi,'');}}catch{account.check();}
  return 'body{margin:0;background:#f7f5ef;color:#33332c;font:16px/1.6 sans-serif}main{max-width:760px;margin:auto;padding:24px}article{padding:18px;margin:12px 0;background:white;border-radius:24px}figure{margin:12px 0}img{max-width:100%}.offline-art{width:100%;height:240px;object-fit:cover}.sprite{width:160px;height:160px;background-repeat:no-repeat}.offline-route{width:100%;background:#fff}.offline-route polyline{fill:none;stroke:#9e7825;stroke-width:3}.offline-route circle{fill:#e8ad35}.offline-route .end{fill:white;stroke:#9e7825;stroke-width:2}figcaption,small,.muted{font-size:12px;color:#777}p{overflow-wrap:anywhere}';
}
export async function downloadOfflineTrip(trip: Trip) {
  const account=captureOfflineAccount();
  try{const record=await buildOfflineTrip(trip,account);account.check();const styles=await exportStyles(account);account.check();
  const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escape(record.title)} · 离线行程</title><style>${styles}</style></head><body><main><p class="eyebrow">ManGo! · 离线行程</p><h1>${escape(record.title)}</h1><p>${escape(record.cityName)} · ${record.dayCount} 天 · 第 ${record.revision} 版${record.startDate?' · '+escape(record.startDate)+' 出发':''}</p><p class="muted">离线保存于 ${escape(new Date(record.savedAt).toLocaleString('zh-CN'))}</p><p>${escape(offlineSummary(record))}</p><p class="muted">已保存的图片和路线直接包含在文件中，缺少的内容会逐项注明。路线示意不是实时地图或导航。AI、天气和来源网页需要联网。</p>${renderOfflineContent(record)}<footer class="muted">此文件不包含对话、账号凭据或长期记忆。</footer></main></body></html>`;
  account.check();
  const blob=new Blob([html],{type:'text/html;charset=utf-8'}),url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=`${record.title.replace(/[\\/:*?"<>|]/g,'-')}-第${record.revision}版-离线.html`;document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  return {record,summary:offlineSummary(record)};
  }finally{account.close();}
}
