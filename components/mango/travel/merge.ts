import { createTripEditor, connectionId, connectionSignature, type TripDocument, type TripItem as EditorItem, type Connection } from './CanvasKit';
import type { Trip, TripItem } from './types';

const record = (value:unknown):value is Record<string,unknown> => !!value && typeof value==='object' && !Array.isArray(value);
const equal = (a:unknown,b:unknown):boolean => {
  if(a===b)return true;
  if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((value,index)=>equal(value,b[index]));
  if(!record(a)||!record(b))return false;
  return [...new Set([...Object.keys(a),...Object.keys(b)])].every(key=>equal(a[key],b[key]));
};
const slot=(item:TripItem)=>`${item.day}:${item.period}`;
type Placed={item:TripItem;area:'trip'|'stash'};
const inventory=(trip:Trip)=>new Map<string,Placed>([
  ...trip.items.map(item=>[item.id,{item,area:'trip'}] as [string,Placed]),
  ...(trip.extras?.stash||[]).map(item=>[item.id,{item,area:'stash'}] as [string,Placed]),
]);
const position=(value:Placed|undefined)=>value&&({area:value.area,day:value.item.day,period:value.item.period});
const sequence=(trip:Trip,area:Placed['area'],group?:string)=>(area==='stash'?trip.extras?.stash||[]:trip.items).filter(item=>group===undefined||slot(item)===group).map(item=>item.id);

/** A relative-order edit counts as an edit when the other author deleted the card. */
function reordered(id:string,before:Trip,after:Trip,placed:Placed){
  const group=placed.area==='trip'?slot(placed.item):undefined;
  const b=sequence(before,placed.area,group),a=sequence(after,placed.area,group),bi=b.indexOf(id),ai=a.indexOf(id);
  if(bi<0||ai<0)return false;
  return b.some((other,index)=>other!==id&&a.includes(other)&&(index<bi)!==(a.indexOf(other)<ai));
}

