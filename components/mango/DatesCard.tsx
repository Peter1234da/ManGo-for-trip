"use client";
import { useEffect, useRef, useState, type UIEvent } from 'react';
import { Icon } from './Icon';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ROW = 40;
const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

// 两种用法共用一张卡：Staycation 挑入住日和住几晚（必须选日子）；排行程挑出发日和玩几天（日子可以不选，只选天数）。
const MODES = {
  stay: { label: '挑入住日期和住几晚', span: 90, counts: [1, 2, 3, 4, 5, 6, 7], countLabel: '住几晚', unit: '晚', needDate: true },
  trip: { label: '挑出发日和玩几天', span: 180, counts: Array.from({ length: 15 }, (_, i) => i + 1), countLabel: '玩几天', unit: '天', needDate: false },
} as const;

/**
 * 团团缺日期时出现在回复下面：上面月历点日子，下面滚轮选晚数 / 天数，点按钮就把一句话发给团团接着排。
 * 排行程时再点一下已选的日子可以取消，按钮变成「日子还没定，先按 N 天排」。
 */
export function DatesCard({ mode, date, count: initial, disabled = false, onPick }: { mode: 'stay' | 'trip'; date?: string | null; count: number; disabled?: boolean; onPick: (text: string) => void }) {
  const spec = MODES[mode];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const last = new Date(today); last.setDate(today.getDate() + spec.span);
  const [picked, setPicked] = useState<string | null>(date || null);
  const start = picked ? new Date(`${picked}T00:00:00`) : today;
  const [month, setMonth] = useState(() => new Date(start.getFullYear(), start.getMonth(), 1));
  const max = spec.counts[spec.counts.length - 1];
  const [count, setCount] = useState(Math.min(max, Math.max(1, initial || 1)));
  const wheel = useRef<HTMLDivElement>(null);
  useEffect(() => { wheel.current?.scrollTo({ top: (count - 1) * ROW }); /* 只在出现时对准默认值 */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const first = (month.getDay() + 6) % 7, days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const canPrev = month > new Date(today.getFullYear(), today.getMonth(), 1), canNext = new Date(month.getFullYear(), month.getMonth() + 1, 1) <= last;
  const shift = (step: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + step, 1));
  const onWheel = (event: UIEvent<HTMLDivElement>) => setCount(Math.min(max, Math.max(1, Math.round(event.currentTarget.scrollTop / ROW) + 1)));
  const choose = (value: string) => setPicked(mode === 'trip' && picked === value ? null : value);
  const day = picked ? new Date(`${picked}T00:00:00`) : null;
  const send = () => {
    if (mode === 'stay') { if (day) onPick(`${day.getMonth() + 1}月${day.getDate()}日入住，住${count}晚`); return; }
    onPick(day ? `${day.getMonth() + 1}月${day.getDate()}日出发，玩${count}天` : `日子还没定，先按${count}天排`);
  };
  const action = mode === 'stay' ? (picked ? '就这样，接着查' : '先点一个入住日')
    : picked ? '就这样，开始排' : `日子还没定，先按 ${count} 天排`;

  return <section className="mg-stay-dates" aria-label={spec.label}>
    <div className="mg-stay-dates__head">
      <button type="button" className="mg-icon-btn mg-icon-btn--plain mg-icon-btn--sm mg-press" aria-label="上个月" disabled={!canPrev} onClick={() => shift(-1)}><Icon name="back" size={18} /></button>
      <b>{month.getFullYear()}年{month.getMonth() + 1}月</b>
      <button type="button" className="mg-icon-btn mg-icon-btn--plain mg-icon-btn--sm mg-press mg-stay-dates__next" aria-label="下个月" disabled={!canNext} onClick={() => shift(1)}><Icon name="back" size={18} /></button>
    </div>
    <div className="mg-stay-dates__grid" role="grid">
      {WEEK.map(name => <span key={name} className="mg-stay-dates__dow" aria-hidden="true">{name}</span>)}
      {cells.map((value, i) => value ? <button type="button" key={iso(value)} role="gridcell" className="mg-stay-dates__day mg-press" aria-pressed={picked === iso(value)} aria-label={`${value.getMonth() + 1}月${value.getDate()}日`}
        disabled={value < today || value > last} onClick={() => choose(iso(value))}>{value.getDate()}</button> : <span key={`blank-${i}`} />)}
    </div>
    <div className="mg-stay-dates__nights">
      <span>{spec.countLabel}</span>
      <div ref={wheel} className="mg-stay-dates__wheel" role="listbox" aria-label={spec.countLabel} onScroll={onWheel}>
        {spec.counts.map(n => <button type="button" key={n} role="option" aria-selected={count === n} className="mg-stay-dates__night" onClick={() => { setCount(n); wheel.current?.scrollTo({ top: (n - 1) * ROW, behavior: 'smooth' }); }}>{n} {spec.unit}</button>)}
      </div>
    </div>
    <button type="button" className="mg-btn mg-btn--primary mg-press mg-stay-dates__go" disabled={disabled || (spec.needDate && !picked)} onClick={send}>{action}</button>
  </section>;
}
