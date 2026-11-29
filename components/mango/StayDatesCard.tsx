"use client";
import { useEffect, useRef, useState, type UIEvent } from 'react';
import { Icon } from './Icon';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const NIGHTS = [1, 2, 3, 4, 5, 6, 7];
const ROW = 40;
const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

/**
 * Staycation 第一轮缺日期时出现在团团回复下面：上面月历点入住日（从今天起 90 天），下面滚轮选住几晚，
 * 点「就住这几天」就把「12月5日入住，住1晚」发给团团，接着查。
 */
export function StayDatesCard({ checkIn, nights = 1, disabled = false, onPick }: { checkIn?: string | null; nights?: number; disabled?: boolean; onPick: (text: string) => void }) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const last = new Date(today); last.setDate(today.getDate() + 90);
  const [picked, setPicked] = useState<string | null>(checkIn || null);
  const start = picked ? new Date(`${picked}T00:00:00`) : today;
  const [month, setMonth] = useState(() => new Date(start.getFullYear(), start.getMonth(), 1));
  const [count, setCount] = useState(Math.min(7, Math.max(1, nights || 1)));
  const wheel = useRef<HTMLDivElement>(null);
  useEffect(() => { wheel.current?.scrollTo({ top: (count - 1) * ROW }); /* 只在出现时对准默认晚数 */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const first = (month.getDay() + 6) % 7, days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const canPrev = month > new Date(today.getFullYear(), today.getMonth(), 1), canNext = new Date(month.getFullYear(), month.getMonth() + 1, 1) <= last;
  const shift = (step: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + step, 1));
  const onWheel = (event: UIEvent<HTMLDivElement>) => setCount(Math.min(7, Math.max(1, Math.round(event.currentTarget.scrollTop / ROW) + 1)));
  const send = () => {
    if (!picked) return;
    const date = new Date(`${picked}T00:00:00`);
    onPick(`${date.getMonth() + 1}月${date.getDate()}日入住，住${count}晚`);
  };

  return <section className="mg-stay-dates" aria-label="挑入住日期和住几晚">
    <div className="mg-stay-dates__head">
      <button type="button" className="mg-icon-btn mg-icon-btn--plain mg-icon-btn--sm mg-press" aria-label="上个月" disabled={!canPrev} onClick={() => shift(-1)}><Icon name="back" size={18} /></button>
      <b>{month.getFullYear()}年{month.getMonth() + 1}月</b>
      <button type="button" className="mg-icon-btn mg-icon-btn--plain mg-icon-btn--sm mg-press mg-stay-dates__next" aria-label="下个月" disabled={!canNext} onClick={() => shift(1)}><Icon name="back" size={18} /></button>
    </div>
    <div className="mg-stay-dates__grid" role="grid">
      {WEEK.map(day => <span key={day} className="mg-stay-dates__dow" aria-hidden="true">{day}</span>)}
      {cells.map((date, i) => date ? <button type="button" key={iso(date)} role="gridcell" className="mg-stay-dates__day mg-press" aria-pressed={picked === iso(date)} aria-label={`${date.getMonth() + 1}月${date.getDate()}日`}
        disabled={date < today || date > last} onClick={() => setPicked(iso(date))}>{date.getDate()}</button> : <span key={`blank-${i}`} />)}
    </div>
    <div className="mg-stay-dates__nights">
      <span>住几晚</span>
      <div ref={wheel} className="mg-stay-dates__wheel" role="listbox" aria-label="住几晚" onScroll={onWheel}>
        {NIGHTS.map(n => <button type="button" key={n} role="option" aria-selected={count === n} className="mg-stay-dates__night" onClick={() => { setCount(n); wheel.current?.scrollTo({ top: (n - 1) * ROW, behavior: 'smooth' }); }}>{n} 晚</button>)}
      </div>
    </div>
    <button type="button" className="mg-btn mg-btn--primary mg-press mg-stay-dates__go" disabled={disabled || !picked} onClick={send}>{picked ? '就这样，接着查' : '先点一个入住日'}</button>
  </section>;
}
