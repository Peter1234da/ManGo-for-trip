"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";

export type StackTrip = {
  id: string; title: string;
  /** Top-left line, e.g. "11月2日出发". */
  status: string;
  /** Under way today: warm ground and the mango dot, and it goes on top. */
  live?: boolean;
  subtitle?: string;
  /** Days gone of the trip, as the design system's stop bar. */
  stops?: { total: number; done: number };
  next?: string;
  /** Cover photograph, filling the card behind the text. */
  photo?: string | null;
};

type TripStackProps = {
  trips: StackTrip[];
  /** Fanned out into a grid showing every trip; otherwise a stack you swipe through. */
  expanded: boolean;
  onOpen(id: string): void;
  /** Tapping the front card of the stack spreads every trip out; only a card in the spread opens its trip. */
  onExpand?(): void;
  /** Folding back from the grid: the cards return in reverse order, so collapsing plays the fly-out backwards. */
  collapsing?: boolean;
  /** Which card starts on top, to come back to the one the user left on. */
  initialFront?: number;
  onFrontChange?(index: number): void;
};

/* Depth in the stack: how far each card behind the front one shows past its right edge, and how much it shrinks.
   The pile sits to the right, so nothing is reserved above the front card. */
const PEEK = [0, 12, 22, 30], SHRINK = [1, 0.94, 0.88, 0.82];
const GAP = 12, COLUMNS = 2;
/** The stacked card's share of the row, capped so it never fills a large phone edge to edge. */
const CARD_SHARE = 0.8, CARD_MAX = 292;

/** 我的行程 (TripStack from the design system): square trip cards in a stack. Drag the front card sideways past
 *  28% of the width, or flick it, and it flies off and tucks in at the back; a tap spreads the stack out (onExpand),
 *  and a tap on a card in the spread opens that trip. Expanded, every
 *  card flies from the stack to its place in a two-column grid — the same elements, moved and scaled, so the
 *  change is one continuous motion each way. */
