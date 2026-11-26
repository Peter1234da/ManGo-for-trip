"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { reducedMotion, viewTransitions } from "./motion";

/*
 * Page push (设计规范 · 动效): a new page slides in from the right while the old one
 * recedes 30% and dims; the profile comes in from the left. Back links run it in
 * reverse. Uses the View Transitions API where the browser has it (CSS in mango.css);
 * elsewhere the link just navigates.
 */

export type NavDirection = "forward" | "back" | "left" | "left-back" | "sheet";

/** The profile lives "to the left" of home: entering it comes from the left. */
const LEFT_ROUTES = new Set(["/me"]);
/** Pages that are a sheet rise on their own (Sheet), so they skip the page push. */
const SHEET_ROUTES = new Set(["/place", "/share"]);

let sheetOpener:{route:string;pathname:string;href:string;sheet:string}|null=null;
/** How the next page should come in when no view transition carries it (iPhone, or a plain router.push). */
let pendingEnter: NavDirection | null = null;
export function sheetReturnHref(fallback?:string){return sheetOpener&&typeof location!=='undefined'&&sheetOpener.sheet===location.pathname?sheetOpener.route:fallback;}
/** Deferred menu/sheet actions still record where a newly opened sheet belongs. */
export function navigateTo(router: ReturnType<typeof useRouter>, href: string) {
  const destination = new URL(href, location.href).pathname;
  if (SHEET_ROUTES.has(destination)) sheetOpener = { route: location.pathname + location.search, pathname: location.pathname, href, sheet: destination };
  pendingEnter = SHEET_ROUTES.has(destination) ? "sheet" : directionFor(destination, undefined, location.pathname);
  router.push(href);
}

let settle: (() => void) | null = null;
/** The in-app page before this one (path and query), so a back button can return to exactly where the user was.
 *  Empty after a reload or a deep link, when there is nothing of ours to go back to. Navigating to it, rather than
 *  stepping back through history, stays right even when a page has pushed extra entries of its own. */
let previousPath: string | null = null, currentPath: string | null = null, currentHref: string | null = null;

/** Mounted once in the root layout: tells a running transition the new page is in. */
export function NavTransitionSignal() {
  const pathname = usePathname();
  useEffect(()=>{
    const viewport=window.visualViewport;if(!viewport)return;
    const root=document.documentElement;
    // The visible area's height and how far the browser has scrolled it (iOS scrolls the page when the keyboard opens),
    // so a screen pinned with position: fixed can follow it: see .mgs-login.
    const update=()=>{if(viewport.scale===1){root.style.setProperty('--mg-viewport-height',`${viewport.height}px`);root.style.setProperty('--mg-viewport-top',`${viewport.offsetTop}px`);}else{root.style.removeProperty('--mg-viewport-height');root.style.removeProperty('--mg-viewport-top');}};
    update();viewport.addEventListener('resize',update);viewport.addEventListener('scroll',update);
    return()=>{viewport.removeEventListener('resize',update);viewport.removeEventListener('scroll',update);root.style.removeProperty('--mg-viewport-height');root.style.removeProperty('--mg-viewport-top');};
  },[]);
  // Pages that change without a view transition still slide or fade in, with a plain CSS animation on the new
  // screen (mango.css, data-mg-enter). iPhone gets this instead of view transitions, which WebKit sometimes paints blank.
  useEffect(() => {
    const root = document.documentElement, first = currentPath === null, direction = pendingEnter;
    pendingEnter = null;
    if (first || root.dataset.mgNav !== undefined || direction === "sheet" || reducedMotion()) return;
    root.dataset.mgEnter = direction ?? "fade";
    const timer = window.setTimeout(() => { delete root.dataset.mgEnter; }, 450);
    return () => { window.clearTimeout(timer); delete root.dataset.mgEnter; };
  }, [pathname]);
  useEffect(() => {
    if (currentPath !== pathname) { previousPath = currentHref; currentPath = pathname; }
    currentHref = location.pathname + location.search;
    settle?.();
    settle = null;
    const opener=sheetOpener;
    if(!opener||SHEET_ROUTES.has(pathname))return;
    sheetOpener=null;if(opener.pathname!==pathname)return;
    const restore=()=>{
      const link=Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).find(node=>node.getAttribute('href')===opener.href);
      if(!link)return false;link.focus();return true;
    };
    if(restore())return;
    const observer=new MutationObserver(()=>{if(restore())observer.disconnect();});
    observer.observe(document.body,{childList:true,subtree:true});
    const timer=setTimeout(()=>observer.disconnect(),2000);
    return()=>{observer.disconnect();clearTimeout(timer);};
  }, [pathname]);
  return null;
}

/** Moves to `href` inside a view transition styled by a data attribute on <html> (e.g. `mgOpen` →
 *  `data-mg-open`), holding the old picture until the new page is in. Without the API it simply navigates.
 *  `prepare` runs first, behind that held picture; if it throws, the navigation is left to whoever threw. */
