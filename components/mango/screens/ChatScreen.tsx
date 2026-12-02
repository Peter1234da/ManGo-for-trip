"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { BotAvatar, Button, Composer, IconButton, MangoBot, MessageBubble, MoreMenuButton, NavLink, Notice, Screen, ScreenDock, TopBar } from '@/components/mango';
import { HotelFinder, StayPicks } from '../HotelFinder';
import { DatesCard } from '../DatesCard';
import { Icon } from '../Icon';
import { UserAvatar } from '@/components/mango/UserAvatar';
import { useTravel } from '../travel/TravelProvider';
import { cardPhoto, useTravelCatalog } from '../travel/catalog';
import type { ChatIntent, Trip } from '../travel/types';
import { ConflictPanel } from '../travel/ConflictPanel';
import { RecommendationShelf } from '../travel/RecommendationShelf';
import { EvidenceView } from '../travel/EvidenceView';
import { ChatImages } from '../ChatImages';
import { AssistantReply } from '../AssistantReply';
import { PlanningActivity } from '../PlanningActivity';
import { ResearchActivity } from '../ResearchActivity';
import { exitConversation, hasConversationContent } from '../travel/conversation-exit';
import { shouldShowHomeWelcome } from '../travel/home-chat-route';
import { LocateError, locateCity } from '../travel/locate';
import { TripTags } from '../travel/TripTags';
import { tagFacts, type TagOption } from '../travel/trip-tags';

const stageLabels:Record<string,string>={connect:'正在连接团团…',vision:'正在查看图片、辨认景点…',model:'正在理解这次需求…',organize:'正在整理查询结果和安排…',reply:'正在整理回复…',draft:'正在检查行程草稿…',repair:'正在核对结果…',cards:'正在查找景点素材…',places:'正在定位地点…',knowledge:'正在检索旅行资料…',search:'正在查询公开信息…',weather:'正在查询天气…',budget:'正在核算费用…','knowledge-save':'正在保存公开资料…'};
const completedLabels:Record<string,string>={cards:'景点素材查询',places:'地点查询',knowledge:'旅行资料查询',search:'公开信息查询',weather:'天气查询',budget:'费用核算'};
function stageLabel(stage:string){
 const [name,outcome]=stage.split(':');
 if(outcome&&completedLabels[name])return completedLabels[name]+({complete:'已返回，正在继续整理…',empty:'未找到匹配资料，正在继续处理…',partial:'有部分结果，缺失项仍待核实…',unavailable:'暂未完成，正在继续处理…'}[outcome]||'正在处理…');
 return stageLabels[stage]||'正在处理你的需求…';
}

/** The trip in chat: one big card, no buttons on it; tapping it opens the canvas. */
function TripPreview({trip,saved,href}:{trip:Trip;saved:boolean|null;href:string}){
 const {library}=useTravelCatalog();
 // Only this trip's own photos, never another city's.
 const photos=useMemo(()=>[...new Set(trip.items.flatMap(item=>{if(typeof item.photoUrl==='string')return [item.photoUrl];try{const asset=library.resolveItem(item as never).asset;return asset?.kind==='photo'&&asset.src?[asset.src]:[];}catch{return [];}}))].slice(0,3),[trip,library]);
 const days=Math.min(3,trip.dayCount);
 return <NavLink href={href} className="mg-trip-preview mg-press" aria-label={`打开行程画布：${trip.title}`}>
  <div className={`mg-trip-preview__photos mg-trip-preview__photos--${photos.length}`}>{photos.length?photos.map(src=><img key={src} src={src} alt="" draggable={false}/>):<Icon name="map" size={28}/>}{saved!==null&&<span className={`mg-trip-preview__badge${saved?' is-saved':''}`}>{saved?'已保存':'还没保存'}</span>}</div>
  <div className="mg-trip-preview__body">
   <h2>{trip.title}</h2><p className="mg-trip-preview__meta">{trip.dayCount} 天 · {trip.items.length} 站</p>
   {Array.from({length:days},(_,day)=>{const names=trip.items.filter(i=>i.day===day).map(item=>item.name),city=trip.items.find(i=>i.day===day&&i.cityName)?.cityName;return <div key={day} className="mg-trip-preview__day"><div className="mg-trip-preview__dayn">第 {day+1} 天{city&&<small>{city}</small>}</div><div className="mg-trip-preview__line">{names.length?names.map((name,i)=><span key={i}>{name}</span>):<em>留点空白</em>}</div>{names.length>0&&<span className="mg-trip-preview__count">{names.length} 站</span>}</div>;})}
   {trip.dayCount>3&&<p className="mg-trip-preview__more">还有 {trip.dayCount-3} 天</p>}
  </div>
  <p className="mg-trip-preview__open">点开在画布里看看、改改<span aria-hidden="true">›</span></p>
 </NavLink>;
}

