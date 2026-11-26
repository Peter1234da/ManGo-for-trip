"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, type ComponentProps, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { navigateTo, sheetReturnHref } from "./NavLink";
import { motionMs, motionToken, reducedMotion, resumeAnimations, reverseAnimations } from "./motion";

/*
 * Sheet (components/Sheet/README.md, mango-ui.js `sheet()`): rises on the sheet curve
 * with the scrim fading in. Dragging scrubs that same entrance timeline;
 * released past 25% of its height or faster than 0.6 px/ms it reverses to close,
 * otherwise it resumes opening. Navigation waits until the reverse completes.
 */

const SheetContext = createContext<{ close: (afterClose?: () => void) => void } | null>(null);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Invert the sheet's easing so scrubbing follows the finger pixel for pixel. */
function timeForPosition(progress: number, easing: string) {
  if (progress <= 0 || progress >= 1 || easing === "linear") return progress;
  const [x1, y1, x2, y2] = easing.match(/^cubic-bezier\(([^)]+)\)$/)?.[1].split(",").map(Number) ?? [0, 0, .58, 1];
  const curve = (t: number, a: number, b: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let low = 0, high = 1;
  for (let i = 0; i < 16; i++) {
    const t = (low + high) / 2;
    if (curve(t, y1, y2) < progress) low = t; else high = t;
  }
  return curve((low + high) / 2, x1, x2);
}

type SheetProps = {
  label: string;
  /** Distance from the top of the screen (Place 56px, Share 48px). */
  top?: number;
  /** Content of the head row: usually <SheetClose /> plus another button. */
  head?: ReactNode;
  headStyle?: CSSProperties;
  bodyStyle?: CSSProperties;
  children: ReactNode;
  /** Pinned under the scrolling body: the sheet's actions (Place: 换一个 / 导航过去). */
  footer?: ReactNode;
  /** Where to go once the sheet has closed (a sheet that is its own page). */
  closeHref?: string;
  onClose?: () => void;
};

