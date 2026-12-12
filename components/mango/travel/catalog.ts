"use client";
import { useEffect, useSyncExternalStore } from 'react';
import { createTravelLibrary, type TravelAsset, type PlaceCard as LibraryCard, type Region, type TravelCatalog, type TravelLibrary } from '../../../packages/travel-kit/src/library.mjs';
import type { PlaceCard } from './types';
import { getIdentitySnapshot, subscribeIdentity } from './identity';
export { assetPresentation } from '../../../packages/travel-kit/src/library.mjs';
export type { TravelAsset, TravelLibrary, LibraryCard, Region };
export type FactualSource={title:string;url:string;publishedAt?:string|null;retrievedAt?:string|null;claim?:string;[key:string]:unknown};
type LocalCatalog=TravelCatalog & {transportDefaults?:Record<string,string>};

const BASE='/travel-assets', DB='mango-library-v1', STORE='catalog', LEGACY_KEY='local-overrides';
const accountKey=(userId:string)=>`account:${encodeURIComponent(userId)}:overrides`;
const legacyMarker=(userId:string)=>`account:${encodeURIComponent(userId)}:legacy-copied`;
const channelName=(userId:string)=>`mango-library-changed:${encodeURIComponent(userId)}`;
type Owner={userId:string;generation:number};
const blank=():LocalCatalog=>({schemaVersion:1,regions:[],assets:[],cards:[]});
const listeners=new Set<()=>void>();
let overrides=blank(),blocked=false,loading:Promise<void>|null=null,queue:Promise<unknown>=Promise.resolve();
let activeUser:string|null=null,authorized=false,generation=0,readVersion=0,watching=false;
let channel:BroadcastChannel|null=null;
function appCards(library:TravelLibrary):PlaceCard[]{return library.findCards().map(card=>({id:card.id,title:card.title||card.name,city:card.cityId,cityName:card.cityName,description:card.description,subtitle:card.tags.join(' · '),...(card.evidence?{evidence:card.evidence as PlaceCard['evidence']}:{})}));}
const seedLibrary=createTravelLibrary({assetBaseUrl:BASE});
const serverSnapshot={library:seedLibrary,cards:appCards(seedLibrary),ready:true,error:'',version:0,userId:null as string|null,writable:false,legacyAvailable:false};
let snapshot=serverSnapshot;
function publish(library:TravelLibrary,error='',privateReady=false,legacyAvailable=false){snapshot={library,cards:appCards(library),ready:true,error,version:snapshot.version+1,userId:authorized?activeUser:null,writable:authorized&&privateReady&&!blocked,legacyAvailable:authorized&&legacyAvailable};listeners.forEach(listener=>listener());}
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export function sourceUrl(value:unknown){try{const url=new URL(String(value||''));return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}}
export function factualSources(value:unknown):FactualSource[]{return Array.isArray(value)?value.filter(row=>record(row)&&typeof row.title==='string'&&sourceUrl(row.url)) as FactualSource[]:[];}
function assetUrl(value:unknown){if(typeof value!=='string'||!value)return false;if(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value))return true;if(value.startsWith('/travel-assets/')&&!value.includes('..'))return true;try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password;}catch{return false;}}
function checkedCatalog(value:unknown):LocalCatalog{
 if(!record(value)||value.schemaVersion!==1||!Array.isArray(value.regions)||!Array.isArray(value.assets)||!Array.isArray(value.cards))throw new Error('目录格式不正确，需要 schemaVersion 1 和地域、素材、卡片列表。');
 for(const rows of [value.regions,value.assets,value.cards]){const ids=new Set<string>();for(const row of rows){if(!record(row)||typeof row.id!=='string'||!row.id||ids.has(row.id))throw new Error('每个目录条目需要不重复的编号。');ids.add(row.id);}}
 const data=structuredClone(value) as unknown as LocalCatalog;
 for(const asset of data.assets){
  if(asset.path&&(typeof asset.path!=='string'||asset.path.startsWith('/')||asset.path.includes('..')))throw new Error('素材路径必须在内置 travel-assets 目录中。');
  if(asset.src&&!assetUrl(asset.src))throw new Error('图片只支持 PNG/JPEG/WebP 内嵌数据、内置图片路径或 HTTP(S) 地址。');
  if(asset.sprite&&(!Number.isInteger(asset.sprite.columns)||asset.sprite.columns<1||!Number.isInteger(asset.sprite.rows)||asset.sprite.rows<1||!Number.isInteger(asset.sprite.index)||asset.sprite.index<0||asset.sprite.index>=asset.sprite.columns*asset.sprite.rows))throw new Error('贴图切片位置无效。');
  for(const field of ['sourceUrl','licenseUrl'] as const){const link=asset.attribution?.[field];if(link&&!sourceUrl(link))throw new Error('素材出处和许可证链接需使用 HTTP(S) 地址。');}
 }
 for(const row of [...data.assets,...data.cards])if(row.factualSources!==undefined&&(!Array.isArray(row.factualSources)||row.factualSources.some(source=>!record(source)||typeof source.title!=='string'||!sourceUrl(source.url)||['claim','publishedAt','retrievedAt'].some(key=>source[key]!=null&&typeof source[key]!=='string'))))throw new Error('资料依据需要标题和有效的 HTTP(S) 链接。');
 for(const card of data.cards){if(!Array.isArray(card.aliases)||!card.aliases.every(v=>typeof v==='string')||!Array.isArray(card.tags)||!card.tags.every(v=>typeof v==='string'))throw new Error('景点别名和标签应为文字列表。');}
 if(data.transportDefaults&&(!record(data.transportDefaults)||Object.values(data.transportDefaults).some(value=>typeof value!=='string')))throw new Error('交通素材选择格式不正确。');
 return data;
}
function makeLibrary(data:LocalCatalog){
 const library=createTravelLibrary({assetBaseUrl:BASE});
 const pending=[...data.regions];
 while(pending.length){const at=pending.findIndex(row=>!row.parentId||library.regions().some(parent=>parent.id===row.parentId));if(at<0)throw new Error('地域缺少上级或包含循环关系。');library.registerRegion(pending.splice(at,1)[0]);}
 data.assets.forEach(asset=>library.registerAsset(asset));data.cards.forEach(card=>library.registerCard(card));
 library.findCards().forEach(card=>library.registerCard(card));
 for(const [mode,id] of Object.entries(data.transportDefaults||{})){const asset=library.getAsset(id);if(!asset||asset.category!=='transport'||asset.transportMode!==mode||asset.status!=='ready')throw new Error('选择的交通素材不属于该交通方式或尚未制作。');}
 return {...library,transport:(mode:Parameters<TravelLibrary['transport']>[0])=>{const selected=data.transportDefaults?.[mode];return selected?library.getAsset(selected):library.transport(mode);},resolveItem:(item:Parameters<TravelLibrary['resolveItem']>[0])=>{
   const selected=typeof item.assetId==='string'?library.getAsset(item.assetId):null;
   if(!['place','food'].includes(item.type)&&selected?.status==='ready'&&['activity','decoration'].includes(selected.category)&&(selected.generic||!selected.regionIds.length||library.findAssets({regionId:String(item.cityName||item.cityId||''),status:'ready'}).some(asset=>asset.id===selected.id)))return {card:null,asset:selected};
   return library.resolveItem(item);
 },exportCatalog:()=>({...library.exportCatalog(),transportDefaults:{...data.transportDefaults}})};

}
function database():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{if(!('indexedDB' in globalThis)){reject(new Error('当前浏览器无法使用本地素材存储。'));return;}const req=indexedDB.open(DB,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE);};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(new Error('本地素材库无法打开，请检查浏览器存储权限。'));req.onblocked=()=>reject(new Error('素材库正在更新，请关闭其他素材管理页面后重试。'));});}
// User records share a database, but never a record key or in-memory snapshot.
async function readAccount(userId:string){const db=await database();try{return await new Promise<{data:unknown;legacyAvailable:boolean}>((resolve,reject)=>{
 const tx=db.transaction(STORE,'readonly'),store=tx.objectStore(STORE),data=store.get(accountKey(userId)),legacy=store.count(LEGACY_KEY),marker=store.get(legacyMarker(userId));
 tx.oncomplete=()=>resolve({data:data.result,legacyAvailable:legacy.result>0&&!marker.result});
 tx.onerror=()=>reject(new Error('本地素材目录读取失败。'));tx.onabort=()=>reject(new Error('本地素材目录读取被中断。'));
 });}finally{db.close();}}
