"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { useTravel } from "@/components/mango/travel/TravelProvider";
import { Button, CloseBackIcon, Icon, IconButton, ListCell, ListGroup, NavLink, TopBar } from "@/components/mango";
import { cameFrom, transitionTo } from "@/components/mango/NavLink";
import { viewTransitions } from "@/components/mango/motion";
import { UserAvatar } from "@/components/mango/UserAvatar";
import { AvatarSettings, prepareAvatar } from "@/components/mango/screens/AvatarSettings";
import { SettingsContent } from "@/components/mango/screens/SettingsScreen";
import { ConversationsContent } from "@/components/mango/screens/ConversationsScreen";
import { cardPhoto, currentLibraryCard } from "@/components/mango/travel/catalog";
import { TripStack, type StackTrip } from "@/components/mango/TripStack";
import { useTripCards, type TripCard } from "@/components/mango/TripJournal";

const DAY = 86_400_000;
/** Where the profile was when the user left it for `to`. Read once on arrival, and used only when they are coming
 *  straight back from that page; any other way in (the avatar on home, a reload) opens the profile at its top. */
const VIEW_KEY = "mango-profile-view";
type Panel = "conversations" | "favorites" | "settings" | "avatar";
type ProfileView = { to: string; expanded: boolean; lift: number; front: number; scroll: number; panel?: Panel | null };
const PANEL_TITLES: Record<Panel, string> = { conversations: "对话记录", favorites: "收藏", settings: "设置", avatar: "修改头像" };

/** A saved trip as a stack card: when it sets off, where it goes, and how far along it is once under way. */
function stackTrip(card: TripCard, today: number): StackTrip {
  const start = card.start ? Date.parse(`${card.start}T00:00:00`) : NaN;
  const gone = Number.isNaN(start) ? -1 : Math.floor((today - start) / DAY);
  const live = gone >= 0 && gone < card.days, over = gone >= card.days;
  const [, m, d] = card.start?.split("-") || [];
  return {
    id: card.id, title: card.title.split(" · ")[0], live,
    status: live ? `旅途中 · 第 ${gone + 1} 天` : card.start ? `${Number(m)}月${Number(d)}日${over ? " · 已走完" : "出发"}` : "还没定日期",
    subtitle: card.cities.length ? card.cities.join(" · ") : undefined,
    stops: card.days > 1 && card.days <= 21 ? { total: card.days, done: live ? gone : over ? card.days : 0 } : undefined,
    next: `${card.days} 天${card.itemCount ? ` · ${card.itemCount} 个安排` : ""}`,
    photo: card.photo,
  };
}

/** 个人主页 — from the design system canvas, Profile.dc.html. 我的行程 is the TripStack: swipe through it, or
 *  tap it and the cards fly out into a grid while the rest of the page steps aside; a card in the grid opens its trip. 对话记录, 收藏 and 设置 open the same
 *  way, in place: the row grows into the page, its title fades into the top bar, and the header lifts off while
 *  the trips sink. The top-left × turns into ‹, and going back plays it all in reverse. */