export function Sheet({ label, top = 48, head, headStyle, bodyStyle, children, footer, closeHref, onClose }: SheetProps) {
  const router = useRouter();
  const sheet = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y0: number; dy: number; offset: number; last: [number, number][] } | null>(null);
  const entrance = useRef<Animation[]>([]);
  const duration = useRef(480);
  const easing = useRef("ease-out");
  const closed = useRef(false);

  useLayoutEffect(() => {
    const el = sheet.current, sc = scrim.current;
    if (!el || !sc) return;
    const d = motionMs("dur-sheet", 480), reduce = reducedMotion();
    duration.current = d;
    easing.current = motionToken("ease-sheet", "ease-out");
    entrance.current = [
      sc.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d, easing: motionToken("ease-out", "ease-out"), fill: "both" }),
      el.animate([{ transform: reduce ? "none" : "translateY(100%)", opacity: reduce ? 0 : 1 }, { transform: "translateY(0)", opacity: 1 }],
        { duration: d, easing: easing.current, fill: "both" }),
    ];
    return () => { entrance.current.forEach(animation => animation.cancel()); };
  }, []);

  // The caller usually passes onClose as a fresh arrow each render. Read it through a ref so close (and with it the
  // effect that makes the rest of the page inert and moves focus in) stays the same for the sheet's whole life:
  // otherwise every re-render of the caller re-ran that effect, pulling focus back and making a sheet opened on top
  // of this one inert.
  const exit = useRef({ onClose, closeHref });
  useEffect(() => { exit.current = { onClose, closeHref }; });
  const close = useCallback((afterClose?: () => void) => {
    const el = sheet.current, sc = scrim.current;
    if (closed.current || !el || !sc) return;
    closed.current = true;
    drag.current = null;
    void reverseAnimations(entrance.current).then(() => {
      if (!el.isConnected) return;
      if (afterClose) { afterClose(); return; }
      const { onClose: done, closeHref: href } = exit.current;
      done?.();
      if (href) router.push(sheetReturnHref(href)||href);
      else if (!done) { if (history.length > 1) router.back(); else router.push("/"); }
    });
  }, [router]);

  useEffect(() => {
    const el=sheet.current;if(!el)return;
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const outside=new Map<HTMLElement,boolean>();
    // Make the modal's surrounding branches inert without hiding its scrim.
    let branch:HTMLElement=el;
    while(branch.parentElement){
      for(const sibling of Array.from(branch.parentElement.children)){
        if(sibling!==branch&&sibling!==scrim.current&&sibling instanceof HTMLElement){outside.set(sibling,sibling.inert);sibling.inert=true;}
      }
      branch=branch.parentElement;if(branch===document.body)break;
    }
    const focusable=()=>Array.from(el.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter(node=>!node.inert&&node.getClientRects().length>0);
    const focusFirst=()=>{(focusable()[0]||el).focus({preventScroll:true});};
    focusFirst();
    const onKey=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.preventDefault();close();return;}
      if(e.key!=='Tab')return;
      const list=focusable(),first=list[0],last=list.at(-1);
      if(!first){e.preventDefault();el.focus();return;}
      if(e.shiftKey&&(document.activeElement===first||document.activeElement===el)){e.preventDefault();last?.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    };
    const onFocus=(event:FocusEvent)=>{if(!el.contains(event.target as Node))focusFirst();};
    document.addEventListener('keydown',onKey);document.addEventListener('focusin',onFocus);
    return()=>{document.removeEventListener('keydown',onKey);document.removeEventListener('focusin',onFocus);outside.forEach((inert,node)=>{node.inert=inert;});if(previous?.isConnected)previous.focus({preventScroll:true});};
  },[close]);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (closed.current || t.closest("button, input, textarea, select, a, .mg-toggle") || ((body.current?.scrollTop ?? 0) > 0 && body.current?.contains(t))) return;
    const time = Math.min(duration.current, Number(entrance.current[0]?.currentTime) || 0);
    entrance.current.forEach(animation => { animation.pause(); animation.currentTime = time; });
    const transform = getComputedStyle(e.currentTarget).transform;
    const offset = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
    drag.current = { y0: e.clientY, dy: 0, offset, last: [[performance.now(), e.clientY]] };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = drag.current, el = sheet.current, sc = scrim.current;
    if (!g || !el || !sc) return;
    g.dy = e.clientY - g.y0;
    const progress = clamp(1 - (g.offset + g.dy) / el.offsetHeight, 0, 1);
    const time = timeForPosition(progress, easing.current) * duration.current;
    entrance.current.forEach(animation => { animation.currentTime = time; });
    g.last.push([performance.now(), e.clientY]);
    if (g.last.length > 5) g.last.shift();
  };
  const release = (cancelled = false) => {
    const g = drag.current, el = sheet.current, sc = scrim.current;
    drag.current = null;
    if (!g || !el || !sc) return;
    const [ta, ya] = g.last[0], [tb, yb] = g.last[g.last.length - 1];
    const v = (yb - ya) / Math.max(1, tb - ta);
    if (!cancelled && (g.dy > el.offsetHeight * 0.25 || v > 0.6)) close();
    else resumeAnimations(entrance.current);
  };

  return (
    <SheetContext.Provider value={{ close }}>
      <div ref={scrim} className="mg-scrim" data-in="" onClick={() => close()} />
      <div
        ref={sheet}
        className="mg-sheet"
        data-in=""
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-label={label}
        style={{ top }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => release()}
        onPointerCancel={() => release(true)}
        onClickCapture={event => {
          if (closed.current) { event.preventDefault(); event.stopPropagation(); return; }
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
          if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
          const url = new URL(link.href);
          if (url.origin !== location.origin || url.href === location.href) return;
          event.preventDefault();
          close(() => navigateTo(router, url.pathname + url.search + url.hash));
        }}
      >
        <div className="mg-sheet__grabber" />
        {head !== undefined && <div className="mg-sheet__head" style={headStyle}>{head}</div>}
        <div ref={body} className="mg-sheet__body" style={bodyStyle}>{children}</div>
        {footer}
      </div>
    </SheetContext.Provider>
  );
}

/** Run a sheet action that leaves the page only after its exit animation. */
export function SheetAction({ onAction, ...props }: Omit<ComponentProps<typeof Button>, "href" | "onClick"> & { onAction: () => void }) {
  const sheet = useContext(SheetContext);
  return <Button {...props} onClick={() => sheet ? sheet.close(onAction) : onAction()} />;
}

/** The sheet's glass × button: plays the closing animation, then leaves. */
export function SheetClose({ label = "关闭" }: { label?: string }) {
  const sheet = useContext(SheetContext);
  return (
    <button type="button" className="mg-icon-btn mg-press" aria-label={label} onClick={() => sheet?.close()}>
      <Icon name="close" />
    </button>
  );
}