async function readLegacy(){const db=await database();try{return await new Promise<unknown>((resolve,reject)=>{const request=db.transaction(STORE,'readonly').objectStore(STORE).get(LEGACY_KEY);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(new Error('旧素材目录读取失败，原数据仍保留。'));});}finally{db.close();}}
async function updateStored(userId:string,update:(current:LocalCatalog)=>LocalCatalog,copyLegacy=false){const db=await database();try{return await new Promise<{data:LocalCatalog;library:TravelLibrary}>((resolve,reject)=>{
 const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),request=store.get(accountKey(userId));let result:{data:LocalCatalog;library:TravelLibrary},failure:Error|undefined;
 request.onsuccess=()=>{try{const current=request.result===undefined?blank():checkedCatalog(request.result),data=checkedCatalog(update(current)),library=makeLibrary(data);result={data,library};store.put(data,accountKey(userId));if(copyLegacy)store.put(true,legacyMarker(userId));}catch(e){failure=e as Error;tx.abort();}};
 tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(failure||new Error('素材未保存，浏览器空间可能不足。请导出备份后重试。'));tx.onabort=()=>reject(failure||new Error('素材保存被中断，原目录保持不变。'));
 });}finally{db.close();}}
function confirmedUser(){const identity=getIdentitySnapshot();return identity.ready&&identity.status==='authenticated'?identity.userId:null;}
function owns(owner:Owner){return authorized&&activeUser===owner.userId&&generation===owner.generation&&confirmedUser()===owner.userId;}
function requireCurrent(owner:Owner){if(!owns(owner))throw new Error('登录账户已变化或正在确认，请在当前账户重新操作。');}
async function reload(owner:Owner){const version=++readVersion;try{const stored=await readAccount(owner.userId);if(!owns(owner)||version!==readVersion)return;const next=stored.data===undefined?blank():checkedCatalog(stored.data),library=makeLibrary(next);overrides=next;blocked=false;publish(library,'',true,stored.legacyAvailable);}catch(error){if(!owns(owner)||version!==readVersion)return;blocked=true;publish(seedLibrary,(error as Error).message+' 原目录仍保留，本次不会覆盖。');}}
function syncIdentity(){
 const identity=getIdentitySnapshot(),user=identity.userId,allowed=!!confirmedUser();
 if(user===activeUser&&allowed===authorized)return;
 generation++;readVersion++;activeUser=user;authorized=allowed;overrides=blank();blocked=false;loading=null;channel?.close();channel=null;
 // Public cards remain usable during session checks. Private cards disappear synchronously.
 publish(seedLibrary);
 if(!allowed||!user)return;
 const owner={userId:user,generation};
 if(typeof BroadcastChannel!=='undefined'){try{channel=new BroadcastChannel(channelName(user));channel.onmessage=()=>{if(owns(owner))void reload(owner);};}catch{/* Account partitioning still works without cross-tab notifications. */}}
 loading=reload(owner);
}
function watchIdentity(){if(typeof window==='undefined')return;if(!watching){watching=true;subscribeIdentity(syncIdentity);}syncIdentity();}
function captureOwner():Owner{watchIdentity();const userId=confirmedUser();if(!userId)throw new Error('请先登录，再登记或导入自己的素材。');return{userId,generation};}
function notifyAccount(userId:string){if(typeof BroadcastChannel==='undefined')return;try{const signal=new BroadcastChannel(channelName(userId));signal.postMessage('changed');signal.close();}catch{/* Changes remain persisted in this account. */}}
export async function ensureTravelCatalog(){watchIdentity();await loading;}
export function getTravelLibrary(){return confirmedUser()===snapshot.userId?snapshot.library:seedLibrary;}
export function subscribeCatalog(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useTravelCatalog(){useEffect(()=>{void ensureTravelCatalog();},[]);return useSyncExternalStore(subscribeCatalog,()=>snapshot.userId&&confirmedUser()!==snapshot.userId?serverSnapshot:snapshot,()=>serverSnapshot);}
export function currentLibraryCard(card:PlaceCard){const local=confirmedUser()===snapshot.userId&&overrides.cards.some(row=>row.id===card.id)?snapshot.cards.find(row=>row.id===card.id):null;return local?{...card,...local,evidence:local.evidence||card.evidence}:card;}
export function cardPhoto(id:string){const library=getTravelLibrary(),card=library.getCard(id);return card?.assetId?library.getAsset(card.assetId):null;}
function mergeRows<T extends {id:string}>(a:T[],b:T[]){return [...new Map([...a,...b].map(row=>[row.id,row])).values()];}
async function change(update:(current:LocalCatalog)=>LocalCatalog,owner=captureOwner(),copyLegacy=false){
 const work=queue.then(async()=>{
  await ensureTravelCatalog();requireCurrent(owner);if(blocked)throw new Error(snapshot.error||'原目录尚未恢复，不能覆盖保存。');
  // The owner is captured before any await. An in-flight write can only commit to that account.
  const result=await updateStored(owner.userId,update,copyLegacy);notifyAccount(owner.userId);
  if(!owns(owner))return;
  readVersion++;overrides=result.data;publish(result.library,'',true,copyLegacy?false:snapshot.legacyAvailable);
 });queue=work.catch(()=>{});return work;
}
export function saveLibraryCard(card:LibraryCard){return change(current=>({...current,cards:mergeRows(current.cards,[card])}));}
export function saveLibraryAssetWithCard(asset:TravelAsset,card?:LibraryCard){return change(current=>({...current,assets:mergeRows(current.assets,[asset]),cards:card?mergeRows(current.cards,[{...card,assetId:asset.id}]):current.cards}));}
export function saveLibraryRegion(region:Region){return change(current=>({...current,regions:mergeRows(current.regions,[region])}));}
export function inspectCatalogImport(value:unknown){captureOwner();const data=checkedCatalog(value);makeLibrary({...data,regions:mergeRows(overrides.regions,data.regions),assets:mergeRows(overrides.assets,data.assets),cards:mergeRows(overrides.cards,data.cards)});const library=getTravelLibrary();return{data,cards:data.cards.length,assets:data.assets.length,regions:data.regions.length,conflicts:data.cards.filter(c=>library.getCard(c.id)).length+data.assets.filter(a=>library.getAsset(a.id)).length};}
export function importTravelCatalog(data:LocalCatalog){return change(current=>({schemaVersion:1,regions:mergeRows(current.regions,data.regions),assets:mergeRows(current.assets,data.assets),cards:mergeRows(current.cards,data.cards),transportDefaults:{...current.transportDefaults,...data.transportDefaults}}));}
export function chooseTransportAsset(asset:TravelAsset){if(!asset.transportMode)return Promise.reject(new Error('素材没有绑定交通方式。'));return change(current=>({...current,transportDefaults:{...current.transportDefaults,[asset.transportMode!]:asset.id}}));}
/** The legacy record stays untouched; ownership is asserted by the explicit UI action. */
export async function copyLegacyCatalogToAccount(){const owner=captureOwner();const value=await readLegacy();requireCurrent(owner);if(value===undefined)throw new Error('这台设备没有可导入的旧素材目录。');const data=checkedCatalog(value);await change(current=>({schemaVersion:1,regions:mergeRows(data.regions,current.regions),assets:mergeRows(data.assets,current.assets),cards:mergeRows(data.cards,current.cards),transportDefaults:{...data.transportDefaults,...current.transportDefaults}}),owner,true);}
export async function exportTravelCatalog(){
 const owner=captureOwner();await ensureTravelCatalog();requireCurrent(owner);if(blocked)throw new Error('本地目录无法读取，暂不能导出完整目录。'+snapshot.error);
 const stored=await readAccount(owner.userId);requireCurrent(owner);
 const latest=stored.data===undefined?blank():checkedCatalog(stored.data),library=makeLibrary(latest);readVersion++;overrides=latest;publish(library,'',true,stored.legacyAvailable);
 const data:LocalCatalog={...library.exportCatalog(),transportDefaults:structuredClone(latest.transportDefaults||{})};data.assets=data.assets.map(asset=>({...asset,src:library.getAsset(asset.id)?.src||null}));
 const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`ManGo-旅行素材库-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);return data;
}
export function verifyImageSource(src:string){if(!assetUrl(src))return Promise.reject(new Error('图片地址格式不支持。'));return new Promise<void>((resolve,reject)=>{const image=new Image(),timer=setTimeout(()=>{image.src='';reject(new Error('图片加载超时，请检查地址或导入本地图片。'));},10000);image.onload=()=>{clearTimeout(timer);resolve();};image.onerror=()=>{clearTimeout(timer);reject(new Error('图片无法读取，请更换地址或导入本地图片。'));};image.src=src;});}
export async function imageFileData(file:File){if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('请选择 PNG、JPEG 或 WebP 图片。');if(file.size>8*1024*1024)throw new Error('单张图片需小于 8 MB。');const bitmap=await createImageBitmap(file);bitmap.close();return await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('图片读取失败。'));reader.readAsDataURL(file);});}
