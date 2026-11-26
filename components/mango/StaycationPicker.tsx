"use client";
import { useState } from 'react';
import { Icon } from './Icon';
import { useTravel } from './travel/TravelProvider';
import { LocateError, locateCity } from './travel/locate';

type Hotel = { id: string; name: string; category: string; district: string; priceLabel: string; rating: number | null; review: string; photos: string[]; link: string };

const CITY_KEY = 'mango-explore-city-v1';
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

/** 首页「住一晚好酒店」：城市、预算、入住，飞猪挑出预算内的好酒店，选中一家交给团团排这一两天。 */
export function StaycationPicker({ onAsk }: { onAsk: (text: string) => void }) {
  const travel = useTravel();
  const [city, setCity] = useState(() => { try { return localStorage.getItem(CITY_KEY) || ''; } catch { return ''; } });
  const [budget, setBudget] = useState<number | null>(1500);
  const days = checkInDays();
  const [dayIndex, setDayIndex] = useState(days.length > 1 ? 1 : 0), [nights, setNights] = useState(1);
  const [hotels, setHotels] = useState<Hotel[] | null>(null), [picked, setPicked] = useState<Hotel | null>(null);
  const [loading, setLoading] = useState(false), [locating, setLocating] = useState(false), [note, setNote] = useState('');
  const checkIn = days[Math.min(dayIndex, days.length - 1)][1];
  const checkOut = new Date(checkIn); checkOut.setDate(checkIn.getDate() + nights);
  const name = city.trim().replace(/市$/, '');

  const find = async () => {
    if (!name || loading) { if (!name) setNote('先说一下想住在哪座城市。'); return; }
    setLoading(true); setNote(''); setPicked(null);
    try { localStorage.setItem(CITY_KEY, name); } catch { /* 记不住就下次再输 */ }
    try {
      const params = new URLSearchParams({ city: name, checkIn: iso(checkIn), checkOut: iso(checkOut), ...(budget ? { budget: String(budget) } : {}) });
      const data = await travel.request<{ places: Hotel[] }>(`/api/staycation/hotels?${params}`);
      setHotels(data.places);
      if (!data.places.length) setNote('这个预算里飞猪没找到合适的，放宽一点预算试试。');
    } catch (error) { setHotels(null); setNote((error as Error).message); }
    finally { setLoading(false); }
  };
  const locate = async () => {
    setLocating(true); setNote('');
    try { setCity(await locateCity()); }
    catch (error) { setNote(error instanceof LocateError ? error.message.replace('直接告诉团团从哪出发就好', '手动输入城市就好') : '暂时定位不到，手动输入城市就好。'); }
    finally { setLocating(false); }
  };
  const ask = (hotel: Hotel | null) => {
    const stay = `${md(checkIn)}入住，${nights + 1}天${nights}晚`;
    const money = budget ? `，预算每晚${budget}以内` : '';
    onAsk(hotel
      ? `想在${name}住一晚好酒店，就住「${hotel.name}」，${stay}${money}，围绕酒店帮我排一下这趟微度假。`
      : `想在${name}住一晚好酒店，${stay}${money}，帮我挑一家，围绕酒店排一下这趟微度假。`);
  };

  return <section className="mg-home__section mg-stay" aria-label="住一晚好酒店">
    <div className="mg-home__label-row"><h2 className="mg-home__label">住一晚好酒店</h2></div>
    <div className="mg-stay__form">
      <div className="mg-stay__city">
        <input className="mg-field" aria-label="城市" placeholder="想住在哪座城市" value={city} maxLength={20} onChange={event => setCity(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void find(); }} />
        <button type="button" className="mg-stay__locate mg-press" aria-label="用我的位置" disabled={locating} onClick={() => void locate()}><Icon name="pin" size={18} /></button>
      </div>
      <div className="mg-stay__row" role="group" aria-label="每晚预算"><span>每晚</span>{BUDGETS.map(([value, label]) => <button type="button" key={label} className="mg-chip mg-stay__chip mg-press" aria-pressed={budget === value} onClick={() => setBudget(value)}>{label}</button>)}</div>
      <div className="mg-stay__row" role="group" aria-label="入住"><span>入住</span>{days.map(([label, date], i) => <button type="button" key={label} className="mg-chip mg-stay__chip mg-press" aria-pressed={dayIndex === i} title={md(date)} onClick={() => setDayIndex(i)}>{label}</button>)}</div>
      <div className="mg-stay__row" role="group" aria-label="住几晚"><span>住</span>{[1, 2].map(n => <button type="button" key={n} className="mg-chip mg-stay__chip mg-press" aria-pressed={nights === n} onClick={() => setNights(n)}>{n} 晚</button>)}</div>
      <button type="button" className="mg-btn mg-btn--primary mg-press mg-stay__go" disabled={loading} onClick={() => void find()}>{loading ? '正在问飞猪…' : '看看有哪些好酒店'}</button>
      {note && <p role="status" className="mg-stay__note">{note}</p>}
    </div>
    {hotels && hotels.length > 0 && <>
      <div className="mg-home__shelf mg-stay__shelf" role="group" aria-label="飞猪推荐的酒店">
        {hotels.map(hotel => <button type="button" key={hotel.id} className={`mg-stay__hotel mg-press${picked?.id === hotel.id ? ' is-picked' : ''}`} aria-pressed={picked?.id === hotel.id} onClick={() => setPicked(picked?.id === hotel.id ? null : hotel)}>
          {hotel.photos[0] ? <img src={hotel.photos[0]} alt="" loading="lazy" /> : <span className="mg-stay__photo-plain" aria-hidden="true"><Icon name="map" size={22} /></span>}
          <span className="mg-stay__hotel-body">
            <b className="mg-stay__hotel-name">{hotel.name}</b>
            <span className="mg-ellipsis">{[hotel.category, hotel.district].filter(Boolean).join(' · ')}</span>
            {hotel.priceLabel && <span className="mg-stay__price">{hotel.priceLabel}<small> / 晚</small></span>}
          </span>
        </button>)}
      </div>
      <p className="mg-stay__credit">酒店和价格来自飞猪，只代表刚才查到的样子，还没预订</p>
      <div className="mg-stay__actions">
        {picked
          ? <><button type="button" className="mg-btn mg-btn--primary mg-press" onClick={() => ask(picked)}>就住这家，帮我排</button>{picked.link && <a className="mg-btn mg-btn--soft mg-press" href={picked.link} target="_blank" rel="noreferrer"><Icon name="external" size={16} />去飞猪看房型</a>}</>
          : <button type="button" className="mg-btn mg-btn--soft mg-press" onClick={() => ask(null)}>让团团帮我挑</button>}
      </div>
    </>}
  </section>;
}
