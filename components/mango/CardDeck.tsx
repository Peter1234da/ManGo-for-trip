"use client";
import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';

export type DeckItem = { key: string; cover?: string; title: string; badge?: string; body?: ReactNode };

/**
 * 叠放的卡片：最上面一张露全，后面两张往下错开一点。左右滑动换一张，轻点打开详情。
 * 按钮不放在卡片里，由外面按当前这张（index）来摆。
 */
export function CardDeck({ items, index, onIndex, onOpen, label }: { items: DeckItem[]; index: number; onIndex: (next: number) => void; onOpen: (i: number) => void; label: string }) {
  const [drag, setDrag] = useState(0);
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const go = (next: number) => onIndex(Math.max(0, Math.min(items.length - 1, next)));
  const down = (event: PointerEvent<HTMLDivElement>) => { start.current = { x: event.clientX, y: event.clientY, moved: false }; event.currentTarget.setPointerCapture?.(event.pointerId); };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const from = start.current;
    if (!from) return;
    const dx = event.clientX - from.x;
    if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(event.clientY - from.y)) { from.moved = true; setDrag(dx); }
  };
  const up = () => {
    const from = start.current;
    start.current = null;
    if (!from) return;
    if (!from.moved) { onOpen(index); return; }
    if (drag < -60) go(index + 1); else if (drag > 60) go(index - 1);
    setDrag(0);
  };
  return <div className="mg-deck" role="group" aria-roledescription="卡片组" aria-label={label}
    onKeyDown={event => { if (event.key === 'ArrowLeft') go(index - 1); if (event.key === 'ArrowRight') go(index + 1); }}>
    <div className="mg-deck__stack">
      {items.map((item, i) => {
        const depth = i - index, top = depth === 0;
        return <div key={item.key} className="mg-deck__card" data-depth={depth < 0 ? 'gone' : Math.min(depth, 3)} aria-hidden={!top}
          style={{ zIndex: items.length - Math.abs(depth), ...(top && drag ? { transform: `translateX(${drag}px) rotate(${drag / 24}deg)`, transition: 'none' } : {}) } as CSSProperties}
          {...(top ? { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: () => { start.current = null; setDrag(0); }, tabIndex: 0, role: 'button', 'aria-label': `${item.title}，点开看详情`, onKeyUp: (event: { key: string }) => { if (event.key === 'Enter' || event.key === ' ') onOpen(i); } } : {})}>
          <div className="mg-deck__cover">
            {item.cover ? <img src={item.cover} alt="" draggable={false} loading={Math.abs(depth) < 2 ? 'eager' : 'lazy'} /> : <span className="mg-deck__plain" aria-hidden="true">{item.title.slice(0, 2)}</span>}
            {item.badge && <em className="mg-deck__badge">{item.badge}</em>}
          </div>
          <div className="mg-deck__body"><b className="mg-deck__title">{item.title}</b>{item.body}</div>
        </div>;
      })}
    </div>
    {items.length > 1 && <div className="mg-deck__dots" aria-label={`第 ${index + 1} 张，共 ${items.length} 张`}>
      {items.map((item, i) => <button type="button" key={item.key} aria-label={`第 ${i + 1} 张`} data-on={i === index || undefined} onClick={() => go(i)} />)}
    </div>}
  </div>;
}