type HomeMode='explore'|'stay';
/** 首页两种模式：标题第二行的关键词换成芒果色（从左往右扫过去）；推荐写成团团认得出的说法（Staycation 的都带「住一晚」）。 */
const HOME_MODES:Record<HomeMode,{label:string;lines:[string,string];mark:string;placeholder:string;examples:string[]}>={
 explore:{label:'探索旅行',lines:['想去哪儿','逛逛？'],mark:'逛逛',placeholder:'去哪、玩几天、和谁去',
  examples:['云南 5 天不赶路路线','周末去南京看演唱会顺便逛两天','带爸妈去桂林慢慢玩 4 天']},
 stay:{label:'Staycation',lines:['这回去哪','歇着？'],mark:'歇着',placeholder:'城市、预算、想怎么歇',
  examples:['上海周末住一晚好酒店，想看江景、泡澡','江浙沪 2 小时车程，找家安静的温泉酒店住一晚','杭州预算 1500，住一晚好酒店']},
};
/** The mode switch in the top bar. Until it is tapped the thumb is only outlined (自动), then it fills in. */
function HomeModeSwitch({mode,manual,onPick}:{mode:HomeMode;manual:boolean;onPick:(mode:HomeMode)=>void}){
 return <div className={`mg-home-mode${manual?'':' is-auto'}`} data-mode={mode} role="radiogroup" aria-label="这次想怎么玩">
  <span className="mg-home-mode__thumb" aria-hidden="true"/>
  {(Object.keys(HOME_MODES) as HomeMode[]).map(key=><button key={key} type="button" role="radio" aria-checked={mode===key} className="mg-press" onClick={()=>onPick(key)}>{HOME_MODES[key].label}</button>)}
 </div>;
}
/** Welcome view shown inside the chat area while the conversation is empty: one big question and a row of examples. */
function HomeWelcome({mode,onAsk,onFindHotels}:{mode:HomeMode;onAsk:(text:string)=>void;onFindHotels:()=>void}){
 const spec=HOME_MODES[mode],[before,after]=spec.lines[1].split(spec.mark);
 return <div className="mg-home__welcome" data-mode={mode}>
  <h1 key={mode} className="mg-home__poster">{spec.lines[0]}<br/>{before}<mark className="mg-home__mark">{spec.mark}</mark>{after}</h1>
  <div key={`${mode}-examples`} className="mg-home__examples" role="group" aria-label="可以这样说">
   {mode==='stay'&&<button type="button" className="mg-home__example mg-home__example--go mg-press" style={{'--i':0} as CSSProperties} onClick={onFindHotels}>帮我挑几家好酒店</button>}
   {spec.examples.map((text,i)=><button key={text} type="button" className="mg-home__example mg-press" style={{'--i':i+(mode==='stay'?1:0)} as CSSProperties} onClick={()=>onAsk(text)}>{text}</button>)}
  </div>
 </div>;
}

