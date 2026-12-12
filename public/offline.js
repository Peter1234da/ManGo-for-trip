import { offlineSummary, renderOfflineContent } from '/offline-view.mjs';
(() => {
  'use strict';
  const DB='mango-offline-v1',STORE='trips-by-account',ACTIVE='mango-active-account-v1',SIGNAL='mango-account-change-v1';
  const status=document.getElementById('status'),list=document.getElementById('trips'),content=document.getElementById('document'),account=document.getElementById('account');
  let selected=new URLSearchParams(location.hash.slice(1)).get('trip')||'',records=[],ownerId=null,mode=null,generation=0,busy=false,accountChannel=null;
  const transactions=new Set();
  const storageId=(user,id)=>`${encodeURIComponent(user)}:${id}`;
  function element(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
  function dateText(value){const date=new Date(value);return Number.isNaN(date.getTime())?'未提供':date.toLocaleString('zh-CN');}
  function hintSignature(){const value=hint();return `${value.kind}:${value.userId||''}`;}
  function hint(){try{const raw=localStorage.getItem(ACTIVE);if(raw===null)return {kind:'unknown'};const value=JSON.parse(raw);if(value===null)return {kind:'signed-out'};if(typeof value?.userId==='string'&&value.userId&&Number.isFinite(Date.parse(value.confirmedAt)))return {kind:'account',...value};}catch{}return {kind:'unknown'};}
  function reset(){generation++;ownerId=null;mode=null;records=[];busy=false;list.replaceChildren();content.replaceChildren();account.replaceChildren();for(const tx of transactions){try{tx.abort();}catch{}}transactions.clear();return generation;}
  function valid(token,user,access=mode){const active=hint();return token===generation&&ownerId===user&&!!user&&mode===access&&active.kind!=='signed-out'&&(active.kind!=='account'||active.userId===user)&&(access!=='offline'||active.kind==='account');}
  function guard(token,user,access=mode){if(!valid(token,user,access))throw new Error('账户已变化，旧账户结果已忽略。');}
  function database(){return new Promise((resolve,reject)=>{const operation=indexedDB.open(DB,2);operation.onupgradeneeded=()=>{const db=operation.result;if(!db.objectStoreNames.contains('trips'))db.createObjectStore('trips',{keyPath:'id'});if(!db.objectStoreNames.contains(STORE)){const store=db.createObjectStore(STORE,{keyPath:'storageId'});store.createIndex('ownerId','ownerId');}};operation.onsuccess=()=>{const db=operation.result;db.onversionchange=()=>db.close();resolve(db);};operation.onerror=()=>reject(new Error('无法读取本地离线存储，请使用已下载的行程文件。'));operation.onblocked=()=>reject(new Error('离线存储正在更新，请关闭其他离线页面后重试。'));});}
  async function readOwned(token,user,access){const db=await database();try{guard(token,user,access);const rows=await new Promise((resolve,reject)=>{const request=db.transaction(STORE,'readonly').objectStore(STORE).index('ownerId').getAll(user);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(new Error('离线行程读取失败，请刷新重试。'));});guard(token,user,access);return rows.filter(row=>row.ownerId===user&&row.storageId===storageId(user,row.id));}finally{db.close();}}
  async function session(token){const identity=hintSignature();const response=await fetch('/api/session',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(6000)});if(token!==generation||hintSignature()!==identity)throw new Error('账户校验已更新。');if(response.status===401||response.status===403)return null;if(!response.ok)throw new Error('暂时无法联网确认账户。');const data=await response.json();if(token!==generation||hintSignature()!==identity)throw new Error('账户校验已更新。');if(!data||!('userId'in data)||(data.userId!==null&&(typeof data.userId!=='string'||!data.userId)))throw new Error('账户信息未能读取。');return data.userId;}
  function remember(user){
    const current=hint(),changed=user===null?current.kind!=='signed-out':current.kind!=='account'||current.userId!==user;
    if(!changed)return;
    const signal={type:user===null?'lock':'changed',at:Date.now()};
    try{localStorage.setItem(ACTIVE,user===null?'null':JSON.stringify({userId:user,confirmedAt:new Date().toISOString()}));localStorage.setItem(SIGNAL,JSON.stringify(signal));}catch{}
    accountChannel?.postMessage(signal);
  }
  function locked(message){status.textContent=message;const link=element('a','联网登录后查看','action');link.href='/login?return_to=/today';account.append(link);}
  async function loadOwned(token,user,access){guard(token,user,access);const rows=await readOwned(token,user,access);guard(token,user,access);records=rows.sort((a,b)=>String(b.savedAt).localeCompare(String(a.savedAt)));status.textContent=access==='online'?'已联网确认账号。这里显示的是保存在本机的行程。':'已用上次的账号离线打开。联网后刷新可重新验证。';render();if(access==='online')legacyEntry(token,user);}
  function offerOffline(token){if(token!==generation)return;const active=hint();if(active.kind==='signed-out'){locked('这个账号已退出，联网登录后才能查看。');return;}if(active.kind!=='account'){locked('这台设备还没有确认过账号，请先联网登录。');return;}status.textContent='暂时无法联网。请先确认这是你的账号。';account.append(element('p',`账号尾号 ${active.userId.slice(-6)} · 上次确认于 ${dateText(active.confirmedAt)}`,'muted'));const open=element('button','确认是我的账号，查看离线行程','action');open.type='button';open.onclick=async()=>{if(token!==generation||hint().kind!=='account'||hint().userId!==active.userId)return;ownerId=active.userId;mode='offline';account.replaceChildren();try{await loadOwned(token,ownerId,'offline');}catch(error){if(token===generation){reset();status.textContent=error.message;}}};account.append(open,element('p','只会打开这个账号已保存的本机副本。查看离线行程不会登录账号。','muted'));}
  async function initialize(){const token=reset();const active=hint();if(active.kind==='signed-out'){locked('这个账号已退出，联网登录后才能查看。');return;}if(!navigator.onLine){offerOffline(token);return;}status.textContent='正在确认账号…';try{const user=await session(token);if(token!==generation)return;if(hint().kind==='signed-out'){reset();locked('此设备已退出账户，请重新登录。');return;}if(!user){remember(null);reset();locked('请联网登录，查看这个账号在本机保存的行程。');return;}remember(user);ownerId=user;mode='online';await loadOwned(token,user,'online');}catch{if(token!==generation)return;offerOffline(token);}}
  async function confirmOnline(token,user){guard(token,user,'online');const confirmed=await session(token);guard(token,user,'online');if(confirmed!==user){remember(confirmed);reset();void initialize();throw new Error('登录账户已变化，未执行旧账户操作。');}}
  async function remove(trip,token,user,access){const db=await database();try{guard(token,user,access);await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');transactions.add(tx);tx.objectStore(STORE).delete(storageId(user,trip.id));tx.oncomplete=()=>{transactions.delete(tx);resolve();};tx.onerror=tx.onabort=()=>{transactions.delete(tx);reject(new Error('这份离线副本没有清除，请重试。'));};});guard(token,user,access);}finally{db.close();}}
  function render(){
    const token=generation,user=ownerId,access=mode;if(!valid(token,user,access))return;
    list.replaceChildren();content.replaceChildren();
    if(!records.length){content.append(element('p','这个账号还没有离线行程。联网后打开当天的安排，点“离线保存”，就能在这里查看。','empty'));return;}
    if(!records.some(record=>record.id===selected))selected=records[0].id;
    if(records.length>1) for(const record of records){const button=element('button',record.title,'chip');button.type='button';button.setAttribute('aria-current',String(record.id===selected));button.onclick=()=>{if(!valid(token,user,access))return;selected=record.id;history.replaceState(null,'',`#trip=${encodeURIComponent(selected)}`);render();};list.append(button);}
    const trip=records.find(record=>record.id===selected),head=element('section',undefined,'trip-header');
    head.append(element('h2',trip.title),element('p',`${trip.cityName} · ${trip.dayCount} 天 · 第 ${trip.revision} 版`),element('p',`离线保存于 ${dateText(trip.savedAt)}`,'muted'));
    if(trip.startDate)head.append(element('p',`${trip.startDate} 出发`,'muted'));
    const tools=element('div',undefined,'tools'),print=element('button','打印 / 存为 PDF','action'),clear=element('button','清除本机副本','action danger');
    print.type=clear.type='button';print.onclick=()=>{if(valid(token,user,access))window.print();};
    clear.onclick=async()=>{if(busy||!valid(token,user,access)||!window.confirm(`清除“${trip.title}”在当前账户的离线副本？已保存行程和下载的文件都会保留。`))return;busy=true;clear.disabled=true;try{if(access==='online')await confirmOnline(token,user);await remove(trip,token,user,access);guard(token,user,access);records=records.filter(record=>record.id!==trip.id);status.textContent='已清除当前账户的这份离线副本，已保存行程未改变。';render();}catch(error){if(token===generation)status.textContent=error.message;}finally{if(token===generation){busy=false;clear.disabled=false;}}};
    const details=element('details',undefined,'copy-info');
    const partial=trip.routesMissing||trip.items?.some(item=>item.imageNote);
    details.append(element('summary',partial?'部分图片或路线未保存':'查看离线图片和路线详情'),element('p',offlineSummary(trip),'muted'));
    tools.append(print,clear);
    head.append(details,tools);
    content.append(head);
    const body=element('div');body.innerHTML=renderOfflineContent(trip);content.append(body);
  }
  async function readLegacy(token,user){const db=await database();try{guard(token,user,'online');const rows=await new Promise((resolve,reject)=>{const request=db.transaction('trips','readonly').objectStore('trips').getAll();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(new Error('旧版副本暂时无法读取。'));});guard(token,user,'online');return rows.filter(row=>!row.ownerId&&typeof row.id==='string');}finally{db.close();}}
  async function copyLegacy(ids,token,user){const db=await database();try{guard(token,user,'online');return await new Promise((resolve,reject)=>{const tx=db.transaction(['trips',STORE],'readwrite');transactions.add(tx);let copied=0,skipped=0;for(const id of ids){const request=tx.objectStore('trips').get(id);request.onsuccess=()=>{if(!valid(token,user,'online')){tx.abort();return;}const original=request.result;if(!original||original.ownerId){skipped++;return;}const key=storageId(user,id),existing=tx.objectStore(STORE).get(key);existing.onsuccess=()=>{if(!valid(token,user,'online')){tx.abort();return;}if(existing.result){skipped++;return;}tx.objectStore(STORE).add({...original,ownerId:user,storageId:key});copied++;};} }
    tx.oncomplete=()=>{transactions.delete(tx);resolve({copied,skipped});};tx.onerror=tx.onabort=()=>{transactions.delete(tx);reject(new Error('认领没有完成，原副本全部保留。'));};});}finally{db.close();}}
  function legacyEntry(token,user){
    if(!valid(token,user,'online'))return;
    const panel=element('details',undefined,'route-block');panel.append(element('summary','认领旧版未归属副本'),element('p','旧版数据没有账户归属，默认不会展示。仅确认它们属于自己后查看并逐份选择；认领只复制，不删除原件、不覆盖当前账户已有副本。','muted'));
    const label=element('label'),consent=document.createElement('input');consent.type='checkbox';label.append(consent,document.createTextNode(' 我确认本机旧版副本属于自己，并承担逐份核对归属。'));
    const show=element('button','查看待认领副本','action');show.type='button';show.disabled=true;consent.onchange=()=>{show.disabled=!consent.checked;};panel.append(label,show);account.append(panel);
    show.onclick=async()=>{if(!consent.checked||!valid(token,user,'online'))return;show.disabled=true;try{await confirmOnline(token,user);const legacy=await readLegacy(token,user);guard(token,user,'online');const choices=element('div'),chosen=new Set();if(!legacy.length){choices.append(element('p','没有待认领的旧版副本。','muted'));}for(const record of legacy){const row=element('label'),check=document.createElement('input');check.type='checkbox';check.onchange=()=>{if(check.checked)chosen.add(record.id);else chosen.delete(record.id);copy.disabled=!chosen.size;};row.style.display='block';row.append(check,document.createTextNode(` ${record.title} · ${dateText(record.savedAt)}`));choices.append(row);}const copy=element('button','复制所选副本到当前账户','action');copy.type='button';copy.disabled=true;copy.onclick=async()=>{if(!chosen.size||!valid(token,user,'online'))return;copy.disabled=true;try{await confirmOnline(token,user);const result=await copyLegacy([...chosen],token,user);guard(token,user,'online');account.replaceChildren();await loadOwned(token,user,'online');guard(token,user,'online');status.textContent=`已复制 ${result.copied} 份，跳过 ${result.skipped} 份已有或不可认领副本。旧版原件保留。`;}catch(error){if(token===generation)status.textContent=error.message;}finally{if(token===generation)copy.disabled=!chosen.size;}};choices.append(copy);panel.replaceChildren(element('summary','认领旧版未归属副本'),choices);}catch(error){if(token===generation){status.textContent=error.message;show.disabled=false;}}};
  }
  const changed=()=>{void initialize();};
  window.addEventListener('hashchange',()=>{selected=new URLSearchParams(location.hash.slice(1)).get('trip')||'';if(valid(generation,ownerId,mode))render();});
  window.addEventListener('storage',event=>{if(event.key===SIGNAL){try{if(JSON.parse(event.newValue||'null')?.type==='lock'){remember(null);reset();locked('账户已退出，请联网登录后再查看。');return;}}catch{}}if(event.key===null||event.key===ACTIVE||event.key===SIGNAL)changed();});
  window.addEventListener('focus',changed);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')changed();});
  window.addEventListener('online',changed);window.addEventListener('offline',changed);
  try{accountChannel=new BroadcastChannel(SIGNAL);accountChannel.onmessage=event=>{if(event.data?.type==='lock'){remember(null);reset();locked('账户已退出，请联网登录后再查看。');}else changed();};}catch{}
  void initialize();
})();
