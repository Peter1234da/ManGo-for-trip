"use client";
import { useEffect, useMemo, useState } from 'react';
import { namesHotel } from '@/lib/mango/hotel-offer.mjs';
import { CardDeck, type DeckItem } from './CardDeck';
import { Button } from './Button';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { Sheet, SheetAction, SheetClose } from './Sheet';
import { useTravel } from './travel/TravelProvider';
import { usePlacePhotos } from './travel/usePlacePhotos';
import { LocateError, locateCity } from './travel/locate';

type Package = { title: string; price: number | null; link: string };
type Hotel = { id: string; name: string; category: string; district: string; priceLabel: string; rating: number | null; review: string; photos: string[]; link: string; reason?: string; package?: Package | null };
/** 第一轮挑出的一家：定位、理由、真实短处、两条提醒（装修年份、周六溢价）。点「就住这家」时整张带回给团团。 */
export type StayHotel = Hotel & { slot?: string; downside?: string; warnings?: { kind: string; text: string }[]; cost?: number | null; lng?: number; lat?: number; brand?: string; renovated?: string; city?: string; address?: string };
type Profile = { stay: string; play: string; eat: string; avoid: string; deal: string; services?: string; accepts?: string; sources: { title: string; url: string }[] };

const CITY_KEY = 'mango-explore-city-v1';
const MOODS = ['泡汤放空', '看山看水', '下午茶美食', '带娃玩水', '纪念日'];
const BUDGETS: [number | null, string][] = [[800, '800 内'], [1500, '1500 内'], [3000, '3000 内'], [null, '不限']];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const md = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日`;
function checkInDays(): [string, Date][] {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const sat = new Date(today); sat.setDate(today.getDate() + ((6 - today.getDay() + 7) % 7));
  const nextSat = new Date(sat); nextSat.setDate(sat.getDate() + 7);
  return [['今晚', today], [today.getDay() === 6 ? '今天周六' : '这周六', sat], ['下周六', nextSat]].filter(([, d], i, all) => i === 0 || iso(d as Date) !== iso(all[i - 1][1] as Date)) as [string, Date][];
}

/**
 * 首页 Staycation 模式里「帮我挑几家好酒店」打开的面板：城市、入住、预算、心情 → 团团从飞猪挑三家 → 酒店详情 →
 * 就住这家，交给团团排。挑好以后关掉面板，把要说的话发给团团。
 */
export function HotelFinder({ onAsk, onClose }: { onAsk: (text: string, choice?: StayHotel) => void; onClose: () => void }) {
  const travel = useTravel();
  const [city, setCity] = useState(() => { try { return localStorage.getItem(CITY_KEY) || ''; } catch { return ''; } });
  const [mood, setMood] = useState(''), [budget, setBudget] = useState<number | null>(1500);
  const days = checkInDays();
  const [dayIndex, setDayIndex] = useState(days.length > 1 ? 1 : 0), [nights, setNights] = useState(1);
  const [selection, setSelection] = useState<{ query: string; picks: StayHotel[]; others: Hotel[] } | null>(null), [more, setMore] = useState(false);
  const [open, setOpen] = useState<Hotel | null>(null);
  const [loading, setLoading] = useState(false), [locating, setLocating] = useState(false), [note, setNote] = useState('');
  const checkIn = days[Math.min(dayIndex, days.length - 1)][1];
  const checkOut = new Date(checkIn); checkOut.setDate(checkIn.getDate() + nights);
  const name = city.trim().replace(/市$/, '');
  const query = new URLSearchParams({ city: name, checkIn: iso(checkIn), checkOut: iso(checkOut), ...(budget ? { budget: String(budget) } : {}), ...(mood ? { mood } : {}) }).toString();
  const { picks, others } = selection?.query === query ? selection : { picks: null, others: [] };

  const find = async () => {
    if (!name || loading) { if (!name) setNote('先说一下想住在哪座城市。'); return; }
    setLoading(true); setSelection(null); setNote(''); setMore(false);
    try { localStorage.setItem(CITY_KEY, name); } catch { /* 记不住就下次再输 */ }
    try {
      const data = await travel.request<{ places: Hotel[]; picks: StayHotel[] }>(`/api/staycation/hotels?${query}`);
      setSelection({ query, picks: data.picks, others: data.places.filter(place => !data.picks.some(pick => pick.id === place.id)) });
      if (!data.picks.length) setNote('这个预算里飞猪没找到合适的，放宽一点预算试试。');
    } catch (error) { setSelection(null); setNote((error as Error).message); }
    finally { setLoading(false); }
  };
  const locate = async () => {
    setLocating(true); setNote('');
    try { setCity(await locateCity()); }
    catch (error) { setNote(error instanceof LocateError ? error.message.replace('直接告诉团团从哪出发就好', '手动输入城市就好') : '暂时定位不到，手动输入城市就好。'); }
    finally { setLocating(false); }
  };
  const ask = (hotel: StayHotel | null) => {
    onClose();
    const stay = `${md(checkIn)}入住，${nights + 1}天${nights}晚`;
    const money = budget ? `，预算每晚${budget}以内` : '';
    const feel = mood ? `，这次想${mood}` : '';
    if (hotel) onAsk(`想在${name}找家好酒店，就住「${hotel.name}」，${stay}${money}${feel}，围绕酒店帮我排一下这趟微度假。`, { ...hotel, city: name });
    else onAsk(`想在${name}找家好酒店，${stay}${money}${feel}，帮我挑一家，围绕酒店排一下这趟微度假。`);
  };

  return <Sheet label="帮我挑几家好酒店" top={56} onClose={onClose} head={<><SheetClose /><span className="mg-sheet__title">帮我挑几家好酒店</span></>}>
    <div className="mg-stay">
      <div className="mg-stay__form">
        <div className="mg-stay__row" role="group" aria-label="这次想怎么过"><span>想</span>{MOODS.map(value => <button type="button" key={value} className="mg-chip mg-stay__chip mg-press" aria-pressed={mood === value} onClick={() => setMood(mood === value ? '' : value)}>{value}</button>)}</div>
        <div className="mg-stay__city">
          <input className="mg-field" aria-label="城市" placeholder="想住在哪座城市" value={city} maxLength={20} onChange={event => setCity(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void find(); }} />
          <button type="button" className="mg-stay__locate mg-press" aria-label="用我的位置" disabled={locating} onClick={() => void locate()}><Icon name="pin" size={18} /></button>
        </div>
        <div className="mg-stay__row" role="group" aria-label="入住"><span>入住</span>{days.map(([label, date], i) => <button type="button" key={label} className="mg-chip mg-stay__chip mg-press" aria-pressed={dayIndex === i} title={md(date)} onClick={() => setDayIndex(i)}>{label}</button>)}<i className="mg-stay__sep" aria-hidden="true" />{[1, 2].map(n => <button type="button" key={n} className="mg-chip mg-stay__chip mg-press" aria-pressed={nights === n} onClick={() => setNights(n)}>{n} 晚</button>)}</div>
        <div className="mg-stay__row" role="group" aria-label="每晚预算"><span>每晚</span>{BUDGETS.map(([value, label]) => <button type="button" key={label} className="mg-chip mg-stay__chip mg-press" aria-pressed={budget === value} onClick={() => setBudget(value)}>{label}</button>)}</div>
        <button type="button" className="mg-btn mg-btn--primary mg-press mg-stay__go" disabled={loading} onClick={() => void find()}>{loading ? '团团在挑…' : '帮我挑几家好酒店'}</button>
        {note && <p role="status" className="mg-stay__note">{note}</p>}
      </div>
      {picks && picks.length > 0 && <div className="mg-stay__results">
        <div className="mg-home__label-row"><h2 className="mg-home__label">团团挑的 {picks.length} 家</h2>{others.length > 0 && <button type="button" className="mg-home__more mg-stay__more mg-press" onClick={() => setMore(!more)}>{more ? '收起' : `还有 ${others.length} 家`}</button>}</div>
        <StayPicks picks={picks} city={name} onPlan={hotel => ask(hotel)} />
        {more && <div className="mg-home__shelf mg-stay__shelf" role="group" aria-label="更多酒店">{others.map(hotel => <button type="button" key={hotel.id} className="mg-stay__hotel mg-press" onClick={() => setOpen(hotel)}>
          {hotel.photos[0] ? <img src={hotel.photos[0]} alt="" loading="lazy" /> : <span className="mg-stay__photo-plain" aria-hidden="true"><Icon name="map" size={22} /></span>}
          <span className="mg-stay__hotel-body"><b className="mg-stay__hotel-name">{hotel.name}</b><span className="mg-ellipsis">{[hotel.category, hotel.district].filter(Boolean).join(' · ')}</span>{hotel.priceLabel && <span className="mg-stay__price">{hotel.priceLabel}<small> / 晚</small></span>}</span>
        </button>)}</div>}
        <p className="mg-stay__credit">酒店、价格和套餐来自飞猪，只代表刚才查到的样子，还没预订</p>
        <button type="button" className="mg-btn mg-btn--soft mg-press mg-stay__let" onClick={() => ask(null)}>让团团直接挑一家排好</button>
      </div>}
    </div>
    {/* 详情是叠在这个面板上的第二层抽屉，挂到屏幕层才能盖住整页。 */}
    {open && picks && typeof document !== 'undefined' && createPortal(<HotelSheet hotel={open} city={name} onClose={() => setOpen(null)} onPlan={() => ask(open)} />, document.querySelector('.mg-screen') || document.body)}
  </Sheet>;
}

/** 团团挑的几家：卡片上写定位、理由、要注意的地方和提醒；点开是详情，「就住这家」交给 onPlan。首页面板和对话里共用。 */
export function StayPicks({ picks: offers, city, onPlan, disabled = false }: { picks: StayHotel[]; city: string; onPlan: (hotel: StayHotel) => void; disabled?: boolean }) {
  const [open, setOpen] = useState<StayHotel | null>(null), [index, setIndex] = useState(0);
  // 旧对话中保存的套餐也按完整店名核对。
  const picks = useMemo(() => offers.map(hotel => hotel.package && !namesHotel(hotel.name, hotel.package.title)
    ? { ...hotel, package: null } : hotel), [offers]);
  const current = picks[Math.min(index, picks.length - 1)];
  const items: DeckItem[] = picks.map((hotel, i) => ({ key: hotel.id, cover: hotel.photos[0], title: hotel.name, badge: hotel.slot || (i === 0 ? '最合这次' : ''),
    body: <>
      <span className="mg-stay__meta mg-ellipsis">{[hotel.category, hotel.district].filter(Boolean).join(' · ')}</span>
      {hotel.reason && <span className="mg-stay__reason">{hotel.reason}</span>}
      {hotel.warnings?.map(warning => <span key={warning.kind} className="mg-stay__warn">{warning.text}</span>)}
      <span className="mg-stay__price-row">{hotel.package && <span className="mg-stay__pkg mg-ellipsis">有套餐</span>}{hotel.priceLabel && <span className="mg-stay__price">{hotel.priceLabel}<small> / 晚</small></span>}</span>
    </> }));
  return <>
    <div className="mg-stay__picks">
      <CardDeck items={items} index={index} onIndex={setIndex} onOpen={i => setOpen(picks[i])} label="挑出的酒店" />
      <div className="mg-deck__actions">
        <Button variant="soft" onClick={() => setOpen(current)}>看详情</Button>
        <Button variant="primary" disabled={disabled} onClick={() => onPlan(current)}>就住这家，帮我排</Button>
      </div>
    </div>
    {/* 详情抽屉挂到屏幕层，才能盖住整页（外面可能还有一层面板）。 */}
    {open && typeof document !== 'undefined' && createPortal(<HotelSheet hotel={open} city={city} disabled={disabled} onClose={() => setOpen(null)} onPlan={() => { setOpen(null); onPlan(open); }} />, document.querySelector('.mg-screen') || document.body)}
  </>;
}

/** 酒店详情：住、玩、吃、避坑（来自网页原文，团团整理），套餐值不值，去飞猪或交给团团排。 */
function HotelSheet({ hotel, city, onClose, onPlan, disabled = false }: { hotel: StayHotel; city: string; onClose: () => void; onPlan: () => void; disabled?: boolean }) {
  const travel = useTravel();
  const [profile, setProfile] = useState<Profile | null>(null), [failed, setFailed] = useState(false);
  const photos = usePlacePhotos(hotel.name, hotel.city || city, hotel.photos);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ hotel: hotel.name, city, ...(hotel.package ? { pkg: hotel.package.title, ...(hotel.package.price ? { pkgPrice: String(hotel.package.price) } : {}) } : {}) });
    travel.request<Profile>(`/api/staycation/profile?${params}`, { signal: controller.signal }).then(setProfile).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- travel.request 每次渲染都是新函数，不能作为依赖。
  }, [hotel.name, hotel.package, city]);
  const rows: [string, string][] = profile ? ([['住', profile.stay], ['玩', profile.play], ['吃', profile.eat], ['能提供', profile.services || ''], ['能接受', profile.accepts || ''], ['避坑', profile.avoid]] as [string, string][]).filter(([, text]) => text) : [];
  return <Sheet label={hotel.name} top={56} onClose={onClose} head={<><SheetClose /><span className="mg-sheet__title mg-ellipsis">{hotel.name}</span></>}
    footer={<div className="mg-sheet__foot">{hotel.link && <a className="mg-btn mg-btn--soft mg-press" href={hotel.link} target="_blank" rel="noreferrer"><Icon name="external" size={16} />去飞猪看</a>}<SheetAction variant="primary" disabled={disabled} onAction={onPlan}>就住这家，帮我排</SheetAction></div>}>
    <div className="mg-staysheet">
      {photos.length > 0 && <div className="mg-staysheet__gallery" aria-label="酒店照片">{photos.map(src => <img key={src} className="mg-staysheet__photo" src={src} alt="" loading="lazy" />)}</div>}
      <p className="mg-staysheet__meta">{[hotel.category, hotel.district, hotel.priceLabel && `飞猪查询时 ${hotel.priceLabel}/晚，未预订`].filter(Boolean).join(' · ')}</p>
      {hotel.reason && <div className="mg-staysheet__summary"><b>团团说</b><p className="mg-staysheet__reason">{hotel.reason}{hotel.downside ? ` 要注意：${hotel.downside}` : ''}</p></div>}
      {!profile && !failed && <p className="mg-stay__note" role="status">团团在看这家酒店的资料…</p>}
      {failed && <p className="mg-stay__note" role="status">这家的资料暂时没查到，去飞猪看看住客评价也行。</p>}
      {profile && !rows.length && <p className="mg-stay__note">网上没找到这家酒店里能玩什么的明确说法，入住时问问前台最准。</p>}
      {rows.length > 0 && <dl className="mg-staysheet__xray">{rows.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>}
      {hotel.package && <a className="mg-staysheet__deal mg-press" href={hotel.package.link} target="_blank" rel="noreferrer">
        <b>飞猪套餐{hotel.package.price ? ` · ¥${Math.round(hotel.package.price)}` : ''}</b>
        <span>{hotel.package.title}</span>
        {profile?.deal && <span className="mg-staysheet__deal-note">{profile.deal}</span>}
      </a>}
      {hotel.review && <blockquote className="mg-poi__quote">“{hotel.review}”<cite>飞猪住客</cite></blockquote>}
      {profile && profile.sources.length > 0 && <p className="mg-staysheet__sources">资料来源：{profile.sources.map((source, i) => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.title ? source.title.slice(0, 14) + (source.title.length > 14 ? '…' : '') : `来源 ${i + 1}`}</a>)}</p>}
    </div>
  </Sheet>;
}