/** "就这样吧，帮我确认保存" and the like: the user is confirming the draft on screen, which only the page can do. */
const SAVE_REQUEST=/^(?:(?:好[的吧]?|行|可以|没问题|就这样[吧]?|那就这样[吧]?|定了)[，,。!！\s]*)*(?:那就|麻烦)?(?:帮我|给我)?(?:确认)?(?:并|一下)?(?:保存|存)(?:吧|一下|下来|好|这个行程|行程)?[。!！~～\s]*$/;
export function ChatScreen({editing=false}:{editing?:boolean}){
 const travel=useTravel(),{state}=travel,router=useRouter(),pathname=usePathname(),tail=useRef<HTMLDivElement>(null),thread=useRef<HTMLDivElement>(null),[query,setQuery]=useState(''),[find,setFind]=useState(false);
 const [searchState,setSearchState]=useState(()=>({pathname,search:typeof window==='undefined'?'':window.location.search}));
 if(searchState.pathname!==pathname&&typeof window!=='undefined')setSearchState({pathname,search:window.location.search});
 const trip=state.draft||state.trip;
 const canvasHref=state.trip?.id?`/trip?trip=${encodeURIComponent(state.trip.id)}`:'/trip';
 // 这段对话的规划模式：没点过开关时是「自动」（默认探索旅行），点过就按点的来；随消息发给团团，团团纠偏后按它返回的更新。
 const homeMode=state.tripMode||{mode:'explore' as const,manual:false},[findingHotels,setFindingHotels]=useState(false);
 const isWelcome=shouldShowHomeWelcome({editing,role:state.role,search:searchState.search,messageCount:state.messages.length,hasDraft:Boolean(state.draft),hasTrip:Boolean(state.trip)});
 // 先不保存 hides the two replies until the next message; 保存这个行程 leaves a short line under the card.
 const [skippedAt,setSkippedAt]=useState(-1),[savedAt,setSavedAt]=useState(-1);
 const saveTrip=async()=>{try{await travel.saveDraft();setSavedAt(state.messages.length);}catch{/* the error shows in the thread */}};
 // 用我的位置: locating, or why it did not work (shown as a quiet line until the next reply).
 const [locating,setLocating]=useState(false),[locateNote,setLocateNote]=useState('');
 const shareLocation=async()=>{
  if(locating)return;setLocating(true);setLocateNote('');
  try{const city=await locateCity();act(travel.send(`我从${city}出发`));if(typeof window!=='undefined')setSearchState({pathname,search:window.location.search});}
  catch(error){setLocateNote(error instanceof LocateError?error.message:'暂时定位不到，直接告诉团团从哪出发就好。');}
  finally{setLocating(false);}
 };
 const savedOnExit=useRef(false),latestExit=useRef({state,save:()=>travel.saveConversation({notifyOnFailure:true})});
 useEffect(()=>{latestExit.current={state,save:()=>travel.saveConversation({notifyOnFailure:true})};});
 useEffect(()=>{
  const onPop=()=>{
   if(typeof window!=='undefined')setSearchState({pathname:window.location.pathname,search:window.location.search});
   if(savedOnExit.current)return;
   savedOnExit.current=true;
   if(hasConversationContent(latestExit.current.state))latestExit.current.save();
  };
  window.addEventListener('popstate',onPop);
  return()=>window.removeEventListener('popstate',onPop);
 },[]);
 const saveCurrentIfNeeded=()=>{if(hasConversationContent(state))travel.saveConversation({notifyOnFailure:true});};
 const requestExit=(action:()=>void)=>{
  savedOnExit.current=true;
  travel.clearError();
  exitConversation(state,()=>travel.saveConversation({notifyOnFailure:true}),action);
 };
 const startNew=(intent?:ChatIntent)=>{
  if(isWelcome&&!intent&&!hasConversationContent(state)){
   if(typeof window!=='undefined'&&window.location.search){history.replaceState(history.state,'','/');setSearchState({pathname,search:''});router.replace('/');}
   return;
  }
  requestExit(()=>{
   const href=travel.newConversation(intent);
   savedOnExit.current=false;
   if(!href)return;
   setQuery('');setFind(false);setSkippedAt(-1);setSavedAt(-1);
   const nextSearch=new URL(href,window.location.origin).search;
   if(window.location.pathname==='/')history.replaceState(history.state,'',href);
   setSearchState({pathname:window.location.pathname,search:nextSearch});
   router.replace(href);
  });
 };
 const followReply=useRef(true);
 const send=(text:string,images:Parameters<typeof travel.send>[1]=[])=>{followReply.current=true;if(isWelcome&&thread.current)thread.current.scrollTop=0;if(state.draft&&!images?.length&&!state.busy&&SAVE_REQUEST.test(text.trim())){void saveTrip();return;}act(travel.send(text,images));if(typeof window!=='undefined')setSearchState({pathname,search:window.location.search});};
 // The thread runs under the head (title, tags, find) and the dock (composer or read-only note), which frost
 // what scrolls behind them. Their real heights become --chat-head / --chat-foot, so the first and last
 // messages, and scrollIntoView, always stop clear of them as tags come and go or the composer grows.
 const head=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const top=head.current,screen=top?.closest<HTMLElement>('.mg-screen'),foot=screen?.querySelector<HTMLElement>(':scope > .mg-page__dock');
  if(!top||!screen)return;
  const measure=()=>{screen.style.setProperty('--chat-head',`${top.offsetHeight}px`);if(foot)screen.style.setProperty('--chat-foot',`${foot.offsetHeight}px`);};
  measure();
  const observer=new ResizeObserver(measure);observer.observe(top);if(foot)observer.observe(foot);
  return ()=>observer.disconnect();
 },[]);
 const activeRun=state.messages.findLast(message=>message.status==='pending')?.activity;
 useLayoutEffect(()=>{if(!isWelcome&&followReply.current)tail.current?.scrollIntoView({block:'nearest',behavior:'instant'});},[isWelcome,state.messages.length,state.busy,state.replyReveal?.visibleEnd,activeRun?.steps,state.stage]);
 const act=(work:Promise<unknown>)=>{void work.catch(()=>{});};
 // A tag pick is a sentence the user would have typed: it goes to 团团, who updates the profile and the draft.
 const pickTag=(option:TagOption)=>{
  if(option.selected)return;
  if(option.locate){void shareLocation();return;}
  if(option.prefill){travel.setComposerDraft(option.prefill);requestAnimationFrame(()=>{const field=document.querySelector<HTMLTextAreaElement>('.mg-composer__input');if(field){field.focus();field.setSelectionRange(field.value.length,field.value.length);}});return;}
  if(option.choice)travel.setTripTagChoice(option.choice.key,option.choice.value);
  if(option.send){followReply.current=true;act(travel.send(option.send));if(typeof window!=='undefined')setSearchState({pathname,search:window.location.search});}
 };
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
 // With a trip on screen, saving is the page's own button (or already done); a chip asking the model to save would only get an apology.
 const suggestions=state.draft||state.trip?state.suggestions.filter(s=>!/保存/.test(s)):state.suggestions;
 // The top bar keeps one button: everything else, starting a new chat and 发现 included, lives in this menu.
 const menuItems=[
  {label:'新建对话',icon:'plus' as const,onSelect:()=>startNew()},
  {label:'发现',icon:'spark' as const,onSelect:()=>requestExit(()=>router.push('/discover'))},
  ...(!isWelcome?[{label:find?'收起查找':'查找聊天',icon:'search' as const,onSelect:()=>setFind(!find)}]:[]),
  {label:'对话记录',icon:'clock' as const,onSelect:()=>requestExit(()=>router.push('/chats'))},
  {label:'我的行程',icon:'map' as const,onSelect:()=>requestExit(()=>router.push('/trips'))},
  {label:'分享',icon:'share' as const,href:'/share',onSelect:saveCurrentIfNeeded},
 ];
 return <Screen name={editing?'chatedit':'chat'} className={`mg-chat-overlay${state.role==='viewer'?' is-readonly':''}${isWelcome?' is-welcome':''}`}>
  <div ref={head} className="mg-chat-head">
   <TopBar
    lead={editing
     ?<IconButton label="回到首页" icon="back" onClick={()=>requestExit(()=>router.push('/'))}/>
     :<NavLink href="/me" className="mg-home__me mg-press" aria-label="个人主页" onClick={saveCurrentIfNeeded}><UserAvatar avatar={travel.account?.avatar} size={40}/></NavLink>}
    title={isWelcome?<HomeModeSwitch mode={homeMode.mode} manual={homeMode.manual} onPick={mode=>travel.setTripMode({mode,manual:true})}/>:<div className="mg-title-pill"><BotAvatar size={28}/>ManGo</div>}
    trail={<MoreMenuButton items={menuItems}/>}/>
   {!isWelcome&&<TripTags facts={tagFacts(state.tripBrief,trip,state.tripTagChoices)} today={today} hasPlan={!!trip} readOnly={state.role==='viewer'} disabled={state.busy||state.saving||!!state.loadingTrip} onPick={pickTag}/>}
   {!isWelcome&&find&&<div style={{flex:'none',padding:'8px 16px 0'}}><input className="mg-field" type="search" autoFocus aria-label="查找聊天" placeholder="输入关键词" value={query} onChange={e=>setQuery(e.target.value)}/></div>}
  </div>
  <div ref={thread} className="mg-thread" role={isWelcome?undefined:'log'} aria-label={isWelcome?'首页':'旅行对话'} aria-live={isWelcome?undefined:'polite'} aria-relevant={isWelcome?undefined:'additions text'} aria-busy={!!state.replyReveal} onScroll={event=>{const node=event.currentTarget;followReply.current=node.scrollHeight-node.scrollTop-node.clientHeight<80;}}>
   {isWelcome?<HomeWelcome mode={homeMode.mode} onAsk={text=>send(text,[])} onFindHotels={()=>setFindingHotels(true)}/>:<>
    {!state.messages.length&&<><MangoBot static size={54}/><MessageBubble from="bot">{editing||trip?'说说想改哪里，我会保留其他安排。':'想在哪座城市住一晚好酒店？想走远一点，也可以说去哪、玩几天。'}</MessageBubble></>}
    {state.messages.filter(m=>!query||m.text.includes(query)).map(m=><div key={m.id} style={{display:'flex',flexDirection:'column',gap:10,alignItems:m.role==='user'?'flex-end':'flex-start'}}>
     {m.role==='user'&&!!m.images?.length&&<ChatImages images={m.images}/>}
     {m.role==='agent'&&<MangoBot static size={36}/>}
     <>{m.role==='system'?<Notice>{m.text}</Notice>:m.role==='agent'?<AssistantReply text={m.text} visibleEnd={state.replyReveal?.messageId===m.id?state.replyReveal.visibleEnd:undefined}/>:<MessageBubble from="user" style={{whiteSpace:'pre-wrap'}}>{m.text}</MessageBubble>}</>
     {m.activity&&<ResearchActivity key={`${m.id}-${m.activity.startedAt}`} run={m.activity} active={state.busy&&!state.replyReveal&&m.status==='pending'} label={stageLabel(state.stage)} stage={state.stage} signalAt={travel.activitySignalAt} offline={state.offline} reduced={state.settings.reduced}/>}
     {m.role==='user'&&(m.status==='failed'||m.status==='cancelled')&&<button type="button" className={`mg-send-note${m.status==='failed'?' is-failed':''}`} disabled={state.busy} onClick={()=>act(travel.retry(m.id))}>{m.status==='failed'?`${(m===state.messages.at(-1)&&state.error)||'发送失败'} · 重试`:'已停止 · 重新发送'}</button>}
     {m.role==='agent'&&m.status==='cancelled'&&<span className="mg-lede">回复已停止</span>}
     {m.status!=='cancelled'&&<>{state.replyReveal?.messageId!==m.id&&<EvidenceView evidence={m.evidence}/>} {m.cards?.length?<RecommendationShelf cards={m.cards}/>:null}
      {m.stayPicks?.length&&state.replyReveal?.messageId!==m.id?<StayPicks picks={m.stayPicks} city={m.stayPicks[0].city||state.tripBrief?.destination||''} disabled={state.busy} onPlan={hotel=>act(travel.chooseStayHotel({...hotel,city:hotel.city||state.tripBrief?.destination||''},`就住「${hotel.name}」，帮我排这趟 Staycation。`))}/>:null}
      {m.form&&m===state.messages.at(-1)&&state.replyReveal?.messageId!==m.id?(m.form.kind==='stay-dates'
        ?<DatesCard mode="stay" date={m.form.checkIn} count={m.form.nights||1} disabled={state.busy} onPick={text=>act(travel.send(text))}/>
        :<DatesCard mode="trip" date={m.form.startDate} count={m.form.dayCount||5} disabled={state.busy} onPick={text=>act(travel.send(text))}/>):null}</>}
    </div>)}
    {state.busy&&!state.replyReveal&&!activeRun&&<PlanningActivity label={stageLabel(state.stage)} stage={state.stage} reduced={state.settings.reduced}/>}
    {trip&&<TripPreview trip={trip} saved={state.role==='viewer'?null:!state.draft} href={canvasHref}/>}
    {trip&&state.draft&&state.role!=='viewer'&&!state.busy&&skippedAt!==state.messages.length&&<div className="mg-reply-options mg-trip-replies" role="group" aria-label="要不要保存这个行程"><button className="mg-chip mg-reply-option mg-press" onClick={()=>setSkippedAt(state.messages.length)}>先不保存</button><button className="mg-chip mg-reply-option mg-reply-option--main mg-press" disabled={state.saving||state.offline} onClick={()=>{void saveTrip();}}>{state.saving?'保存中…':'保存这个行程'}</button></div>}
    {trip&&state.draft&&skippedAt===state.messages.length&&<p className="mg-trip-note">好，先不存。草稿会留在这段对话里，想改点上面的卡片就行。</p>}
    {trip&&!state.draft&&savedAt===state.messages.length&&<p className="mg-trip-note">存好了，以后在“我的行程”里也能找到它。</p>}
    <ConflictPanel/>
    {state.syncError&&<Notice>{state.syncError}<Button variant="soft" disabled={state.syncing} onClick={()=>act(travel.retrySync())}>{state.syncing?'同步中…':'重新同步'}</Button></Notice>}
    {(suggestions.length>0||state.askLocation)&&!state.busy&&<div className="mg-reply-options">{state.askLocation&&<button className="mg-chip mg-reply-option mg-reply-option--locate mg-press" disabled={locating} onClick={()=>{void shareLocation();}}><Icon name="pin" size={14}/>{locating?'正在定位…':'用我的位置'}</button>}{suggestions.map(s=><button key={s} className="mg-chip mg-reply-option mg-press" title={s} onClick={()=>act(travel.send(s))}>{s}</button>)}</div>}
    {locateNote&&state.askLocation&&!state.busy&&<p role="status" className="mg-send-note">{locateNote}</p>}
    {state.offline&&<Notice>现在没有网络，联网后可以继续聊和保存。</Notice>}
    {state.error&&state.messages.at(-1)?.status!=='failed'&&<p role="alert" className="mg-send-note is-failed">{state.error}</p>}
    <div ref={tail}/>
   </>}
  </div>
  <ScreenDock>{state.role==='viewer'?<Notice>只读行程 · 可以查看，不能修改</Notice>:<Composer pet petGear={isWelcome?homeMode.mode:undefined} placeholder={isWelcome?HOME_MODES[homeMode.mode].placeholder:undefined} disabled={state.saving} onNewConversation={startNew} onSend={send}/>}</ScreenDock>
  {findingHotels&&<HotelFinder onAsk={(text,choice)=>choice?act(travel.chooseStayHotel(choice,text)):send(text,[])} onClose={()=>setFindingHotels(false)}/>}
 </Screen>;
}
