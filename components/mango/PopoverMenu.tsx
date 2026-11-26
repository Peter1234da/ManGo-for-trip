"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "./Icon";
import { motionMs, motionToken, reducedMotion, resumeAnimations, reverseAnimations } from "./motion";
import { navigateTo } from "./NavLink";

export type MenuItem = {
  label: string;
  icon?: IconName;
  href?: string;
  onSelect?: () => void;
  /** File pickers need the original click activation, before the closing animation. */
  immediate?: boolean;
  danger?: boolean;
  /** One of a set of choices (Select): marked with a tick and announced as checked. */
  selected?: boolean;
};

type PopoverMenuProps = {
  /** The button the menu grows out of; it fades while the menu is open. */
  anchor: RefObject<HTMLElement | null>;
  /** Box the menu lines up with, when not the button (the composer's + menu sits on the whole bar). */
  placeAgainst?: RefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: MenuItem[];
  label?: string;
  /** Fixed width as drawn in the screens (236px for +, 214px for ⋯); content width when omitted. */
  width?: number;
};

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * Menu that morphs out of its trigger (mango-ui.js `popover()`): it starts at the
 * trigger's size, blurred and transparent, and springs open into the popover;
 * closing shrinks it back into the trigger. Placed inside the screen (.mg-screen).
 */
export function PopoverMenu({ anchor, placeAgainst, open, onOpenChange, items, label, width }: PopoverMenuProps) {
  const router = useRouter();
  const [mounted, setMounted] = useState(open);
  const menu = useRef<HTMLDivElement>(null);
  const entrance = useRef<Animation[]>([]), closing = useRef(false), action = useRef<(() => void) | null>(null);

  // Mount when opening; unmounting waits for the closing animation.
  if (open && !mounted) setMounted(true);

  const host = anchor.current?.closest<HTMLElement>(".mg-screen") ?? null;

  useLayoutEffect(() => {
    const el = menu.current, trigger = anchor.current;
    if (!mounted) { entrance.current.forEach(animation => animation.cancel()); entrance.current = []; return; }
    if (!open || !el || !trigger) return;
    closing.current = false;
    action.current = null;
    if (entrance.current.length) {
      resumeAnimations(entrance.current);
      return;
    }
    const hostEl = el.offsetParent as HTMLElement | null;
    const tr = trigger.getBoundingClientRect();
    const pr = (placeAgainst?.current ?? trigger).getBoundingClientRect();
    const hr = hostEl ? hostEl.getBoundingClientRect() : new DOMRect(0, 0, innerWidth, innerHeight);
    const w = el.offsetWidth, h = el.offsetHeight;
    const below = tr.top - hr.top < hr.height / 2;
    const right = tr.left + tr.width / 2 - hr.left > hr.width / 2;
    const left = clamp(right ? pr.right - hr.left - w : pr.left - hr.left, 8, hr.width - w - 8);
    const top = clamp(below ? pr.top - hr.top : pr.bottom - hr.top - h, 8, hr.height - h - 8);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.transformOrigin = `${tr.left + tr.width / 2 - hr.left - left}px ${tr.top + tr.height / 2 - hr.top - top}px`;

    const seed = { transform: `scale(${(tr.width / w).toFixed(3)}, ${(tr.height / h).toFixed(3)})`, borderRadius: `${w / 2}px / ${h / 2}px`, opacity: 0, filter: "blur(6px)" };
    const full = { transform: "none", borderRadius: motionToken("radius-popover", "24px"), opacity: 1, filter: "blur(0px)" };
    const reduce = reducedMotion();

    entrance.current = [trigger.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: motionMs("dur-fast", 180), fill: "both" }),
      el.animate(reduce ? [{ opacity: 0 }, { opacity: 1 }] : [seed, full],
      { duration: motionMs("dur-morph", 380), easing: motionToken("ease-spring", "ease-out"), fill: "both" }),
      ...Array.from(el.children).map((kid, i) => kid.animate(
      [{ opacity: 0, transform: `translateY(${reduce ? 0 : below ? -6 : 6}px)` }, { opacity: 1, transform: "none" }],
      { duration: motionMs("dur-base", 300), delay: reduce ? 0 : 70 + i * 28, easing: motionToken("ease-out", "ease-out"), fill: "both" }))];
    const frame = requestAnimationFrame(() => (el.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open, mounted, anchor, placeAgainst]);

  useEffect(() => {
    const el = menu.current, trigger = anchor.current;
    if (open || !mounted || !el || !trigger) return;
    let active = true;
    closing.current = true;
    void reverseAnimations(entrance.current).then(() => {
      if (!active || !el.isConnected) return;
      const afterClose = action.current; action.current = null;
      setMounted(false);
      trigger.focus({ preventScroll: true });
      afterClose?.();
    });
    return () => { active = false; };
  }, [open, mounted, anchor]);
  useEffect(() => () => { entrance.current.forEach(animation => animation.cancel()); }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !anchor.current?.contains(t)) onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange, anchor]);

  if (!mounted || !host) return null;
  return createPortal(
    <><div className="mg-popover-scrim" aria-hidden="true" onPointerDown={() => onOpenChange(false)} />
    <div ref={menu} className="mg-popover" data-in="" role="menu" aria-label={label} inert={!open} style={width ? { width } : undefined}>
      {items.map((item) => {
        const className = item.danger ? "mg-menu-item mg-menu-item--danger" : "mg-menu-item";
        const body = <>{item.icon && <Icon name={item.icon} />}<span>{item.label}</span>{item.selected !== undefined && <span className="mg-menu-item__tick">{item.selected && <Icon name="check" size={18} />}</span>}</>;
        const role = item.selected !== undefined ? "menuitemradio" : "menuitem";
        const select = () => {
          if (closing.current) return;
          closing.current = true;
          if (item.immediate) item.onSelect?.();
          action.current = () => { if (!item.immediate) item.onSelect?.(); if (item.href) navigateTo(router, item.href); };
          onOpenChange(false);
        };
        return item.href
          ? <a key={item.label} href={item.href} className={className} role="menuitem" onClick={event => { if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); select(); }}>{body}</a>
          : <button key={item.label} type="button" className={className} role={role} aria-checked={item.selected} onClick={select}>{body}</button>;
      })}
    </div></>,
    host,
  );
}