export type MergeChoice='mine'|'remote';
/** Merge only real conflicts according to choice. Derived route receipts are never spliced together. */
export function mergeTripChanges(base:Trip,local:Trip,remote:Trip,choice?:MergeChoice):{trip:Trip;conflicts:string[]} {
  const conflicts:string[]=[];
  const pick=(before:unknown,mine:unknown,theirs:unknown,label:string):unknown=>{
    if(equal(mine,before))return theirs;
    if(equal(theirs,before)||equal(mine,theirs))return mine;
    conflicts.push(label);return choice==='remote'?theirs:mine;
  };
  const fields=(before:Record<string,unknown>,mine:Record<string,unknown>,theirs:Record<string,unknown>,label:string,omit:string[]=[]):Record<string,unknown>=>{
    const result:Record<string,unknown>={};
    for(const key of new Set([...Object.keys(before),...Object.keys(mine),...Object.keys(theirs)])){
      if(omit.includes(key))continue;
      const b=before[key],l=mine[key],r=theirs[key],name=`${label} · ${key}`;
      // Keep a verified POI and a facts/sources evidence bundle internally consistent.
      // Timing and custom metadata objects can merge their independent fields.
      const value=!['location','evidence'].includes(key)&&record(l)&&record(r)&&(b===undefined||record(b))
        ? fields(record(b)?b:{},l,r,name) : pick(b,l,r,name);
      if(value!==undefined)result[key]=value;
    }
    return result;
  };

  /** Pairwise order constraints preserve compatible independent reorders. */
  const mergeOrder=(ids:string[],b:string[],l:string[],r:string[],label:string):string[]=>{
    const ranks=[b,l,r].map(order=>new Map(order.map((id,index)=>[id,index])));
    const relation=(rank:Map<string,number>,a:string,z:string)=>rank.has(a)&&rank.has(z)?rank.get(a)!<rank.get(z)!:undefined;
    const graph=new Map(ids.map(id=>[id,new Set<string>()]));
    for(let a=0;a<ids.length;a++)for(let z=a+1;z<ids.length;z++){
      const left=ids[a],right=ids[z],before=relation(ranks[0],left,right);
      // Absence caused by another day/stash does not mean an ordering deletion.
      const mine=relation(ranks[1],left,right)??before,theirs=relation(ranks[2],left,right)??before;
      const first=pick(before,mine,theirs,label) as boolean|undefined;
      if(first!==undefined)graph.get(first?left:right)!.add(first?right:left);
    }
    // Conflicting moves can form a cycle even when no single pair conflicts.
    // Resolve only each cyclic component, keeping independent changes elsewhere.
    let next=0;const indices=new Map<string,number>(),low=new Map<string,number>(),stack:string[]=[],onStack=new Set<string>(),cycles:string[][]=[];
    const visit=(id:string)=>{
      indices.set(id,next);low.set(id,next++);stack.push(id);onStack.add(id);
      for(const target of graph.get(id)!){
        if(!indices.has(target)){visit(target);low.set(id,Math.min(low.get(id)!,low.get(target)!));}
        else if(onStack.has(target))low.set(id,Math.min(low.get(id)!,indices.get(target)!));
      }
      if(low.get(id)===indices.get(id)){
        const component:string[]=[];let member:string;
        do{member=stack.pop()!;onStack.delete(member);component.push(member);}while(member!==id);
        if(component.length>1)cycles.push(component);
      }
    };
    ids.forEach(id=>{if(!indices.has(id))visit(id);});
    const preferred=[...new Set([...(choice==='remote'?r:l),...(choice==='remote'?l:r),...b,...ids])];
    const rank=new Map(preferred.map((id,index)=>[id,index]));
    for(const cycle of cycles){
      conflicts.push(label);const members=new Set(cycle),ordered=cycle.sort((a,z)=>rank.get(a)!-rank.get(z)!);
      for(const id of cycle)for(const target of graph.get(id)!)if(members.has(target))graph.get(id)!.delete(target);
      for(let i=1;i<ordered.length;i++)graph.get(ordered[i-1])!.add(ordered[i]);
    }
    const degree=new Map(ids.map(id=>[id,0]));for(const targets of graph.values())for(const id of targets)degree.set(id,degree.get(id)!+1);
    const available=ids.filter(id=>degree.get(id)===0),result:string[]=[];
    while(available.length){
      available.sort((a,z)=>rank.get(a)!-rank.get(z)!);const id=available.shift()!;result.push(id);
      for(const target of graph.get(id)!){degree.set(target,degree.get(target)!-1);if(degree.get(target)===0)available.push(target);}
    }
    return result;
  };

  const baseCards=inventory(base),localCards=inventory(local),remoteCards=inventory(remote),merged:TripItem[]=[],stash:TripItem[]=[];
  for(const id of new Set([...remoteCards.keys(),...localCards.keys(),...baseCards.keys()])){
    const b=baseCards.get(id),l=localCards.get(id),r=remoteCards.get(id);let card:Placed|undefined;
    if(l&&r){
      // Day, period and active/stash membership describe one complete drop target.
      const placed=pick(position(b),position(l),position(r),`${l.item.name} · 安排位置`) as NonNullable<ReturnType<typeof position>>;
      card={item:{...fields(b?.item||{},l.item,r.item,l.item.name,['day','period']),day:placed.day,period:placed.period} as TripItem,area:placed.area};
    }else{
      const survivor=l||r;
      if(b&&survivor&&equal(b,survivor)&&reordered(id,base,l?local:remote,survivor)){
        conflicts.push(`${survivor.item.name} · 删除与顺序修改`);card=choice==='remote'?r:l;
      }else card=pick(b,l,r,`${(l||r||b)!.item.name} · 删除或修改`) as Placed|undefined;
    }
    if(card)(card.area==='stash'?stash:merged).push(card.item);
  }
  const items:TripItem[]=[];
  const groups=[...new Set(merged.map(slot))].sort((a,b)=>{const [ad,ap]=a.split(':').map(Number),[bd,bp]=b.split(':').map(Number);return ad-bd||ap-bp;});
  for(const group of groups){
    const members=merged.filter(item=>slot(item)===group),byId=new Map(members.map(item=>[item.id,item]));
    const ids=mergeOrder([...byId.keys()],sequence(base,'trip',group),sequence(local,'trip',group),sequence(remote,'trip',group),`第 ${+group.split(':')[0]+1} 天 · 卡片顺序`);
    items.push(...ids.map(id=>byId.get(id)!));
  }
  const stashById=new Map(stash.map(item=>[item.id,item]));
  const stashOrder=mergeOrder([...stashById.keys()],sequence(base,'stash'),sequence(local,'stash'),sequence(remote,'stash'),'待选区 · 卡片顺序');
  const orderedStash=stashOrder.map(id=>stashById.get(id)!);
  const meta=fields(base,local,remote,'行程',['items','id','revision','createdAt','updatedAt','extras']) as Pick<Trip,'title'|'city'|'cityName'|'dayCount'> & Record<string,unknown>;
  const extraFields=fields(base.extras||{},local.extras||{},remote.extras||{},'扩展信息',['schemaVersion','stash','connections']);
  const identity=Object.fromEntries(['id','revision','createdAt','updatedAt'].filter(key=>Object.hasOwn(remote,key)).map(key=>[key,remote[key]]));
  const trip:Trip={...meta,...identity,items,extras:{...extraFields,schemaVersion:1,stash:orderedStash,connections:[]}};
  const requiredDays=Math.max(1,...items.map(item=>item.day+1));
  if(trip.dayCount<requiredDays){conflicts.push('天数与保留的安排不一致');trip.dayCount=requiredDays;}

  const legs=(value:Trip)=>new Map((value.extras?.connections||[]).map(value=>{const leg=value as Connection;return [connectionId(leg.fromId,leg.toId),leg];}));
  const baseLegs=legs(base),localLegs=legs(local),remoteLegs=legs(remote);
  const connections:Connection[]=items.slice(1).map((to,index)=>{
    const from=items[index],id=connectionId(from.id,to.id),b=baseLegs.get(id),l=localLegs.get(id),r=remoteLegs.get(id);
    // Mode is user intent. Signature/status/coordinates/duration are a single
    // provider receipt, automatically invalidated by dates and endpoint edits.
    const previous=b?.mode||'unknown';
    const mode=pick(previous,l?.mode??previous,r?.mode??previous,`${from.name} → ${to.name} · 交通方式`) as Connection['mode'];
    const signature=connectionSignature(trip as TripDocument,from as EditorItem,to as EditorItem,mode);
    const candidates=[l,r,b].filter((leg):leg is Connection=>!!leg&&leg.mode===mode);
    const receipt=candidates.filter(leg=>mode!=='unknown'&&leg.signature===signature&&leg.status==='ready'&&Number.isFinite(leg.durationMinutes)&&leg.durationMinutes!==null&&leg.durationMinutes>=0&&typeof leg.source==='string'&&!!leg.source.trim()&&typeof leg.queriedAt==='string'&&Number.isFinite(Date.parse(leg.queriedAt)))
      .sort((a,b)=>Date.parse(b.queriedAt!)-Date.parse(a.queriedAt!))[0];
    return {...(receipt||{}),id,fromId:from.id,toId:to.id,kind:from.day===to.day?'travel':'overnight',mode,signature,
      durationMinutes:receipt?.durationMinutes??null,status:receipt?'ready':mode!=='unknown'&&candidates.some(leg=>leg.status==='ready'||leg.status==='stale')?'stale':'missing'};
  });
  const snapshot=createTripEditor(trip as TripDocument,{stash:orderedStash as EditorItem[],connections}).snapshot();
  return {trip:{...structuredClone(snapshot.trip),extras:{...structuredClone(extraFields),schemaVersion:1,stash:structuredClone(snapshot.stash),connections:structuredClone(snapshot.connections)}} as Trip,conflicts:[...new Set(conflicts)]};
}