export function TripStack({ trips, expanded, collapsing, onOpen, onExpand, initialFront = 0, onFrontChange }: TripStackProps) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [front, setFront] = useState(() => Math.min(initialFront, Math.max(0, trips.length - 1))), [dx, setDx] = useState(0), [fly, setFly] = useState(0);
  const gesture = useRef<{ x: number; y: number; t: number; moved: boolean } | null>(null), swallowClick = useRef(false);
  useEffect(() => {
    const node = root.current; if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const n = trips.length, w = width || 343, c = Math.round(Math.min(w * CARD_SHARE, CARD_MAX));
  const cell = (w - GAP * (COLUMNS - 1)) / COLUMNS, scale = cell / c;
  const rows = Math.ceil(n / COLUMNS);
  const height = expanded ? rows * (cell + GAP) - GAP : c;

  /** Fly the front card off one way; once it is gone it rejoins at the back. */
  const send = (dir: number) => {
    if (n < 2 || fly) return;
    setFly(dir); setDx(0);
    window.setTimeout(() => { const next = (front + 1) % n; setFront(next); setFly(0); onFrontChange?.(next); }, 300);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    // A drag on a touch screen often ends with no click at all, so a new touch clears the flag left by the last drag.
    swallowClick.current = false;
    if (expanded || !(e.target as HTMLElement).closest(".mg-trip.is-front")) return;
    gesture.current = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current; if (!g) return;
    const x = e.clientX - g.x;
    // Only a mostly sideways drag takes the card; a vertical one is left to scroll the page.
    if (!g.moved && Math.abs(x) > 6 && Math.abs(x) > Math.abs(e.clientY - g.y)) { g.moved = true; e.currentTarget.setPointerCapture(e.pointerId); }
    if (g.moved) setDx(x);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current; gesture.current = null; if (!g) return;
    swallowClick.current = g.moved;
    if (!g.moved) return;
    const x = e.clientX - g.x, speed = Math.abs(x) / Math.max(1, performance.now() - g.t);
    if (Math.abs(x) > w * 0.28 || speed > 0.6) send(x > 0 ? 1 : -1); else setDx(0);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (expanded || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
    e.preventDefault(); send(e.key === "ArrowRight" ? 1 : -1);
  };

  const activate = (id: string) => { if (!expanded && onExpand) onExpand(); else onOpen(id); };
  const place = (i: number): CSSProperties => {
    if (expanded) {
      const col = i % COLUMNS, row = Math.floor(i / COLUMNS);
      return { transform: `translate(${col * (cell + GAP)}px, ${row * (cell + GAP)}px) scale(${scale})`, zIndex: n - i,
        transitionDelay: `${Math.min(i, 10) * 35}ms` };
    }
    const depth = (i - front + n) % n;
    if (depth === 0) {
      const x = (w - c) / 2 + (fly ? fly * w * 1.15 : dx), tilt = fly ? fly * 14 : dx * 0.04;
      return { transform: `translate(${x}px, 0px) rotate(${tilt}deg)`, zIndex: n + 1,
        ...(collapsing ? { transitionDelay: `${(Math.min(n, 11) - 1 - Math.min(i, 10)) * 35}ms` } : null) };
    }
    const d = Math.min(depth, 3), k = SHRINK[d];
    // Right edge PEEK[d] past the centred front card's, vertically centred on it.
    return { transform: `translate(${(w - c) / 2 + c + PEEK[d] - c * k}px, ${(c - c * k) / 2}px) scale(${k})`, zIndex: n - depth, opacity: depth > 2 ? 0 : 1,
      transitionDelay: `${collapsing ? (Math.min(n, 11) - 1 - Math.min(i, 10)) * 35 : Math.min(depth, 3) * 30}ms` };
  };

  return (
    <>
      <div ref={root} className={`mg-tripstack${expanded ? " is-grid" : ""}${dx ? " is-dragging" : ""}${fly ? " is-flying" : ""}`}
        style={{ height, "--s": scale } as CSSProperties} role="group" aria-label={expanded ? "全部行程" : "我的行程，左右滑动翻看"}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { gesture.current = null; setDx(0); }}
        onKeyDown={key}
        onClickCapture={e => { if (swallowClick.current) { swallowClick.current = false; e.preventDefault(); e.stopPropagation(); } }}>
        {trips.map((trip, i) => {
          const isFront = !expanded && i === front;
          const reachable = expanded || isFront;
          return (
            <div key={trip.id} role="button" tabIndex={reachable ? 0 : -1} aria-hidden={!reachable}
              aria-label={`${trip.title}，${trip.status}${!expanded && onExpand ? "，展开全部行程" : ""}`} data-trip={trip.id} style={{ ...place(i), width: c, "--i": i, ...(trip.photo ? { backgroundImage: `url("${trip.photo}")` } : null) } as CSSProperties}
              className={`mg-trip${trip.live ? " mg-trip--live" : ""}${trip.photo ? " mg-trip--photo" : ""}${isFront ? " is-front" : ""}`}
              onClick={() => activate(trip.id)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(trip.id); } }}>
              <div className="mg-trip__meta">{trip.live && <span className="mg-trip__dot" />}{trip.status}</div>
              <div>
                <h3 className="mg-trip__title">{trip.title}</h3>
                {trip.subtitle && <div className="mg-trip__sub">{trip.subtitle}</div>}
                {(trip.stops || trip.next) && (
                  <div className="mg-trip__foot">
                    {trip.stops && (
                      <span className="mg-trip__stops" aria-label={`已走过 ${trip.stops.done} / ${trip.stops.total} 天`}>
                        {Array.from({ length: trip.stops.total }, (_, d) => <i key={d} className={d < trip.stops!.done ? "done" : undefined} />)}
                      </span>
                    )}
                    {trip.next && <span>{trip.next}</span>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {/* Where the front card sits in the stack: dots while they fit on a line, a count beyond that. */}
      {n > 1 && (
        <div className={`mg-stack__count${expanded ? " is-away" : ""}`} aria-hidden="true">
          {n <= 8 ? trips.map((trip, i) => <i key={trip.id} className={i === front ? "on" : undefined} />) : <span>{front + 1} / {n}</span>}
        </div>
      )}
    </>
  );
}