export function ProfileScreen() {
  const { state, account, guest, loadTrip, chatHref, updateAvatar } = useTravel(), router = useRouter();
  // Tapping the avatar goes straight to the photo album: whatever is picked becomes the avatar, no preset step in between.
  const album = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false), [avatarNote, setAvatarNote] = useState("");
  const takeAlbumPhoto = async (file?: File) => {
    if (!file) return;
    setAvatarBusy(true); setAvatarNote("");
    try { await updateAvatar({ kind: "custom", dataUrl: await prepareAvatar(file) }); }
    catch (error) { setAvatarNote((error as Error).message); }
    finally { setAvatarBusy(false); }
  };
  const [panel, setPanel] = useState<Panel | null>(null);
  const { trips, cards } = useTripCards(), [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState(false), [lift, setLift] = useState(0), [collapsing, setCollapsing] = useState(false);
  const head = useRef<HTMLDivElement>(null), screen = useRef<HTMLDivElement>(null);
  const front = useRef(0), pendingScroll = useRef<number | null>(null);
  const [initialFront, setInitialFront] = useState(0), [restoring, setRestoring] = useState(false);
  useEffect(() => {
    let saved: ProfileView | null = null;
    try { saved = JSON.parse(sessionStorage.getItem(VIEW_KEY) || "null"); sessionStorage.removeItem(VIEW_KEY); } catch { /* Start fresh. */ }
    if (!saved || saved.to !== cameFrom()) return;
    const view = saved, frame = requestAnimationFrame(() => {
      // Put everything straight back without replaying the fly-out.
      setRestoring(true); setExpanded(view.expanded); setPanel(view.panel ?? null); setLift(view.lift || head.current?.offsetHeight || 0); setInitialFront(view.front);
      front.current = view.front; pendingScroll.current = view.scroll;
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const [today] = useState(() => new Date().setHours(0, 0, 0, 0));
  // A trip under way always sits on top; the rest stay newest first.
  const stack = useMemo(() => { const all = cards.map(card => stackTrip(card, today)); return [...all.filter(t => t.live), ...all.filter(t => !t.live)]; }, [cards, today]);
  // Once the trips are back in place, scroll to where the user was and let motion resume.
  useEffect(() => {
    if (!restoring || trips === null) return;
    const frame = requestAnimationFrame(() => {
      if (pendingScroll.current !== null) screen.current?.scrollTo({ top: pendingScroll.current });
      pendingScroll.current = null;
      requestAnimationFrame(() => setRestoring(false));
    });
    return () => cancelAnimationFrame(frame);
  }, [restoring, trips]);
  const openTrip = async (id: string) => {
    setNotice("");
    remember("/trip");
    try { await loadTrip(id); } catch (e) { setNotice((e as Error).message); return; }
    // The tapped card opens into the canvas: it and the canvas share a name for the length of the change.
    const card = document.querySelector<HTMLElement>(`[data-trip="${CSS.escape(id)}"]`);
    const href = `/trip?trip=${encodeURIComponent(id)}`;
    if (!card || state.settings.reduced || matchMedia("(prefers-reduced-motion: reduce)").matches) { router.push(href); return; }
    card.style.viewTransitionName = "mg-trip-open";
    transitionTo(router, href, "mgOpen");
  };
  /** Keeps where the user is, so coming back from a trip or a place lands right here. */
  const remember = (to: string) => {
    try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({ to: new URL(to, location.href).pathname, expanded, lift, front: front.current, scroll: screen.current?.scrollTop ?? 0, panel } satisfies ProfileView)); } catch { /* Back still works, from the top. */ }
  };
  /** Opens or closes a panel as one view transition. Only while it runs are the row, the panel and the parts that
   *  step aside given names, so page pushes elsewhere keep animating the page as a whole. */
  const showPanel = (next: Panel | null) => {
    const root = document.documentElement, apply = () => { flushSync(() => setPanel(next)); screen.current?.scrollTo({ top: 0 }); };
    const reduce = state.settings.reduced || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !viewTransitions() || root.dataset.mgNav !== undefined) { apply(); return; }
    root.dataset.mgPanel = next ?? panel ?? "";
    const transition = document.startViewTransition(apply);
    transition.ready.catch(() => {});
    transition.finished.catch(() => {}).finally(() => { delete root.dataset.mgPanel; });
  };
  const back = () => { if (panel) showPanel(null); else if (expanded) toggle(); };
  const toggle = () => {
    // The trips section rises into the space the header leaves, so the grid starts near the top.
    if (!expanded) { setLift(head.current?.offsetHeight ?? 0); screen.current?.scrollTo({ top: 0, behavior: "smooth" }); }
    else { setCollapsing(true); window.setTimeout(() => setCollapsing(false), 900); screen.current?.scrollTo({ top: 0, behavior: "smooth" }); }
    setExpanded(!expanded);
  };
  const backRef = useRef(back);
  useEffect(() => { backRef.current = back; });
  useEffect(() => {
    if (!expanded && !panel) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") backRef.current(); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [expanded, panel]);
  return (
    <div ref={screen} className={`mg mg-screen mg-page mg-page--sheet mgs-profile${expanded ? " is-expanded" : ""}${restoring ? " is-restoring" : ""}`}>
      {/* One button, two jobs: on the profile it leaves for home (×); inside 全部 it steps back out (‹), and the
          strokes slide between the two shapes as the view changes. */}
      <TopBar lead={<IconButton label={expanded || panel ? "返回" : "回到首页"} href={chatHref()} onClick={e => { if (expanded || panel) { e.preventDefault(); back(); } }}><CloseBackIcon back={expanded || !!panel} /></IconButton>}
        title={panel ? <div className="mg-profile__panel-title">{PANEL_TITLES[panel]}</div> : undefined} />
      {panel ? (
        <section className="mg-profile__panel" aria-label={PANEL_TITLES[panel]}>
          {panel === "avatar" ? <AvatarSettings /> : panel === "settings" ? <SettingsContent /> : panel === "conversations" ? <ConversationsContent onLeave={remember} /> : <FavoritesPanel onLeave={() => remember("/place")} onDiscover={() => router.push("/discover")} />}
        </section>
      ) : (
      <>
      <div className="mg-profile__body">
        <div ref={head} className="mg-profile__head" aria-hidden={expanded || undefined}>
          <input ref={album} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="从相册选择头像" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void takeAlbumPhoto(file); }} />
          <button type="button" className={`mg-profile__avatar mg-press${avatarBusy ? " is-busy" : ""}`} aria-label="从相册选一张照片当头像" disabled={avatarBusy || !account} onClick={() => album.current?.click()}><UserAvatar avatar={account?.avatar} /><span className="mg-profile__avatar-badge" aria-hidden="true"><Icon name="camera" size={13} /></span></button>
          {guest && <span className="mg-profile__guest">游客试用</span>}
          <b className="mg-profile__name">我的旅行</b>
          <span className="mg-lede mg-profile__count">{trips === null ? "" : trips.length ? `已保存 ${trips.length} 个行程` : "还没有保存的行程"}</span>
          {(avatarBusy || avatarNote) && <span className="mg-profile__avatar-note" role={avatarNote ? "alert" : "status"}>{avatarBusy ? "正在换头像…" : avatarNote}</span>}
        </div>
        <section className="mg-profile__trips" style={{ transform: expanded ? `translateY(${-lift}px)` : undefined }}>
          <h2 className="mg-h2">我的行程</h2>
          {trips !== null && (stack.length
            ? <div className="mg-profile__stack"><TripStack key={initialFront} trips={stack} expanded={expanded} collapsing={collapsing} initialFront={initialFront} onFrontChange={index => { front.current = index; }} onExpand={stack.length > 1 ? () => { if (!expanded) toggle(); } : undefined} onOpen={id => { void openTrip(id); }} /></div>
            : <div className="mg-emptytrips">
                {/* Blank cards in the stack's own shape: tapped, they spread into a hand where saved trips would fly apart, and say so. --n is each card's place in the hand. */}
                <div className="mg-emptystack" role="button" tabIndex={expanded ? -1 : 0} aria-label={expanded ? undefined : "我的行程，暂无行程"} aria-hidden={expanded || undefined}
                  onClick={() => { if (!expanded) toggle(); }} onKeyDown={e => { if (!expanded && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggle(); } }}>
                  <div className="mg-trip mg-emptystack__back mg-emptystack__back--4" style={{ "--n": -2 } as CSSProperties} />
                  <div className="mg-trip mg-emptystack__back mg-emptystack__back--3" style={{ "--n": -1 } as CSSProperties} />
                  <div className="mg-trip mg-emptystack__back mg-emptystack__back--2" style={{ "--n": 0 } as CSSProperties} />
                  <div className="mg-trip mg-emptystack__back mg-emptystack__back--1" style={{ "--n": 1 } as CSSProperties} />
                  <div className="mg-trip mg-trip--live mg-emptystack__front" style={{ "--n": 2 } as CSSProperties}>
                    <div className="mg-trip__meta">第一段旅程</div>
                    <div><h3 className="mg-trip__title">这周住哪儿？</h3><div className="mg-trip__sub">一晚好酒店，就是一次旅行</div></div>
                  </div>
                </div>
                <div className="mg-emptytrips__prompt" inert={!expanded}>
                  <p>暂无行程，快去创建第一段旅程吧</p>
                  <Button variant="primary" onClick={() => { remember("/"); router.push("/"); }}>开始规划</Button>
                </div>
              </div>)}
          {notice && <p role="status" className="mg-note">{notice}</p>}
        </section>
        <div className="mg-profile__rest" aria-hidden={expanded || undefined}>
          <ListGroup>
            <ListCell className="mg-profile__row--conversations" title="对话记录" arrow="chevron" onClick={() => showPanel("conversations")} />
            <ListCell className="mg-profile__row--favorites" title="收藏" value={state.favorites.length ? `${state.favorites.length} 个地方` : undefined} arrow="chevron" onClick={() => showPanel("favorites")} />
            <ListCell className="mg-profile__row--settings" title="设置" arrow="chevron" onClick={() => showPanel("settings")} />
          </ListGroup>
        </div>
      </div>
      </>
      )}
    </div>
  );
}

/** The places the user saved, two to a row with their photographs; a tap opens the place. */
function FavoritesPanel({ onLeave, onDiscover }: { onLeave(): void; onDiscover(): void }) {
  const { state } = useTravel();
  if (!state.favorites.length) return (
    <div className="mg-profile__empty-panel">
      <Icon name="heart" size={28} />
      <b>还没有收藏的地方</b>
      <span>去发现页逛逛，看到喜欢的点一下心形。</span>
      <Button onClick={onDiscover}>去逛逛</Button>
    </div>
  );
  return (
    <div className="mg-profile__favorites">
      {state.favorites.map(saved => {
        const card = currentLibraryCard(saved), photo = cardPhoto(card.id) || cardPhoto(card.imageKey || "");
        return (
          <NavLink key={card.id} href={`/place?card=${encodeURIComponent(card.id)}`} className="mg-profile__favorite mg-press" onClick={onLeave}>
            <span className="mg-profile__favorite-photo">{photo?.src ? <img src={photo.src} alt="" loading="lazy" /> : <Icon name="pin" size={22} />}</span>
            <b>{card.title}</b>
            <span>{card.cityName}</span>
          </NavLink>
        );
      })}
    </div>
  );
}
