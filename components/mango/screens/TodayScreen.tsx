"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Composer, EmptyState, Icon, IconButton, MangoBot, NavLink, Screen, ScreenBody, ScreenDock, TopBar } from "@/components/mango";
import { useTravel } from "@/components/mango/travel/TravelProvider";
import { saveOfflineTrip, refreshOfflineReader } from "@/components/mango/travel/offline";
import { getIdentitySnapshot, useIdentity } from "@/components/mango/travel/identity";
import { navigationForItem } from "@/components/mango/travel/navigation";
import type { Trip, TripItem, ChatImage } from "@/components/mango/travel/types";
import { itemTime } from "@/components/mango/travel/time";
import { completedTripItemIds, emptyTripProgress, readTripProgress, saveTripProgress, tripProgressKey, updateTripProgress, type TripProgress } from "@/components/mango/travel/trip-progress";

type Forecast = { date: string; minC: number | null; maxC: number | null; chanceOfRain: number | null; desc: string };
type Weather = { status: string; city?: string; error?: string; note?: string; queriedAt?: string; current?: { tempC: number | null; desc: string }; days?: Forecast[]; sources?: {title: string; url: string}[] };
function localDate() { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`; }
function calendarDate(value: unknown) { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null; const stamp = Date.parse(`${value}T00:00:00Z`); return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === value ? stamp : null; }
function startOf(trip: Trip | null) { return calendarDate(trip?.startDate) ?? calendarDate(trip?.departureDate) ?? calendarDate(trip?.date); }

export function TodayScreen() {
  const {state, request, send, chatHref} = useTravel(), router = useRouter(), api = useRef(request); api.current = request;
  const trip = state.trip, start = startOf(trip), [day,setDay] = useState(0), [today,setToday] = useState("");
  const [completion,setCompletion] = useState<{key:string; record:TripProgress; ready:boolean}>({key:"",record:emptyTripProgress(),ready:false});
  const [weather,setWeather] = useState<Weather|null>(null), [weatherBusy,setWeatherBusy] = useState(false), [weatherError,setWeatherError] = useState(""), [weatherRefresh,setWeatherRefresh] = useState(0);
  const [error,setError] = useState(""), [delay,setDelay] = useState("30"), [asking,setAsking] = useState(false);
  const [offlineSaving,setOfflineSaving] = useState(false), [offlineMessage,setOfflineMessage] = useState("");
  const identity=useIdentity(), ownerId=identity.ready&&identity.status==='authenticated'?identity.userId:null;
  const key = ownerId&&trip?.id ? tripProgressKey(ownerId,trip.id) : "";
  const viewKey = key ? `${key}:${trip?.revision || 0}` : "", activeView=useRef(viewKey);activeView.current=viewKey;
  const activeKey=useRef(key);activeKey.current=key;
  const currentAccount=()=>{if(getIdentitySnapshot().status!=='authenticated'||getIdentitySnapshot().userId!==ownerId||activeKey.current!==key)return false;try{const active=localStorage.getItem('mango-active-account-v1');if(active!==null&&JSON.parse(active)?.userId!==ownerId)return false;}catch{}return true;};
  const progressEnabled = !!key && completion.key === key && completion.ready;
  const done = progressEnabled && trip ? completedTripItemIds(completion.record,trip) : [];
  useEffect(()=>{void refreshOfflineReader();},[]);
  useEffect(() => { const update=()=>setToday(localDate()); update(); const timer=setInterval(update,60000); return()=>clearInterval(timer); },[]);
  useEffect(() => { if (!trip) return; const difference=start === null || !today ? -1 : Math.floor((Date.parse(`${today}T00:00:00Z`)-start)/86400000); setDay(difference >= 0 && difference < trip.dayCount ? difference : 0); },[trip?.id,trip?.dayCount,start,today]);
  useEffect(() => {
    setOfflineMessage("");setOfflineSaving(false);setError("");
    if(!key||!trip||!ownerId||!currentAccount()){setCompletion({key:"",record:emptyTripProgress(),ready:false});return;}
    try{
      const loaded=readTripProgress(ownerId,trip);
      setCompletion({key,record:loaded.record,ready:true});
      if(loaded.pendingWrite)try{saveTripProgress(ownerId,trip,loaded.record);}catch{setError("完成记录暂时无法保存。");}
    }catch{setCompletion({key,record:emptyTripProgress(),ready:false});setError("完成记录暂时无法读取。");}
  },[key,trip,ownerId]);
  const items = trip?.items.filter(item=>item.day===day).slice().sort((a,b)=>a.period-b.period)||[];
  const next = items.find(item=>!done.includes(item.id));
  const city = next?.cityName || next?.location?.city || items.find(item=>item.cityName||item.location?.city)?.cityName || items.find(item=>item.location?.city)?.location?.city || trip?.cityName || "";
  const date = start === null ? "" : new Date(start+day*86400000).toISOString().slice(0,10), isToday = !!date && date === today;
  useEffect(() => { if (!state.ready || !city) return; let active=true; const controller=new AbortController(); setWeather(null); setWeatherError(""); setWeatherBusy(true);
    api.current<Weather>(`/api/weather?city=${encodeURIComponent(city)}`, {signal:controller.signal}).then(data=>{if(active)setWeather(data);},e=>{if(active)setWeatherError(e.message);}).finally(()=>{if(active)setWeatherBusy(false);});
    return()=>{active=false;controller.abort();};
  },[state.ready,city,weatherRefresh]);
  const forecast = weather?.days?.find(value=>value.date===date), navigation = next ? navigationForItem(trip,next) : null;
  function toggle(item: TripItem) {
    if(!progressEnabled||!trip||!ownerId||!currentAccount())return;
    let previous:TripProgress;
    try{previous=readTripProgress(ownerId,trip).record;}catch{setError("完成记录暂时无法读取，本次未覆盖原记录。");return;}
    const record=updateTripProgress(previous,trip,item,!done.includes(item.id));
    setCompletion({key,record,ready:true});
    try{saveTripProgress(ownerId,trip,record);}catch{setError("这次标记暂时无法保存。");}
  }
  async function ask(text: string, images: ChatImage[] = []) { if (state.saving) return; setAsking(true); setError(""); const reply=send(text,images); router.push(chatHref()); try {await reply;} catch(e){setError((e as Error).message);} finally{setAsking(false);} }
  async function saveOffline() { if (!trip || !key || !currentAccount() || offlineSaving) return; const operationKey=viewKey; setOfflineSaving(true); setOfflineMessage("");
    try { const result=await saveOfflineTrip(trip); if(activeView.current!==operationKey||!currentAccount())return; setOfflineMessage(result.offlineReady ? "已保存，没网的时候也能打开。" : "已保存到本机，但这个浏览器暂时不能离线打开。"); }
    catch(e) {if(activeView.current===operationKey)setOfflineMessage((e as Error).message);} finally {if(activeView.current===operationKey)setOfflineSaving(false);}
  }
  const disabled = asking || state.busy || state.role === "viewer";
  const finished = items.filter(item=>done.includes(item.id)).length;
  const delayMinutes = Number(delay), delayValid = Number.isFinite(delayMinutes) && delayMinutes > 0 && delayMinutes <= 1440;
  const visited = items.filter(item=>done.includes(item.id)).map(item=>item.name);
  return (
    <Screen name="today">
      <TopBar lead={<IconButton label="返回首页" icon="back" href="/"/>} trail={<NavLink className="mg-pill-link mg-press" href="/trip">行程画布</NavLink>}/>
      {!trip ? <EmptyState fill title="旅途中的安排" hint={state.draft ? "先确认并保存行程，再记录旅途进度。" : "打开一份已保存的行程，查看每天的安排。"} action={<Button variant="primary" href={state.draft?"/trip":"/trips"}>{state.draft?"查看草稿":"选择行程"}</Button>}/> : <>
        <ScreenBody>
          <div className="mg-today__head"><div><p className="mg-lede">{city} · 第 {day+1} 天{date?` · ${date}`:""}</p><h1 className="mg-h1">{isToday?"今天":"这一天"}</h1></div><MangoBot static state="happy" size={60}/></div>
          <div className="mg-chip-row">{Array.from({length:trip.dayCount},(_,index)=><button key={index} type="button" className="mg-chip mg-press" aria-pressed={day===index} onClick={()=>setDay(index)}>第 {index+1} 天</button>)}</div>
          {state.draft && <p className="mg-note" style={{marginBottom:12}}>还有调整没保存，这里显示的是保存过的行程。</p>}
          <div className="mg-card mg-card--warm mg-today__next">
            <div style={{display:"flex",flexDirection:"column",gap:4}}><span className="mg-today__next-label">{next?`下一站 · ${itemTime(next)}`:"这一天"}</span><span className="mg-today__next-name">{next?.name || (items.length?"今天的安排都完成啦":"这一天没有安排")}</span>{next?.location?.address && <span className="mg-today__next-sub">{next.location.address}</span>}</div>
            {next && <div className="mg-today__row">{navigation&&<a className="mg-btn mg-btn--primary mg-press" href={navigation.url} target="_blank" rel="noopener noreferrer">{navigation.label}</a>}<Button disabled={!progressEnabled} onClick={()=>toggle(next)} style={{background:"var(--mg-surface)"}}>完成了</Button></div>}
            {next&&navigation?.note&&<span className="mg-today__next-label">{navigation.note}</span>}
          </div>
          <div className="mg-card mg-card--quiet mg-today__weather"><div>
            <b>{city} · {forecast?`${forecast.date} 天气`:"近期天气"}</b>
            {weatherBusy?<p role="status">正在查询天气…</p>:weatherError || weather?.status!=="ok"?<p>{weatherError || weather?.error || weather?.note || "天气待查询"}</p>:<p>{forecast?`${forecast.desc} · ${forecast.minC??"未知"}–${forecast.maxC??"未知"}℃${forecast.chanceOfRain===null?"":` · 降水概率 ${forecast.chanceOfRain}%`}`:`当前 ${weather.current?.desc || "天气待核实"} · ${weather.current?.tempC??"未知"}℃`}{!forecast && date && <><br/>这一天的预报还没出来。</>}</p>}
          </div><IconButton label="刷新天气" icon="refresh" variant="plain" aria-disabled={weatherBusy} onClick={()=>{if(!weatherBusy)setWeatherRefresh(value=>value+1);}}/></div>
          <div className="mg-section-label" style={{paddingLeft:0}}>{isToday?"今天":"这一天"}的安排 · {finished}/{items.length} 已完成</div>
          <div className="mg-today__list">{items.map((item,index)=>{const isDone=done.includes(item.id);return <button key={item.id} type="button" className="mg-today__item mg-press" disabled={!progressEnabled} aria-pressed={isDone} aria-label={`${isDone?"取消完成":"标记完成"}：${item.name}`} onClick={()=>toggle(item)}><span className="mg-today__tick">{isDone?<Icon name="check" size={14}/>:index+1}</span><span>{item.name}</span><time>{itemTime(item)}</time></button>;})}</div>
          <div className="mg-today__tools">
            <div className="mg-today__row"><Button variant="soft" disabled={disabled} onClick={()=>void ask(`第 ${day+1} 天要下雨，帮我换成室内的安排，其他天不变。`)}>下雨了，换个安排</Button></div>
            <label className="mg-today__delay">晚点到<input className="mg-field mg-field--small" aria-label="大概晚到几分钟" type="number" inputMode="numeric" min="1" max="1440" value={delay} onChange={e=>setDelay(e.target.value)}/>分钟<Button variant="soft" disabled={disabled || !delayValid} onClick={()=>void ask(`第 ${day+1} 天${next?`去${next.name}`:""}我会晚到 ${delayMinutes} 分钟，帮我顺一下后面的安排。${visited.length?`已经去过：${visited.join("、")}。`:""}`)}>顺一下后面</Button></label>
            {asking && <p className="mg-note" role="status">团团正在想办法…</p>}{error && <p className="mg-note mg-note--danger" role="alert">{error}</p>}
            <div className="mg-today__row">
              <Button disabled={offlineSaving||!key} onClick={()=>void saveOffline()}>{offlineSaving?"正在保存…":"离线保存"}</Button>
              <a className="mg-btn mg-press" href={`/offline.html#trip=${encodeURIComponent(trip.id || "")}`}>打开离线版</a>
            </div>
            <p className="mg-note">{offlineMessage || "没网的时候也能看行程。"}</p>
          </div>
        </ScreenBody>
        <ScreenDock>{state.role === "viewer" ? <p className="mg-note">当前为只读行程，可以查看和记录自己的完成进度。</p>:<Composer disabled={state.saving} onSend={(text,images)=>void ask(`关于第 ${day+1} 天：${text}`,images)}/>}</ScreenDock>
      </>}
    </Screen>
  );
}
