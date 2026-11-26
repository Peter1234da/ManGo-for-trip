import photos from '@/lib/mango/photo-manifest.json';
import { createTripEditor, type TripDocument, type TripItem as EditorItem, type Connection } from './CanvasKit';
import { LEGACY_DEFAULT_SETTINGS, legacySettings, readLegacyPreferences } from './preferences';
import type { Message, PlaceCard, TravelEvent, TravelState, Trip, TripItem } from './types';

// Same city/photo identities as theatre.js; these are migration fallbacks only.
const legacyCards = [
 {id:'zhuhai',city:'zhuhai',cityName:'珠海',title:'香炉湾的海风',label:'珠海 · 香炉湾',subtitle:'傍晚散步，走累了就坐坐',description:'睡醒了再出门。沿海走一小段，看浪、吹风，想吃东西了再往街里逛。',imageKey:'zhuhai'},
 {id:'zhaoqing',city:'zhaoqing',cityName:'肇庆',title:'星湖边的慢日子',label:'肇庆 · 星湖',subtitle:'沿着湖边走，不必绕完一圈',description:'找一段喜欢的湖边绿道慢慢走。看到树荫就歇一歇，走多少都算数。',imageKey:'zhaoqing'},
 {id:'huizhou',city:'huizhou',cityName:'惠州',title:'西湖边坐一下午',label:'惠州 · 西湖',subtitle:'看一会儿湖，再找点好吃的',description:'不用绕完一圈。挑一段树荫下的湖边路，走累了就坐坐，晚饭等饿了再想。',imageKey:'huizhou'},
 {id:'yangshuo',city:'yangshuo',cityName:'阳朔',title:'把下午留给山水',label:'阳朔 · 遇龙河',subtitle:'沿着河边慢慢走，山就在眼前',description:'先不急着坐竹筏。找一段河边小路，看看山、看看水，今天走到哪儿都行。',imageKey:'yangshuo'},
 {id:'beihai',city:'beihai',cityName:'北海',title:'银滩上，什么也不赶',label:'北海 · 银滩',subtitle:'等太阳温柔一点，再去海边',description:'白天先好好歇着。等太阳没那么晒了，再到沙滩踩踩水，今天就这一件事。',imageKey:'beihai'},
 ...photos.map(photo=>({id:photo.id,city:photo.id,cityName:photo.city,title:photo.name,label:`${photo.city} · ${photo.name}`,subtitle:'慢慢走，想停就停',description:photo.note,imageKey:photo.id})),
] satisfies (PlaceCard & {label:string})[];
const fallbackCards=new Map(legacyCards.map(card=>[card.id,card]));
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
function invalid():never{throw new Error('旧版数据格式暂不兼容，原始数据已保留，尚未写入新工作区。');}
function list(value:unknown):unknown[]{if(value==null)return [];if(!Array.isArray(value))return invalid();return value;}
function upgradePlan(value:unknown):TripItem[]|null{
 if(value==null)return null;
 const items=list(value);if(!items.every(object))return invalid();
 const hasDays=items.every(item=>typeof item.day==='number');
 return items.map((item,index)=>{
  if(typeof item.name!=='string'||!item.name.trim()||typeof item.time!=='string'||!['arrive','place','rest','leave','wake','food'].includes(String(item.type)))return invalid();
  if(item.id!==undefined&&(typeof item.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(item.id)))return invalid();
  return {...item,id:typeof item.id==='string'&&item.id?item.id:`legacy-${index}`,day:hasDays?Number(item.day):index,
   period:hasDays&&typeof item.period==='number'?item.period:/傍晚|晚上/.test(item.time)?2:1,
   time:hasDays?item.time:item.time.replace(/^(上午|下午|傍晚|晚上)\s*·\s*/,''),
  } as TripItem;
 }).sort((a,b)=>a.day-b.day||a.period-b.period);
}
function card(value:unknown,id:string):PlaceCard{
 if(!object(value)||typeof value.title!=='string'||typeof value.cityName!=='string')return invalid();
 return {...value,id:typeof value.id==='string'?value.id:id,city:typeof value.city==='string'?value.city:value.cityName} as PlaceCard;
}