export function transitionTo(router: ReturnType<typeof useRouter>, href: string, attribute: string, prepare?: () => Promise<void>) {
  const move = async (done?: () => void) => {
    try { await prepare?.(); } catch { done?.(); return; }
    if (done) {
      settle = done;
      setTimeout(done, 1500); // never hold the old snapshot if the route is slow
    }
    router.push(href);
  };
  if (!viewTransitions()) { void move(); return; }
  const root = document.documentElement;
  root.dataset[attribute] = "";
  const transition = document.startViewTransition(() => new Promise<void>((resolve) => { void move(resolve); }));
  transition.ready.catch(() => {});
  transition.finished.catch(() => {}).finally(() => { delete root.dataset[attribute]; });
}

/** The path of the page of ours the user just arrived from, or null after a reload or deep link. Safe to call from a
 *  page's first effect, whether or not NavTransitionSignal has recorded this arrival yet. */
export function cameFrom() {
  if (typeof location === "undefined") return null;
  const previous = currentPath === location.pathname ? previousPath : currentHref;
  return previous ? new URL(previous, location.href).pathname : null;
}

function returnPath(pathname: string) {
  return previousPath && new URL(previousPath, location.href).pathname !== pathname ? previousPath : null;
}

function directionFor(href: string, label: string | undefined, from: string): NavDirection {
  const isBack = /^(返回|回到|收起)/.test(label ?? "");
  if (SHEET_ROUTES.has(href)) return "sheet";
  if (isBack) return LEFT_ROUTES.has(from) ? "left-back" : "back";
  return LEFT_ROUTES.has(href) ? "left" : "forward";
}

type NavLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  /** Defaults from the link: back labels (返回 / 回到 …) reverse; /me comes from the left. */
  direction?: NavDirection;
  /** Return to the page of ours the user came from, so they land where they left off (the stack card or grid
   *  they opened, its scroll); `href` is only the way out after a reload or deep link. */
  historyBack?: boolean;
};

export function NavLink({ href, direction, historyBack, onClick, ...rest }: NavLinkProps) {
  const router = useRouter();
  const pathname = usePathname();

  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if ((e.currentTarget.target && e.currentTarget.target !== "_self") || e.currentTarget.hasAttribute("download")) return;
    const destination=new URL(href,location.href).pathname;
    if(SHEET_ROUTES.has(destination))sheetOpener={route:location.pathname+location.search,pathname,href,sheet:destination};
    // Every plain tap is routed here, never left to <Link>: in vinext 1.0.0-beta.5 <Link>'s own click handler
    // prevents the browser's navigation and then fails to load its navigation chunk, so on iPhone (no view
    // transitions, so <Link> handled the tap) nothing happened at all. The router itself navigates fine.
    e.preventDefault();
    const dir = direction ?? directionFor(destination, rest["aria-label"], pathname);
    if (!viewTransitions() || href === pathname) {
      const back = historyBack ? returnPath(pathname) : null;
      pendingEnter = back ? (LEFT_ROUTES.has(new URL(back, location.href).pathname) ? "left-back" : "back") : dir;
      router.push(back ?? href);
      return;
    }
    // A sheet rises on its own when it mounts (Sheet), so it needs no page push.
    if (dir === "sheet") { router.push(href); return; }
    const back = historyBack ? returnPath(pathname) : null;
    const root = document.documentElement;
    root.dataset.mgNav = back ? (LEFT_ROUTES.has(new URL(back, location.href).pathname) ? "left-back" : "back") : dir;
    const transition = document.startViewTransition(
      () => new Promise<void>((resolve) => {
        settle = resolve;
        setTimeout(resolve, 1500); // never hold the old snapshot if the route is slow
        router.push(back ?? href);
      }),
    );
    // A transition the browser skips (tab hidden, another one started) rejects `ready`; navigation still happens.
    transition.ready.catch(() => {});
    transition.finished.catch(() => {}).finally(() => { delete root.dataset.mgNav; });
  };

  // vinext 1.0.0-beta.5 bundles <Link>'s own prefetch against a renamed chunk ("ee is not a function"), so it never
  // prefetched anything and every tap waited a full round trip through the tunnel. The router's prefetch works:
  // plain pages are fetched once the link is on screen and the browser is idle; pages with a query (one trip, one
  // place) only when the finger or pointer reaches the link, so a long list does not flood the connection.
  useEffect(() => {
    if (href.includes("?") || href.startsWith("http")) return;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 300));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const handle = idle(() => { try { router.prefetch(href); } catch { /* prefetch is only a speed-up */ } });
    return () => cancel(handle as number);
  }, [href, router]);
  const warm = () => { try { router.prefetch(href); } catch { /* prefetch is only a speed-up */ } };

  return <Link href={href} prefetch={false} onClick={go} onPointerEnter={warm} onPointerDown={warm} onFocus={warm} {...rest} />;
}
