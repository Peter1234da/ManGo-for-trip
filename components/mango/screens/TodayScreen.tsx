"use client";

import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { temperatureRange } from "@/lib/mango/temperature.mjs";
import { Button, Composer, EmptyState, Icon, IconButton, MangoBot, NavLink, Screen, ScreenBody, ScreenDock, TopBar } from "@/components/mango";
import { useTravel } from "@/components/mango/travel/TravelProvider";
import { saveOfflineTrip, refreshOfflineReader } from "@/components/mango/travel/offline";
import { getIdentitySnapshot, useIdentity } from "@/components/mango/travel/identity";
import { navigationForItem } from "@/components/mango/travel/navigation";
import type { Trip, TripItem, ChatImage } from "@/components/mango/travel/types";
import { itemTime, tripTimes } from "@/components/mango/travel/time";
import { completedTripItemIds, readTripProgress, saveTripProgress, updateTripProgress, type TripProgress } from "@/components/mango/travel/trip-progress";

type Forecast = { date: string; minC: number | null; maxC: number | null; chanceOfRain: number | null; desc: string };
type Weather = { status: string; city?: string; error?: string; note?: string; queriedAt?: string; current?: { tempC: number | null; desc: string }; days?: Forecast[]; sources?: {title: string; url: string}[] };
function localDate() { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`; }
function calendarDate(value: unknown) { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null; const stamp = Date.parse(`${value}T00:00:00Z`); return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === value ? stamp : null; }
function startOf(trip: Trip | null) { return calendarDate(trip?.startDate) ?? calendarDate(trip?.departureDate) ?? calendarDate(trip?.date); }

function watchDate(notify: () => void) {
  const timer = window.setInterval(notify, 60000);
  document.addEventListener('visibilitychange', notify);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', notify); };
}
function ownsProgress(ownerId: string | null) {
  const identity = getIdentitySnapshot();
  if (!ownerId || identity.status !== 'authenticated' || identity.userId !== ownerId) return false;
  try {
    const active = localStorage.getItem('mango-active-account-v1');
    if (active !== null && JSON.parse(active)?.userId !== ownerId) return false;
  } catch { /* readTripProgress reports unavailable storage */ }
  return true;
}

export function TodayScreen() {
  const { state: { trip } } = useTravel();
  const identity=useIdentity(), ownerId=identity.ready&&identity.status==='authenticated'?identity.userId:null;
  const view = JSON.stringify([ownerId, trip?.id, trip?.revision]);
  return <TripDay key={view} ownerId={ownerId} />;
}

function TripDay({ownerId}: {ownerId:string|null}) {
  const {state, request, send, chatHref} = useTravel(), router = useRouter();
  const trip = state.trip, start = startOf(trip);
  const times = useMemo(() => tripTimes(trip), [trip]);
  const today = useSyncExternalStore(watchDate, localDate, () => "");
  const difference=start === null || !today ? -1 : Math.floor((Date.parse(`${today}T00:00:00Z`)-start)/86400000);
  const [selected, setSelected] = useState<{date:string;day:number}|null>(null);
  const day = selected?.date === today && selected.day < (trip?.dayCount || 0)
    ? selected.day : difference >= 0 && difference < (trip?.dayCount || 0) ? difference : 0;
  const [completion,setCompletion] = useState(() => {
    if (!trip?.id || !ownerId || !ownsProgress(ownerId)) return null;
    try { return readTripProgress(ownerId, trip); } catch { return null; }
  });
  const [report, setReport] = useState<{city:string; refresh:number; weather?:Weather; error?:string}|null>(null);
  const [weatherRefresh,setWeatherRefresh] = useState(0);
  const [error,setError] = useState(ownerId && trip?.id && !completion ? "完成记录暂时无法读取。" : ""), [delay,setDelay] = useState("30"), [asking,setAsking] = useState(false);
  const [offlineSaving,setOfflineSaving] = useState(false), [offlineMessage,setOfflineMessage] = useState("");
  const progressEnabled = !!completion && !!ownerId && !!trip?.id;
  const done = completion && trip ? completedTripItemIds(completion.record,trip) : [];
  useEffect(()=>{void refreshOfflineReader();},[]);
  useEffect(() => {
    if (!completion?.pendingWrite || !trip?.id || !ownerId) return;
    // Let the current day paint first. A toggle, another tab, or an account
    // switch may have superseded the legacy record in the meantime.
    const timer = window.setTimeout(() => {
      if (!ownsProgress(ownerId)) return;
      try {
        const latest = readTripProgress(ownerId, trip);
        if (latest.pendingWrite) saveTripProgress(ownerId, trip, latest.record);
      } catch { setError("完成记录暂时无法保存。"); }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [completion, ownerId, trip]);
  const items = trip?.items.filter(item=>item.day===day).slice().sort((a,b)=>a.period-b.period)||[];
  const next = items.find(item=>!done.includes(item.id));
  const city = next?.cityName || next?.location?.city || items.find(item=>item.cityName||item.location?.city)?.cityName || items.find(item=>item.location?.city)?.location?.city || trip?.cityName || "";
  const date = start === null ? "" : new Date(start+day*86400000).toISOString().slice(0,10), isToday = !!date && date === today;
  const loadWeather = useEffectEvent((place:string,signal:AbortSignal) =>
    request<Weather>(`/api/weather?city=${encodeURIComponent(place)}`, {signal}));
  useEffect(() => {
    if (!state.ready || !city) return;
    const controller=new AbortController();
    const record = {city,refresh:weatherRefresh};
    loadWeather(city,controller.signal).then(
      weather=>{if(!controller.signal.aborted)setReport({...record,weather});},
      error=>{if(!controller.signal.aborted)setReport({...record,error:error.message});}
    );
    return()=>controller.abort();
  },[state.ready,city,weatherRefresh]);
  const current = report?.city === city && report.refresh === weatherRefresh ? report : null;
  const weather = current?.weather, weatherError = current?.error, weatherBusy = !!(state.ready && city && !current);
  const forecast = weather?.days?.find(value=>value.date===date), navigation = next ? navigationForItem(trip,next) : null;
  function toggle(item: TripItem) {
    if(!progressEnabled||!trip||!ownerId||!ownsProgress(ownerId))return;
    let previous:TripProgress;
    try{previous=readTripProgress(ownerId,trip).record;}catch{setError("完成记录暂时无法读取，本次未覆盖原记录。");return;}
    const record=updateTripProgress(previous,trip,item,!completedTripItemIds(previous,trip).includes(item.id));
    try {
      saveTripProgress(ownerId,trip,record);
      setCompletion({record,pendingWrite:false,hasAccountRecord:true,legacyAvailable:false});
      setError("");
    } catch {setError("这次标记暂时无法保存。");}
  }
  async function ask(text: string, images: ChatImage[] = []) { if (state.saving) return; setAsking(true); setError(""); const reply=send(text,images); router.push(chatHref()); try {await reply;} catch(e){setError((e as Error).message);} finally{setAsking(false);} }
  async function saveOffline() {
    if (!trip?.id || !ownsProgress(ownerId) || offlineSaving) return;
    setOfflineSaving(true); setOfflineMessage("");
    try {
      const result=await saveOfflineTrip(trip);
      if (ownsProgress(ownerId)) setOfflineMessage(result.offlineReady ? "已保存，没网的时候也能打开。" : "已保存到本机，但这个浏览器暂时不能离线打开。");
    } catch(e) {setOfflineMessage((e as Error).message);} finally {setOfflineSaving(false);}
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
          <div className="mg-chip-row">{Array.from({length:trip.dayCount},(_,index)=><button key={index} type="button" className="mg-chip mg-press" aria-pressed={day===index} onClick={()=>setSelected({date:today,day:index})}>第 {index+1} 天</button>)}</div>
          {state.draft && <p className="mg-note" style={{marginBottom:12}}>还有调整没保存，这里显示的是保存过的行程。</p>}
          <div className="mg-card mg-card--warm mg-today__next">
            <div style={{display:"flex",flexDirection:"column",gap:4}}><span className="mg-today__next-label">{next?`下一站 · ${itemTime(next, times)}`:"这一天"}</span><span className="mg-today__next-name">{next?.name || (items.length?"今天的安排都完成啦":"这一天没有安排")}</span>{next?.location?.address && <span className="mg-today__next-sub">{next.location.address}</span>}</div>
            {next && <div className="mg-today__row">{navigation&&<a className="mg-btn mg-btn--primary mg-press" href={navigation.url} target="_blank" rel="noopener noreferrer">{navigation.label}</a>}<Button disabled={!progressEnabled} onClick={()=>toggle(next)} style={{background:"var(--mg-surface)"}}>完成了</Button></div>}
            {next&&navigation?.note&&<span className="mg-today__next-label">{navigation.note}</span>}
          </div>
          <div className="mg-card mg-card--quiet mg-today__weather"><div>
            <b>{city} · {forecast?`${forecast.date} 天气`:"近期天气"}</b>
            {weatherBusy?<p role="status">正在查询天气…</p>:weatherError || weather?.status!=="ok"?<p>{weatherError || weather?.error || weather?.note || "天气待查询"}</p>:<p>{forecast?`${forecast.desc} · ${temperatureRange(forecast)}${forecast.chanceOfRain===null?"":` · 降水概率 ${forecast.chanceOfRain}%`}`:`当前 ${weather.current?.desc || "天气待核实"} · ${weather.current?.tempC??"未知"}℃`}{!forecast && date && <><br/>这一天的预报还没出来。</>}</p>}
          </div><IconButton label="刷新天气" icon="refresh" variant="plain" aria-disabled={weatherBusy} onClick={()=>{if(!weatherBusy)setWeatherRefresh(value=>value+1);}}/></div>
          <div className="mg-section-label" style={{paddingLeft:0}}>{isToday?"今天":"这一天"}的安排 · {finished}/{items.length} 已完成</div>
          <div className="mg-today__list">{items.map((item,index)=>{const isDone=done.includes(item.id);return <button key={item.id} type="button" className="mg-today__item mg-press" disabled={!progressEnabled} aria-pressed={isDone} aria-label={`${isDone?"取消完成":"标记完成"}：${item.name}`} onClick={()=>toggle(item)}><span className="mg-today__tick">{isDone?<Icon name="check" size={14}/>:index+1}</span><span>{item.name}</span><time>{itemTime(item, times)}</time></button>;})}</div>
          <div className="mg-today__tools">
            <div className="mg-today__row"><Button variant="soft" disabled={disabled} onClick={()=>void ask(`第 ${day+1} 天要下雨，帮我换成室内的安排，其他天不变。`)}>下雨了，换个安排</Button></div>
            <label className="mg-today__delay">晚点到<input className="mg-field mg-field--small" aria-label="大概晚到几分钟" type="number" inputMode="numeric" min="1" max="1440" value={delay} onChange={e=>setDelay(e.target.value)}/>分钟<Button variant="soft" disabled={disabled || !delayValid} onClick={()=>void ask(`第 ${day+1} 天${next?`去${next.name}`:""}我会晚到 ${delayMinutes} 分钟，帮我顺一下后面的安排。${visited.length?`已经去过：${visited.join("、")}。`:""}`)}>顺一下后面</Button></label>
            {asking && <p className="mg-note" role="status">团团正在想办法…</p>}{error && <p className="mg-note mg-note--danger" role="alert">{error}</p>}
            <div className="mg-today__row">
              <Button disabled={offlineSaving||!ownerId||!trip.id} onClick={()=>void saveOffline()}>{offlineSaving?"正在保存…":"离线保存"}</Button>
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