// Copy old state into the new workspace. No old storage key is removed or changed.
export function restoreLegacy(url:URL):Partial<TravelState>|null{
 const tripId=url.searchParams.get('trip'),chat=url.searchParams.get('chat');
 const suffix=tripId?`shared-draft-v1:${tripId}`:chat?`chat-v1:${chat}`:url.searchParams.get('plan')==='yunnan'?'yunnan-workspace-v1':'map-preview-v1';
 const source=['mango-','atrip-','yu-'].map(prefix=>localStorage.getItem(prefix+suffix)).find(value=>value!==null);
 if(source===undefined)return null;
 const payload:unknown=JSON.parse(source);
 if(!object(payload)||!object(payload.privateContent))return invalid();
 const old=payload.privateContent;if(![5,6,7,8,9].includes(Number(old.version)))return invalid();
 const legacy=Number(old.version)<9,ref=object(old.tripRef)?old.tripRef:{},pending=object(old.pending)?old.pending:{};
 const baseItems=upgradePlan(old.plan),draftItems=upgradePlan(pending.items??old.proposed);
 const city=String(old.city||'zhuhai'),cityName=String(old.cityName||fallbackCards.get(city)?.cityName||old.city||'珠海');
 const fallback={title:String(ref.title||old.title||`${cityName}旅行`),city,cityName,dayCount:legacy?Math.max(4,...(baseItems||[]).map(item=>item.day+1)):old.dayCount};
 const normalize=(items:TripItem[]|null,value:unknown):Trip|null=>{
  if(!items)return null;
  const meta=object(value)?value:fallback;
  const destination=String(meta.cityName||fallback.cityName),dayCount=Math.max(1,Number(meta.dayCount)||1,...items.map(item=>item.day+1));
  if(!Number.isInteger(dayCount)||dayCount>21||items.some(item=>!Number.isInteger(item.day)||item.day<0||!Number.isInteger(item.period)||item.period<0||item.period>2))return invalid();
  const result={...meta,title:String(meta.title||`${destination}旅行`),city:String(meta.city||fallback.city),cityName:destination,dayCount,items} as Trip;
  const snapshot=createTripEditor(result as TripDocument,{stash:(result.extras?.stash||[]) as EditorItem[],connections:(result.extras?.connections||[]) as Connection[]}).snapshot();
  return {...result,items:structuredClone(snapshot.trip.items) as TripItem[],extras:{...result.extras,schemaVersion:1,stash:structuredClone(snapshot.stash) as TripItem[],connections:structuredClone(snapshot.connections) as unknown[]}};
 };
 const base=normalize(baseItems,old.planMeta),draft=normalize(draftItems,pending.meta);
 const catalog=new Map<string,PlaceCard>();
 if(old.cardCatalog!==undefined&&!object(old.cardCatalog))return invalid();
 for(const [id,value] of Object.entries(object(old.cardCatalog)?old.cardCatalog:{}))catalog.set(id,card(value,id));
 const resolve=(value:unknown):PlaceCard=>{
  if(typeof value!=='string')return invalid();
  const result=catalog.get(value)||fallbackCards.get(value);if(!result)return invalid();return structuredClone(result);
 };
 const previousMessages=list(old.messages);if(!previousMessages.every(object))return invalid();
 const lastPlaces=legacy?previousMessages.findLast(message=>message.type==='places'):undefined;
 const messages:Message[]=previousMessages.map(message=>{
  if(typeof message.text!=='string'||!['user','agent','system'].includes(String(message.role)))return invalid();
  const ids=message===lastPlaces?legacyCards.map(card=>card.id):list(message.cardIds);
  const cards=ids.length?ids.map(resolve):list(message.cards).map((value,index)=>card(value,`legacy-card-${index}`));
  return {...message,id:typeof message.id==='string'&&message.id?message.id:crypto.randomUUID(),role:message.role as Message['role'],text:message.text,
   ...(legacy?{legacy:true}:{}),...(message.status==='pending'?{status:'cancelled' as const}:{}),...(cards.length?{cards}:{}),
  } as Message;
 });
 const selected=legacy?(old.selected?{city,cityName}:null):object(old.selectedDestination)?old.selectedDestination:null;
 const legacyHistory=list(old.history).filter(Boolean).map(value=>{const document=legacy?normalize(upgradePlan(value),fallback):object(value)?normalize(upgradePlan(value.items),value):invalid();if(!document)return invalid();return document;});
 const restoreDestination=object(pending.restoreDestination)?{city:String(pending.restoreDestination.city||city),cityName:String(pending.restoreDestination.cityName||cityName)}:null;
 const events=list(old.events);if(!events.every(event=>typeof event==='string'||(object(event)&&typeof event.text==='string')))return invalid();
 return {
  legacyMigrationVersion:2,legacyHistory,draftRestoreDestination:restoreDestination,
  trip:base?{...base,...(typeof ref.id==='string'?{id:ref.id,revision:typeof ref.revision==='number'?ref.revision:undefined}:{})}:null,draft,
  messages,cards:(legacy?(lastPlaces?legacyCards.map(card=>card.id):[]):list(old.cardIds)).map(resolve),favorites:list(old.saved).map(resolve),
  composerDraft:typeof old.draft==='string'?old.draft:'',selectedDestination:selected?{city:String(selected.city||city),cityName:String(selected.cityName||cityName)}:null,
  events:structuredClone(events) as TravelEvent[],suggestions:list(old.suggestions).map(value=>{if(typeof value!=='string')return invalid();return value;}),
  tripPreferences:object(old.tripPreferences)?old.tripPreferences as Record<string,boolean>:{},role:['owner','editor','viewer'].includes(String(ref.role))?ref.role as TravelState['role']:'owner',
  settings:{...LEGACY_DEFAULT_SETTINGS,...legacySettings(old,true),...readLegacyPreferences().settings},
 };
}

// Repair only fields the earlier adapter never stored. Existing user edits win.
export function supplementLegacyWorkspace(saved:Partial<TravelState>,legacy:Partial<TravelState>):Partial<TravelState>{
 const result={...saved};
 const fields=['composerDraft','selectedDestination','events','legacyHistory','draftRestoreDestination','settings','favorites','cards','suggestions','tripPreferences'] as const;
 for(const key of fields)if(!Object.hasOwn(saved,key)&&Object.hasOwn(legacy,key))Object.assign(result,{[key]:legacy[key]});
 if(!Object.hasOwn(saved,'messages'))result.messages=legacy.messages;
 else {
  const messages=new Map((legacy.messages||[]).map(message=>[message.id,message]));
  result.messages=saved.messages?.map(message=>{
   const previous=messages.get(message.id);if(!previous)return message;
   return {...message,...(!Object.hasOwn(message,'cards')&&previous.cards?{cards:previous.cards}:{}),...(!Object.hasOwn(message,'evidence')&&previous.evidence?{evidence:previous.evidence}:{}),...(!Object.hasOwn(message,'legacy')&&previous.legacy?{legacy:true}:{})};
  });
 }
 // Unmatched old messages may have been deliberately removed. Do not reinsert.
 result.legacyMigrationVersion=2;
 return result;
}
