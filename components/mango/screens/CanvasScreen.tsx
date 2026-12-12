"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Composer, EmptyState, Icon, IconButton, MoreMenuButton, NavLink, TopBar } from "@/components/mango";
import type { MenuItem } from "@/components/mango/PopoverMenu";
import { useTravel } from "../travel/TravelProvider";
import type { Trip } from "../travel/types";
import { assetPresentation, buildCanvasModel, createAmapRouteResolver, createDragController, refreshTransport, type CanvasNode, type DragPreview, type DragSource, type EditorCommand, type TripEditor, type TravelLibrary, type TripItem, type TransportMode } from "../travel/CanvasKit";
import { useTravelCatalog } from "../travel/catalog";
import { useCanvasViewport, ZOOM_MAX, ZOOM_MIN } from "../travel/useCanvasViewport";
import { SaveTripDialog } from "../SaveTripDialog";
import { completeLegs, estimateMinutes, fillTravelTimes, legKm } from "../travel/verify";
import { reducedMotion } from "../motion";
import { navigateTo } from "../NavLink";
import { useAnimatedPresence } from "../useAnimatedPresence";
import { ConflictPanel } from '../travel/ConflictPanel';
import { canvasConstraints } from "../travel/feasibility";
import { downloadOfflineTrip } from "../travel/offline";
import { CanvasMap } from "../travel/CanvasMap";

const modes: Record<TransportMode, string> = { unknown: "怎么去？", walk: "步行", bicycle: "骑行", car: "驾车", taxi: "打车", bus: "公交", metro: "地铁", train: "列车", flight: "飞机", ferry: "轮渡" };
/** Line icons for each way of travelling, drawn like the canvas lab's tags. */
const MODE_ICON: Record<TransportMode, string> = {
  walk: '<circle cx="13.5" cy="4.3" r="1.8"/><path d="M12.6 8.3L11 14l-2.6 6.5M11 14l3.2 2.6.8 3.9M12.6 8.3l-3.3 1.9-1.1 2.9M12.6 8.3l2.6 3.1 2.6.7"/>',
  bicycle: '<circle cx="5.5" cy="16.5" r="3.6"/><circle cx="18.5" cy="16.5" r="3.6"/><path d="M5.5 16.5h7L16 10l2.5 6.5M5.5 16.5L10 10h6M10 10l2.5 6.5M8.5 7.5h3M16 10l-1.2-3.2h2.4"/>',
  car: '<path d="M4 16v-4l2-5h12l2 5v4zM4 16v2M20 16v2M4 12h16"/>',
  taxi: '<path d="M4 16v-4l2-5h12l2 5v4zM4 16v2M20 16v2M4 12h16M10 4h4"/>',
  bus: '<rect x="5" y="4" width="14" height="14" rx="3"/><path d="M5 11h14M8 18v2M16 18v2"/>',
  metro: '<path d="M7 17.5a3 3 0 01-3-3V8a5 5 0 015-5h6a5 5 0 015 5v6.5a3 3 0 01-3 3z"/><path d="M4 10.5h16M10 6.3h4M8 14.2h.1M16 14.2h.1M8.5 17.5L6 21M15.5 17.5L18 21M7.2 19.5h9.6"/>',
  train: '<rect x="6" y="3" width="12" height="14" rx="3"/><path d="M6 10h12M9 20l-1.5 1.5M15 20l1.5 1.5"/>',
  flight: '<path d="M10.5 13.5L4 11l1-2 7 1 4-5a1.6 1.6 0 012.5 2l-4 4.5 1 7-2 1-2.5-6.5z"/>',
  ferry: '<path d="M4 15l1.5 4h13L20 15zM7 15V9h10v6M12 9V5M3 21c1.5 1 3 1 4.5 0s3-1 4.5 0 3 1 4.5 0 3-1 4.5 0"/>',
  unknown: '<path d="M9.5 9a2.5 2.5 0 115 .5c0 1.5-2.5 2-2.5 3.5M12 17v.1"/>',
};
/** The six choices in the 怎么去 grid, three to a row: the canvas lab's order, with 地铁 in place of 列车. */
const LEG_CHOICES: TransportMode[] = ["walk", "bicycle", "taxi", "car", "bus", "metro"];
function ModeIcon({ mode }: { mode: TransportMode }) {
  return <svg className="mg-mode-icon" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: MODE_ICON[mode] || MODE_ICON.unknown }} />;
}
const conflictCodes = new Set(["locked_time_conflict", "day_overflow", "venue_closed", "opening_hours_conflict"]);
/** One short line on the stop itself; the full sentence stays in its tooltip. */
const conflictNote: Record<string, string> = { locked_time_conflict: "按前面的安排会晚到", day_overflow: "排到第二天去了", venue_closed: "这天不开门", opening_hours_conflict: "不在开放时间里" };
const clone = <T,>(value: T): T => structuredClone(value);
import { PERIODS as periods, clock } from "@/components/mango/travel/time";
const lasting = (minutes: number) => minutes < 60 ? `${Math.round(minutes)} 分钟` : `${Math.floor(minutes / 60)} 小时${Math.round(minutes % 60) ? ` ${Math.round(minutes % 60)} 分` : ""}`;
/** Journey stop layout: route and number in the left 44px, text in the middle, the photo or sketch on the right. */
const STOP = { number: 17, inset: 44, hold: 380, slop: 8 };

type LegSource = { id: string; title: string; url: string };
function legSourceLinks(value: unknown): LegSource[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 4).flatMap(source => {
    try {
      const url = new URL(source.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return [];
      return [{ id: String(source.id), title: source.provider === 'flyai' ? '飞猪实时查询' : String(source.title || url.hostname), url: url.href }];
    } catch { return []; }
  });
}

const placeName = (item: CanvasNode["item"]) => { const name = (item.location as { name?: unknown } | undefined)?.name; return typeof name === "string" ? name : ""; };
/** Generic activity sketch for stops without a matched photo; it never stands for a real sight. */
function motifFor(item: CanvasNode["item"]) {
  const name = `${item.name || ""} ${placeName(item)}`;
  if (/咖啡|茶馆|喝茶/.test(name)) return "motif-coffee";
  if (item.type === "wake" || /睡|自然醒|早餐后休息/.test(name)) return "motif-wake";
  if (/入住|酒店|民宿|宾馆|客栈|住处|安顿|放行李|歇一歇/.test(name)) return "motif-stay";
  // Airports get the plane; the canvas falls back to the train motif if that sketch is missing.
  if (/机场|航站楼|航班/.test(name)) return "transport-flight";
  if (item.type === "leave" || /抵达|出发|返程|车站|高铁/.test(name)) return "motif-train";
  if (item.type === "food" || /早[饭餐]|午[饭餐]|晚[饭餐]|小吃|米线|吃点|觅食/.test(name)) return "motif-meal";
  if (/湖|江|河|海|水边|沙滩|码头/.test(name)) return "motif-water";
  return item.location ? "motif-landscape" : "motif-map";
}

/** One or two lines of how to enjoy a stop: 团团's own note on the card when it says more than the time of day
 *  ("上午从龙龛码头进，沿湖骑到磻溪S湾", "先在住处附近坐一会"), else, for a sight, the knowledge base's best time and why
 *  or its 看点. A note that is only a time ("中午") shows nothing. */
function playNote(item: CanvasNode["item"]) {
  // The card already shows the clock, so a leading "14:00 建议" is dropped from the note.
  const hint = String(item.time || "").replace(/^【待核实】\s*/, "").replace(/^\d{1,2}[:：]\d{2}\s*/, "").replace(/^(?:建议|可以)\s*/, "").trim();
  const said = hint.replace(/^(?:早上|清晨|上午|中午|午后|下午|傍晚|晚上|夜里)\s*/, "").replace(/^[\d一二三四五六七八九十两半点:：]+(?:左右)?(?:出门|出发|到)?$/, "");
  if (said.length >= 6) return hint.replace(/^(?:早上|清晨|上午|中午|午后|下午|傍晚|晚上|夜里)(?=[到在从去坐吃回])/, "");
  if (item.type !== "place") return "";
  const visit = (item.planning as { visit?: { timeOfDayReason?: unknown } } | undefined)?.visit;
  const reason = typeof visit?.timeOfDayReason === "string" ? visit.timeOfDayReason.split(/[；;。]/)[0].trim() : "";
  if (reason.length >= 6) return reason;
  // A saved trip keeps the sourced facts but not the planning notes: fall back to the place's 看点.
  const facts = (item.evidence as { facts?: { text?: unknown; status?: unknown }[] } | undefined)?.facts || [];
  const sight = facts.find(fact => typeof fact.text === "string" && fact.text.includes(" · 看点（") && ["sourced", "published_rule"].includes(String(fact.status)));
  const look = typeof sight?.text === "string" ? sight.text.replace(/^[^：:]+[：:]\s*/, "").split(/[；;。]/)[0].trim() : "";
  return look.length >= 6 && !/^(?:未知|暂无)/.test(look) ? look : "";
}

type Timing = { startMinute?: number; durationMinutes?: number; locked?: boolean };
const explicitStart = (node: CanvasNode) => (node.item.timing as Timing | undefined)?.startMinute;
const dayOrder = (model: { nodes: CanvasNode[] }, day: number) => model.nodes.filter(node => node.day === day).sort((a, b) => a.y - b.y);
/** After a drop, clock times follow position (the same rule as the canvas lab):
 *  within one day the times stay with their slots and the stops move through them; moved into another day, a stop
 *  starts 20 minutes after the one before it there (09:30 when it comes first). A "定好的" stop keeps its own time. */
function retime(before: { nodes: CanvasNode[] }, after: { nodes: CanvasNode[] }, movedId: string): EditorCommand[] {
  const from = before.nodes.find(node => node.id === movedId), to = after.nodes.find(node => node.id === movedId);
  if (!from || !to) return [];
  const commands: EditorCommand[] = [];
  const setStart = (node: CanvasNode, start: number | undefined) => {
    const timing = { ...(node.item.timing as Timing | undefined) };
    if (timing.locked || timing.startMinute === start) return;
    if (start === undefined) delete timing.startMinute; else timing.startMinute = start;
    commands.push({ type: "update", itemId: node.id, patch: { timing } as Partial<TripItem> });
  };
  if (from.day === to.day) {
    const old = dayOrder(before, from.day), now = dayOrder(after, to.day);
    if (old.map(node => node.id).join() === now.map(node => node.id).join()) return [];
    const slots = old.map(explicitStart);
    now.forEach((node, i) => setStart(node, slots[i]));
  } else {
    const list = dayOrder(after, to.day), at = list.findIndex(node => node.id === movedId), previous = list[at - 1];
    const end = previous?.timing.endMinute;
    setStart(to, !previous ? 9 * 60 + 30 : typeof end === "number" ? Math.min(23 * 60, Math.ceil((end + 20) / 5) * 5) : undefined);
  }
  return commands;
}

/** A winding dashed line through each stop's number; it shows order, never geography. */
function routePath(stops: CanvasNode[], top: number) {
  const x = stops[0].x + STOP.number;
  let y = top, d = `M ${x} ${y}`;
  stops.forEach((stop, index) => {
    const point = stop.y + 13, distance = point - y, bend = x + (index % 2 ? 28 : -27);
    d += ` C ${bend} ${y + distance * .34}, ${bend} ${point - distance * .28}, ${x} ${point}`;
    y = point;
  });
  return `${d} C ${x - 23} ${y + 44}, ${x + 31} ${y + 77}, ${x + 4} ${y + 116}`;
}

function subscribeWidth(update: () => void) {
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}
const screenWidth = () => document.documentElement.clientWidth;
const serverWidth = () => 390;

export function CanvasScreen() {
  const travel = useTravel();
  const source = travel.state.draft || travel.state.trip;
  const chatHref = travel.chatHref();
  const signIn=typeof window==='undefined'?'/login?return_to=/trip':`/login?return_to=${encodeURIComponent(location.pathname+location.search)}`;
  if (!source || !travel.editor) return <div className="mg mg-screen mg-live-canvas">
    <TopBar lead={<IconButton label="返回对话" icon="back" href={chatHref} />} />
    {!travel.state.ready||travel.state.loadingTrip?<EmptyState fill role="status" mascot={false} title="正在打开行程" hint="稍等一下…"/>
      :travel.state.error?<EmptyState fill role="alert" title="暂时无法打开行程" hint={travel.state.error} action={<>{travel.state.error.includes('登录')?<a className="mg-btn mg-btn--primary mg-press" href={signIn}>登录后打开</a>:<Button variant="primary" onClick={()=>location.reload()}>重新读取</Button>}<Button href={chatHref}>返回对话</Button></>}/>
      :<EmptyState fill title="先安排一段旅行" hint="生成行程后，就能在这里查看路线、拖动安排，慢慢调整每一天。" action={<Button href="/" variant="primary">开始规划</Button>}/>}
  </div>;
  return <WorkingCanvas source={source} editor={travel.editor} chatHref={chatHref} />;
}

function WorkingCanvas({ source, editor, chatHref }: { source: Trip; editor: TripEditor; chatHref: string }) {
  const { state, setDraft, saveDraft, discardDraft, undoDraft, redoDraft, request, send, retrySync } = useTravel();
  // 不保存 takes back only this visit: the draft as it was when the canvas opened (none means the saved trip).
  const [entry] = useState(() => ({ draft: state.draft ? clone(state.draft) : null, text: state.draft ? JSON.stringify(state.draft) : "" }));
  const [asking, setAsking] = useState(false);
  // The 怎么去 menu under a leg tag: which leg, and where on screen the tag is.
  const [legMenu, setLegMenu] = useState<{ fromId: string; toId: string; mode: TransportMode; left: number; top: number; up: boolean; sources: LegSource[]; candidate: boolean } | null>(null);
  const changedHere = useMemo(() => (state.draft ? JSON.stringify(state.draft) : "") !== entry.text, [state.draft, entry.text]);
  const router = useRouter();
  const { library } = useTravelCatalog();
  const snapshot = useSyncExternalStore(editor.subscribe, editor.snapshot, editor.snapshot);
  const legSources = useMemo(() => new Map(snapshot.connections.map(leg => [leg.id, legSourceLinks(leg.sources)])), [snapshot]);
  const constraints = useMemo(() => canvasConstraints(snapshot.trip), [snapshot.trip]);
  const scale = state.settings.textScale;
  // Each visible day occupies one full column, including its two margins. The
  // diagram and the drag controller consume the same geometry at every size.
  const width = useSyncExternalStore(subscribeWidth, screenWidth, serverWidth);
  const boardWidth = Math.min(width, snapshot.trip.dayCount * 448, 1344);
  const columns = Math.min(snapshot.trip.dayCount, Math.max(1, Math.floor(boardWidth / 340)));
  const nodeWidth = Math.max(280, Math.floor(boardWidth / columns) - 40);
  const model = useMemo(() => buildCanvasModel(snapshot, {
    library, constraints, geometry: {
      nodeWidth, nodeHeight: Math.max(136, Math.round(108 * scale + 28)),
      nodeGap: Math.round(20 * scale + 30), columnGap: 40, padding: 20, headerHeight: Math.round(44 * scale + 22),
    }
  }), [snapshot, constraints, scale, library, nodeWidth]);
  const modelRef = useRef(model);
  const byId = useMemo(() => new Map(model.nodes.map(node => [node.id, node])), [model]);
  const routeLines = useMemo(() => model.days.map(column => { const stops = column.nodeIds.map(id => byId.get(id)).filter((node): node is CanvasNode => !!node); return stops.length ? <path key={column.day} d={routePath(stops, column.y + model.geometry.headerHeight * .72)} /> : null; }), [model, byId]);
  const [view, setView] = useState<"flow" | "map">("flow");
  const [day, setDay] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [panelTarget, setPanel] = useState<"cards" | "stash" | "edit" | null>(null);
  const [query, setQuery] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const panelAction = useRef<(() => void) | null>(null);
  const panelContent = useMemo(() => panelTarget ? { kind: panelTarget, item: snapshot.trip.items.find(item => item.id === editId), version: snapshot.version } : null, [panelTarget, snapshot, editId]);
  const { value: panelView, ref: panelElement, closing: panelClosing } = useAnimatedPresence<typeof panelContent, HTMLElement>(panelContent, "right", () => {
    const action = panelAction.current; panelAction.current = null; action?.();
  });
  const panel = panelView?.kind, editItem = panelView?.item;
  const openPanel = (kind: NonNullable<typeof panelTarget>) => { panelAction.current = null; setPanel(kind); };
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  // Where on the stop it was picked up (canvas units), so it stays under the finger while it follows.
  const [grab, setGrab] = useState<{ id: string; dx: number; dy: number } | null>(null);
  // One frame without transitions right after a drop, so the stops land in their new places without a jump.
  const [settling, setSettling] = useState(false);
  useEffect(() => { if (!settling) return; const frame = requestAnimationFrame(() => setSettling(false)); return () => cancelAnimationFrame(frame); }, [settling]);
  const [notice, setNotice] = useState("");
  const [routing, setRouting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const stashZone = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const routingAbort = useRef<AbortController | null>(null);
  const dragCursor=useRef<{id:number;x:number;y:number}|null>(null);
  const pressing = useRef<{ id: string; pointerId: number; x: number; y: number; timer: number } | null>(null);
  const canEdit = state.role !== "viewer" && !state.saving && !state.busy && !state.loadingTrip;
  const canEditRef = useRef(canEdit);
  const camera = useRef({ x: 0, y: 0, zoom });
  useLayoutEffect(() => {
    modelRef.current = model;
    canEditRef.current = canEdit;
    camera.current.zoom = zoom;
  }, [model, canEdit, zoom]);
  // The same editor can receive another drop while the previous route is loading.
  // Only the most recent request may end the pending state or announce a result.
  const updateRoutes = useCallback(async (source: "drop" | "mode" | "manual") => {
    routingAbort.current?.abort();
    const abort = new AbortController();
    routingAbort.current = abort;
    setRouting(true);
    try {
      if (source === "manual") {
        setNotice("正在更新路上要花的时间…");
        const result = await refreshTransport(editor, createAmapRouteResolver(), { signal: abort.signal });
        if (!abort.signal.aborted) setNotice(result.updated.length ? `更新了 ${result.updated.length} 段路程。` : result.failed.length ? result.failed[0].message : "路上时间已是最新。");
      } else {
        await (source === "drop" ? completeLegs : fillTravelTimes)(editor, abort.signal);
      }
    } catch (error) {
      if (!abort.signal.aborted) setNotice(error instanceof Error ? error.message : "路线暂时查不到，稍后再试。");
    } finally {
      if (routingAbort.current === abort) {
        routingAbort.current = null;
        setRouting(false);
      }
    }
  }, [editor, setNotice, setRouting]);
  const pendingStops = useMemo(() => new Set(routing ? model.edges
    .filter(edge => edge.kind === "travel" && edge.category === "road" && edge.status !== "ready")
    .map(edge => edge.toId) : []), [model, routing]);
  // The order before a stop was picked up, so the drop can hand clock times back to their slots.
  const dragBefore = useRef<{ id: string; model: { nodes: CanvasNode[] } } | null>(null);
  const controller = useRef<ReturnType<typeof createDragController> | null>(null);
  useLayoutEffect(() => {
    const drag = createDragController({ editor, library, getModel: () => modelRef.current,
      getCamera: () => camera.current, canEdit: () => canEditRef.current,
      onPreview: setPreview, onCommit: snapshot => {
        const before = dragBefore.current; dragBefore.current = null;
        if (before) {
          const after = buildCanvasModel(snapshot, { library });
          for (const command of retime(before.model, after, before.id)) { try { editor.dispatch(command); } catch { /* keep the order even if one time cannot be set */ } }
        }
        setSettling(true);
        // New neighbours after a drop: give their legs a way of travelling and a time right away.
        void updateRoutes("drop");
        setNotice("顺序调好了，锁定的时间会保留。");
      },
    });
    controller.current = drag;
    return () => { drag.cancel(); controller.current = null; };
  }, [editor, library, updateRoutes]);
  const isDragging=preview!==null;
  useEffect(()=>{
    if(!isDragging)return;
    let frame:number;
    const tick=()=>{
      const cursor=dragCursor.current,element=viewport.current;
      if(cursor&&element&&root.current?.hasPointerCapture(cursor.id)){
        const box=element.getBoundingClientRect();
        if(cursor.x>=box.left&&cursor.x<=box.right&&cursor.y>=box.top&&cursor.y<=box.bottom){
          const dx=cursor.x<box.left+40?-12:cursor.x>box.right-40?12:0;
          const dy=cursor.y<box.top+40?-12:cursor.y>box.bottom-40?12:0;
          if(dx||dy){element.scrollBy(dx,dy);camera.current.x=-element.scrollLeft;camera.current.y=-element.scrollTop;controller.current?.move({pointerId:cursor.id,point:{x:cursor.x-box.left,y:cursor.y-box.top},zone:'canvas'});}
        }
      }
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return()=>{cancelAnimationFrame(frame);};
  },[isDragging]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 4000); return () => clearTimeout(timer); }, [notice]);
  let cameraIdentity=source.id||source.title;
  if(!source.id&&typeof window!=='undefined')try{cameraIdentity=sessionStorage.getItem('mango-active-workspace')||cameraIdentity;}catch{}
  const navigation = useCanvasViewport(viewport, zoom, setZoom, view === "flow", () => controller.current?.cancel(), `mango-canvas-view:${cameraIdentity}`);
  useEffect(() => () => { routingAbort.current?.abort(); if (pressing.current) clearTimeout(pressing.current.timer); }, [editor,library]);
  const mutate = (command: EditorCommand) => {
    if (!canEdit) return;
    try { editor.dispatch(command); }
    catch (error) { setNotice(error instanceof Error ? error.message : "这次调整未完成。"); }
  };
  const setExternalDraft = (trip: Trip) => { setDraft(trip); setPanel(null); };
  const pointFor = (event: PointerEvent) => {
    const rect = viewport.current?.getBoundingClientRect();
    camera.current = { x: -(viewport.current?.scrollLeft || 0), y: -(viewport.current?.scrollTop || 0), zoom };
    return { x: event.clientX - (rect?.left || 0), y: event.clientY - (rect?.top || 0) };
  };
  const zoneFor = (event: PointerEvent): "canvas" | "stash" | "outside" => {
    const within = (rect?: DOMRect) => rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (within(stashZone.current?.getBoundingClientRect())) return "stash";
    return view === "flow" && within(viewport.current?.getBoundingClientRect()) ? "canvas" : "outside";
  };
  const startDrag = (pointerId: number, clientX: number, clientY: number, source: DragSource) => {
    if (!canEditRef.current || view !== "flow") return false;
    const rect = viewport.current?.getBoundingClientRect();
    camera.current = { x: -(viewport.current?.scrollLeft || 0), y: -(viewport.current?.scrollTop || 0), zoom };
    dragBefore.current = source.kind === "item" ? { id: source.id, model: modelRef.current } : null;
    if (source.kind === "item") { const picked = modelRef.current.nodes.find(node => node.id === source.id), el = viewport.current;
      if (picked && el && rect) setGrab({ id: source.id, dx: (clientX - rect.left + el.scrollLeft) / zoom - picked.x, dy: (clientY - rect.top + el.scrollTop) / zoom - picked.y }); }
    if (!controller.current?.start({ pointerId, source, point: { x: clientX - (rect?.left || 0), y: clientY - (rect?.top || 0) } })) { dragBefore.current = null; return false; }
    root.current?.setPointerCapture(pointerId);
    dragCursor.current={id:pointerId,x:clientX,y:clientY};
    setPointer({ x: clientX, y: clientY });
    if(source.kind !== "item") setPanel(null);
    return true;
  };
  const begin = (event: PointerEvent, source: DragSource) => {
    if (event.button !== 0) return;
    event.preventDefault();
    startDrag(event.pointerId, event.clientX, event.clientY, source);
  };
  const release = () => { if (pressing.current) clearTimeout(pressing.current.timer); pressing.current = null; };
  const openStop = (id: string) => {
    if (canEdit) { setEditId(id); openPanel("edit"); }
    else router.push(`/place?item=${encodeURIComponent(id)}`);
  };
  // Stops pan the canvas like empty paper; a still press picks the stop up, a tap opens it.
  const press = (event: PointerEvent, id: string) => {
    if (event.button !== 0 || view !== "flow") return;
    release();
    const { pointerId, clientX: x, clientY: y } = event;
    pressing.current = { id, pointerId, x, y, timer: canEdit ? window.setTimeout(() => {
      if (pressing.current?.pointerId !== pointerId) return;
      pressing.current = null;
      if (startDrag(pointerId, x, y, { kind: "item", id })) navigator.vibrate?.(8);
    }, STOP.hold) : 0 };
  };
  const move = (event: PointerEvent) => {
    const held = pressing.current;
    if (held?.pointerId === event.pointerId && Math.hypot(event.clientX - held.x, event.clientY - held.y) > STOP.slop) {
      release();
      // A mouse picks the stop up as soon as it moves; a finger still needs the hold, so a swipe keeps panning.
      if (event.pointerType === "mouse" && canEditRef.current && startDrag(event.pointerId, held.x, held.y, { kind: "item", id: held.id })) { setPointer({ x: event.clientX, y: event.clientY }); controller.current?.move({ pointerId: event.pointerId, point: pointFor(event), zone: zoneFor(event) }); return; }
    }
    if (!root.current?.hasPointerCapture(event.pointerId)) return;
    dragCursor.current={id:event.pointerId,x:event.clientX,y:event.clientY};
    setPointer({ x: event.clientX, y: event.clientY });
    controller.current?.move({ pointerId: event.pointerId, point: pointFor(event), zone: zoneFor(event) });
  };
  const end = (event: PointerEvent) => {
    const held = pressing.current;
    if (held?.pointerId === event.pointerId) { release(); openStop(held.id); return; }
    if (!root.current?.hasPointerCapture(event.pointerId)) return;
    try { controller.current?.end({ pointerId: event.pointerId, point: pointFor(event), zone: zoneFor(event) }); }
    catch (error) { setNotice(error instanceof Error ? error.message : "拖动未完成。"); }
    root.current.releasePointerCapture(event.pointerId);
    dragCursor.current=null;
  };
  const route = () => { if (canEdit && !routing) void updateRoutes("manual"); };
  // 全程 fits every day into the width; pressing it again goes back to 100%.
  const fitZoom = () => Math.max(ZOOM_MIN, Math.min(1, (viewport.current?.clientWidth || boardWidth) / model.bounds.width));
  const goDay = (value: number | null) => {
    setDay(value);
    if (value === null) { const fit = fitZoom(); navigation.zoomTo(day === null && Math.abs(zoom - fit) < .02 ? 1 : fit, { x: 0, y: 0 }, { x: 0, y: 0 }); return; }
    const col = model.days[value]; if (!col) return;
    // From a zoomed-out view, a day chip comes back to 100% with that day at the left edge.
    if (zoom !== 1) { navigation.zoomTo(1, { x: 0, y: 0 }, { x: Math.max(0, col.x - model.geometry.padding), y: 0 }); return; }
    viewport.current?.scrollTo({ left: Math.max(0, (col.x - model.geometry.padding) * zoom), top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  };
  const cards = useMemo(() => panel === "cards" ? library.findCards({ query }) : [], [panel, library, query]);
  const targetDay = day ?? 0;
  // Conflicts sit on their own stop; one without a stop (rare) still shows in the status line.
  const conflictOn = new Map(model.warnings.filter(warning => conflictCodes.has(warning.code) && warning.itemId).map(warning => [warning.itemId!, warning]));
  const loose = useMemo(() => model.warnings.filter(warning => conflictCodes.has(warning.code) && !warning.itemId), [model]);
  const periodStarts = useMemo(() => {
    const previous = new Map<number, CanvasNode["period"]>();
    return model.nodes.filter(node => {
      const first = !previous.has(node.day) || previous.get(node.day) !== node.period;
      previous.set(node.day, node.period);
      return first;
    });
  }, [model]);
  // The whole saved trip as one HTML file with its pictures and routes inside; it opens in any browser, no network.
  const downloadTrip = async () => {
    const saved = state.trip;
    if (!saved || downloading) return;
    setDownloading(true); setNotice("正在准备行程文件…");
    try {
      await downloadOfflineTrip(saved);
      setNotice(state.draft ? "已下载保存过的版本，还没保存的改动不在里面。" : "行程文件已下载，没网的时候也能用浏览器打开。");
    } catch (error) { setNotice(error instanceof Error ? error.message : "行程文件没能下载，请再试一次。"); }
    finally { setDownloading(false); }
  };
  const tools: MenuItem[] = [
    ...(canEdit ? [{ label: "添加地点", icon: "plus", onSelect: () => openPanel("cards") } as MenuItem] : []),
    ...(snapshot.stash.length ? [{ label: `暂存区 · ${snapshot.stash.length}`, icon: "folder", onSelect: () => openPanel("stash") } as MenuItem] : []),
    ...(canEdit && snapshot.canUndo ? [{ label: "撤销", icon: "back", onSelect: undoDraft } as MenuItem] : []),
    ...(canEdit && snapshot.canRedo ? [{ label: "重做", icon: "chevron", onSelect: redoDraft } as MenuItem] : []),
    ...(canEdit && snapshot.trip.dayCount < 21 ? [{ label: "加一天", icon: "plus", onSelect: () => setExternalDraft({ ...clone(snapshot.trip), extras: source.extras, dayCount: snapshot.trip.dayCount + 1 } as Trip) } as MenuItem] : []),
    ...(canEdit && !state.offline ? [{ label: routing ? "正在更新…" : "更新路上时间", icon: "clock", onSelect: () => { void route(); } } as MenuItem] : []),
    ...(state.trip?.id ? [{ label: downloading ? "正在下载…" : "下载行程文件", icon: "download", onSelect: () => { void downloadTrip(); } } as MenuItem] : []),
  ];
  const art = (node: CanvasNode) => {
    const asset = node.asset, photoUrl = typeof node.item.photoUrl === "string" ? node.item.photoUrl : "";
    if (photoUrl && asset?.kind !== "photo") return <span className="mg-journey-photo"><img src={photoUrl} alt="" draggable={false} /></span>;
    if (!asset?.src) { const look = assetPresentation(library.getAsset(motifFor(node.item))) || assetPresentation(library.getAsset("motif-train")); if (look?.kind === "image") return <img className="mg-journey-art" src={look.src} alt="" draggable={false} />; return look && <span className="mg-journey-art" aria-hidden="true" style={look.style} />; }
    if (asset.sprite) { const look = assetPresentation(library.getAsset(asset.id)); return look && <span className="mg-journey-art" aria-hidden="true" style={{ ...look.style, backgroundImage: `url(${asset.src})` }} />; }
    if (asset.kind === "photo") return <span className="mg-journey-photo"><img src={asset.src} alt="" draggable={false} /></span>;
    return <img className="mg-journey-art" src={asset.src} alt="" draggable={false} />;
  };
  const rest = assetPresentation(library.getAsset("motif-wake"));
  const draggingItem = preview?.source.kind === "item";
  // While a stop is held: it follows the finger, and the others make room for it. The day it left closes up
  // (stops below it move up one place); the day under the finger opens a gap where it would land (stops from
  // there on move down one place). In the same day the two cancel out, so only the stops in between move.
  const heldId = draggingItem ? preview!.source.id : null, held = heldId ? byId.get(heldId) : undefined;
  const shift = new Map<string, number>();
  if (held && preview?.target) {
    const step = model.geometry.nodeHeight + model.geometry.nodeGap, target = preview.target;
    const fromDay = dayOrder(model, held.day), at = fromDay.findIndex(node => node.id === held.id);
    fromDay.forEach((node, i) => { if (i > at) shift.set(node.id, -step); });
    const toDay = dayOrder(model, target.day).filter(node => node.id !== held.id);
    let gap = target.beforeId ? toDay.findIndex(node => node.id === target.beforeId) : -1;
    if (gap < 0) gap = toDay.reduce((last, node, i) => node.period <= target.period ? i : last, -1) + 1;
    toDay.forEach((node, i) => { if (i >= gap) shift.set(node.id, (shift.get(node.id) || 0) + step); });
  }
  const follow = held && grab?.id === held.id && preview ? { x: preview.point.x - grab.dx - held.x, y: preview.point.y - grab.dy - held.y } : null;
  // No save button on the canvas: going back asks once when there is unsaved work.
  const leave = () => { if (canEdit && state.draft) setAsking(true); else navigateTo(router, chatHref); };
  const discardHere = () => {
    controller.current?.cancel(); routingAbort.current?.abort(); setPanel(null);
    if (!entry.draft) discardDraft();
    else if (changedHere) setDraft(clone(entry.draft));
    navigateTo(router, chatHref);
  };
  return <div ref={root} className="mg mg-screen mg-live-canvas" style={{ "--board-width": `${boardWidth}px` } as CSSProperties} onPointerMove={move} onPointerUp={end} onPointerCancel={() => {release();controller.current?.cancel();dragCursor.current=null;}} onKeyDown={event=>{if(event.key==="Escape"){controller.current?.cancel();dragCursor.current=null;}}}>
    {/* eslint-disable-next-line react-hooks/refs -- menu items run only when picked, never during render */}
    <TopBar lead={<IconButton label="返回对话" icon="back" onClick={leave} />} title={<div className="mg-canvas-title" title={snapshot.trip.title}>{snapshot.trip.title}</div>} trail={<><IconButton label="分享" icon="share" href="/share" />{tools.length > 0 && <MoreMenuButton items={tools} />}</>} />
    <nav className="mg-canvas-tabs" aria-label="选择哪一天">
      <button aria-pressed={day === null} onClick={() => goDay(null)}>全程</button>
      {model.days.map(column => <button key={column.day} aria-pressed={day === column.day} onClick={() => goDay(column.day)}><b>第 {column.day + 1} 天</b>{column.cityName && <small>{column.cityName}</small>}</button>)}
    </nav>
    {state.role === "viewer" && <p className="mg-canvas-status">这是只读行程，可以查看和分享。</p>}
    {loose.length > 0 && <p className="mg-canvas-status mg-canvas-error" role="status">{loose.map(warning => `第 ${warning.day + 1} 天：${warning.message}`).join(" ")}</p>}
    {!!(notice || state.error) && <p className={`mg-canvas-status ${state.error ? "mg-canvas-error" : ""}`} role="status">{state.error || notice}</p>}
    <ConflictPanel/>
    {state.syncError&&<p className="mg-canvas-status" role="status">{state.syncError} <button className="mg-canvas-mini" disabled={state.syncing} onClick={()=>void retrySync()}>{state.syncing?"同步中…":"重新同步"}</button></p>}
    <div className="mg-canvas-workspace">
      {view === "map" ? <CanvasMap snapshot={snapshot} day={day} /> : <div className="mg-canvas-scroll" ref={viewport} tabIndex={0} role="region" aria-label="行程画布，拖动空白处平移、双指缩放；键盘方向键平移，加减号缩放" {...navigation.bindings}>
        <div style={{ width: model.bounds.width * zoom, height: model.bounds.height * zoom }}>
          <div className={`mg-canvas-plane${heldId ? " is-holding" : ""}${settling ? " is-settling" : ""}`} style={{ width: model.bounds.width, height: model.bounds.height, transform: `scale(${zoom})`, "--journey-gap": `${model.geometry.nodeGap}px` } as CSSProperties}>
            <svg className="mg-journey-route" width={model.bounds.width} height={model.bounds.height} aria-hidden="true">{routeLines}</svg>
            {model.days.map(column => <header className="mg-journey-day" key={column.day} style={{ left: column.x, top: column.y, width: column.width }}><strong>第 {column.day + 1} 天</strong><span>{column.cityName}</span><small>{column.nodeIds.length ? `${column.nodeIds.length} 站` : "自由活动"}</small><svg viewBox="0 0 160 10" aria-hidden="true"><path d="M2 7 Q68 1 156 4 M28 9 Q88 4 138 6" /></svg></header>)}
            {model.days.filter(column => !column.nodeIds.length).map(column => <div className="mg-journey-rest" key={column.day} style={{ left: column.x, top: column.y + model.geometry.headerHeight, width: column.width }}>{rest && <span className="mg-journey-art" aria-hidden="true" style={rest.style} />}<span>留点空白</span></div>)}
            {model.edges.filter(edge => edge.kind === "travel" && (edge.category === "road" || edge.category === "scheduled") && (canEdit || edge.mode !== "unknown")).map(edge => { const to = byId.get(edge.toId); if (!to) return null;
              const timed = edge.mode !== "unknown" && edge.status === "ready" && edge.durationMinutes !== null, rough = (edge.source as unknown) === "estimate";
              // A train or flight looked up by 团团: its number and times, still only a candidate, never a booking.
              const schedule = (edge as { schedule?: { trainNo?: string; departure?: string; arrival?: string } }).schedule;
              const references = legSources.get(edge.id) || [];
              return <button key={edge.id} type="button" className={`mg-journey-leg${edge.mode === "unknown" ? " is-unknown" : ""}`} style={{ left: to.x + STOP.inset, top: edge.midpoint.y }} disabled={!canEdit && !references.length}
                title={schedule ? `候选班次 · 尚未预订${references.length ? '，点开查看来源' : ''}` : undefined}
                aria-label={`怎么去${to.item.name}：${modes[edge.mode]}${timed ? `，${rough ? "约 " : ""}${lasting(edge.durationMinutes!)}` : ""}${references.length ? '，查看来源' : ''}`}
                onClick={event => { const box = event.currentTarget.getBoundingClientRect(), up = box.bottom + (references.length ? 280 : 180) > window.innerHeight; setLegMenu({ fromId: edge.fromId, toId: edge.toId, mode: edge.mode, left: box.left, top: up ? box.top - 6 : box.bottom + 6, up, sources: references, candidate: Boolean(schedule) }); }}>
                <ModeIcon mode={edge.mode} /><b>{schedule?.trainNo || modes[edge.mode]}</b>{timed && <span>{schedule?.departure && schedule.arrival ? `${schedule.departure}–${schedule.arrival}` : `${rough ? "约 " : ""}${lasting(edge.durationMinutes!)}`}</span>}{!timed && edge.category === "scheduled" && edge.mode !== "unknown" && <span>班次待确认</span>}
              </button>; })}
            {periodStarts.map(node => <div key={`period-${node.id}`} className="mg-journey-period" aria-hidden="true" style={{ left: node.x + STOP.inset, top: node.y - model.geometry.nodeGap / 2, width: node.width - STOP.inset - 6 }}>{periods[node.period]}</div>)}
            {model.nodes.map(node => { const time = pendingStops.has(node.id) && !node.timing.locked ? "正在算路程" : node.timing.startMinute !== null ? clock(node.timing.startMinute) : periods[node.period], where = placeName(node.item), place = where !== node.item.name ? where : "", note = playNote(node.item); return <div key={node.id} role="button" tabIndex={0} data-canvas-item=""
              className={`mg-journey-stop${canEdit ? " is-movable" : ""}${node.id === heldId ? " is-dragging" : ""}${conflictOn.has(node.id) ? " is-late" : ""}`}
              style={{ left: node.x, top: node.y, width: node.width, height: node.height, transform: node.id === heldId && follow ? `translate(${follow.x}px, ${follow.y}px) scale(.92)` : shift.get(node.id) ? `translateY(${shift.get(node.id)}px)` : undefined }}
              aria-label={`${node.item.name}，第 ${node.day + 1} 天 ${time}。${note ? `${note}。` : ""}${canEdit ? "点按调整，长按拖动" : "点按查看详情"}`}
              onPointerDown={event => press(event, node.id)}
              onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openStop(node.id); } }}>
              <span className="mg-journey-number" aria-hidden="true">{node.index + 1}</span>
              <small>{time}{node.timing.durationMinutes ? <i> · {lasting(node.timing.durationMinutes)}</i> : null}{node.timing.locked && <span className="mg-journey-pin"><Icon name="pin" size={11} />定好的</span>}</small>
              <b>{node.item.name}</b>
              {place ? <span className="mg-journey-place">{place}</span> : ((typeof node.item.placeQuery === "string" && node.item.placeQuery) || node.item.type === "place") && !node.item.location ? <span className="mg-journey-place is-unsure">位置待定</span> : null}
              {note && <span className="mg-journey-note">{note}</span>}
              {conflictOn.has(node.id) && <span className="mg-journey-warn" title={conflictOn.get(node.id)!.message}><Icon name="clock" size={12} />{conflictNote[conflictOn.get(node.id)!.code] || "时间需要调整"}</span>}
              {art(node)}
            </div>; })}
          </div>
        </div>
      </div>}
      {view === "flow" && !isDragging && <div className="mg-canvas-zoom" role="group" aria-label="缩放画布">
        <button aria-label="缩小" disabled={zoom <= ZOOM_MIN} onClick={() => navigation.zoomTo(zoom * .8)}>−</button>
        <button aria-label="恢复原始大小" onClick={() => navigation.zoomTo(1)}>{Math.round(zoom * 100)}%</button>
        <button aria-label="放大" disabled={zoom >= ZOOM_MAX} onClick={() => navigation.zoomTo(zoom * 1.25)}>+</button>
      </div>}
      {!isDragging && <button className={`mg-canvas-view-toggle mg-press ${view === "map" ? "is-map" : ""}`} onClick={() => setView(view === "flow" ? "map" : "flow")}><Icon name={view === "flow" ? "map" : "grid"} size={20} /><span>{view === "flow" ? "地图" : "画布"}</span></button>}
      {draggingItem && <div ref={stashZone} className={`mg-canvas-stash-drop ${preview?.zone === "stash" ? "is-target" : ""}`}>放到这里，先暂存</div>}
      {panel && <aside ref={panelElement} inert={panelClosing} className="mg-canvas-panel" aria-label={panel === "edit" ? "调整这一站" : panel === "cards" ? "添加地点" : "暂存区"}><header><h2>{panel === "edit" ? editItem?.name || "调整这一站" : panel === "cards" ? "添加地点" : "暂存区"}</h2><button className="mg-canvas-mini" onClick={() => setPanel(null)}>关闭</button></header>
        {panel === "cards" && <><input aria-label="搜索地点" placeholder="搜索地点或城市" value={query} onChange={e => setQuery(e.target.value)} /><p className="mg-canvas-status">加入第 {targetDay + 1} 天，也可以按住拖到画布上。</p>{cards.map(card => { const asset = card.assetId ? library.getAsset(card.assetId) : null; return <div className="mg-canvas-library-card" key={card.id}>{asset?.src && <img src={asset.src} alt={card.name} />}<div><b>{card.name}</b><small>{card.cityName}</small></div><button className="mg-canvas-handle" aria-label={`拖入${card.name}`} onPointerDown={e=>begin(e,{kind:"card",id:card.id})}>⠿</button><button className="mg-canvas-mini" onClick={() => { const item = library.createVisit(card.id, { id: `visit-${crypto.randomUUID()}`, day: targetDay, period: 1 }); mutate({ type: "insert", item, day: targetDay, period: 1 }); }}>加入</button></div>; })}{!cards.length && <p>还没有这个地点，可以在对话里让团团找找。</p>}</>}
        {panel === "stash" && <>{!snapshot.stash.length && <p>暂存的安排会留在这里，随时可以放回行程。</p>}{snapshot.stash.map(item => <div className="mg-canvas-library-card" key={item.id}><div><b>{item.name}</b><small>原第 {item.day + 1} 天 · {periods[item.period]}</small></div>{canEdit && <><button className="mg-canvas-handle" aria-label={`拖回${item.name}`} onPointerDown={e=>begin(e,{kind:"stash",id:item.id})}>⠿</button><button className="mg-canvas-mini" onClick={() => mutate({ type: "restore", itemId: item.id, day: targetDay, period: item.period })}>放回第 {targetDay + 1} 天</button></>}</div>)}</>}
        {panel === "edit" && editItem && <><div className="mg-canvas-panel-actions"><NavLink className="mg-canvas-mini" href={`/place?item=${encodeURIComponent(editItem.id)}`} onClick={event => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          panelAction.current = () => navigateTo(router, `/place?item=${encodeURIComponent(editItem.id)}`);
          setPanel(null);
        }}>查看详情</NavLink>{canEdit && <button className="mg-canvas-mini" onClick={() => { mutate({ type: "stash", itemId: editItem.id }); setPanel(null); }}>先暂存</button>}</div><ItemEditor key={`${editItem.id}:${panelView?.version}`} item={clone(editItem) as TripItem} library={library} tripCity={source.city} tripCityName={source.cityName} dayCount={snapshot.trip.dayCount} disabled={!canEdit} mutate={mutate} request={request} /></>}
      </aside>}
    </div>
    {preview && (!draggingItem || !preview.target) && <div className="mg-canvas-drop" style={{ left: pointer.x + 12, top: pointer.y + 14 }}>{preview.zone === "stash" ? "放入暂存" : preview.target ? `放到第 ${preview.target.day + 1} 天 · ${periods[preview.target.period]}` : "拖到两站之间"}</div>}
    {(state.offline || canEdit) && <footer className="mg-canvas-footer">
      {state.offline && <div className="mg-canvas-save"><span>离线查看中，联网后可以保存</span></div>}
      {state.role !== "viewer" && <Composer placeholder="想改哪一站？" disabled={state.saving} onSend={(text, images) => { void send(text, images).catch(e => setNotice(e.message)); }} />}
    </footer>}
    {legMenu && <>
      <div className="mg-leg-scrim" onClick={() => setLegMenu(null)} />
      <div className={`mg-leg-menu${legMenu.up ? " is-up" : ""}`} role="menu" aria-label="交通与来源" style={{ left: Math.max(8, Math.min(legMenu.left - 8, window.innerWidth - 232)), top: legMenu.top }}>
        {legMenu.candidate && <small style={{ gridColumn: '1 / -1', padding: '4px 8px', color: 'var(--mg-ink-muted)' }}>候选班次 · 尚未预订</small>}
        {legMenu.sources.map(reference => <a key={reference.id} role="menuitem" className="mg-canvas-mini" href={reference.url} target="_blank" rel="noopener noreferrer" style={{ gridColumn: '1 / -1', padding: '8px' }}>{reference.title}</a>)}
        {canEdit && LEG_CHOICES.map(mode => <button key={mode} type="button" role="menuitemradio" aria-checked={legMenu.mode === mode}
          aria-label={`${modes[mode]}${(() => { const minutes = estimateMinutes(mode, legKm(snapshot.trip.items, legMenu.fromId, legMenu.toId)); return minutes === null ? "" : `，约 ${lasting(minutes)}`; })()}`}
          onClick={() => { setLegMenu(null); mutate({ type: "setTransport", fromId: legMenu.fromId, toId: legMenu.toId, mode }); void updateRoutes("mode"); }}>
          <ModeIcon mode={mode} /><span>{modes[mode]}</span>
        </button>)}
      </div>
    </>}
    {asking && <SaveTripDialog savedBefore={!!state.trip} changed={changedHere}
      onSave={async () => { if (state.offline) throw new Error("现在没有网络，联网后再保存。"); if (!snapshot.trip.items.length) throw new Error("行程还是空的，先加一站再保存。"); await saveDraft(); }}
      onSaved={() => navigateTo(router, chatHref)}
      onDiscard={discardHere}
      onStay={() => setAsking(false)} />}
  </div>;
}

type Place = NonNullable<TripItem["location"]> & { name: string; address?: string };
function ItemEditor({ item, library, tripCity, tripCityName, dayCount, disabled, mutate, request }: { item: TripItem; library: TravelLibrary; tripCity: string; tripCityName: string; dayCount: number; disabled: boolean; mutate(command: EditorCommand): void; request<T>(path: string, options?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> }) {
  const localCityName=item.cityName||item.location?.city||tripCityName;
  const localCityId=item.cityId||(!item.cityName&&!item.location?.city?tripCity:undefined);
  const cities=library.regions().filter(region=>region.kind==='city');
  const region=cities.find(region=>region.id===localCityId)||cities.find(region=>region.name===localCityName.replace(/市$/, ''));
  const foods=region?library.findAssets({category:'food',regionId:region.id,includeGeneric:false}):[];
  const [foodAssetId,setFoodAssetId]=useState(item.foodAssetId||'');
  const [name, setName] = useState(item.name), [time, setTime] = useState(item.time || "");
  const [targetDay, setTargetDay] = useState(item.day), [period, setPeriod] = useState(item.period);
  const [duration, setDuration] = useState(item.timing?.durationMinutes?.toString() || "");
  const [start, setStart] = useState(item.timing?.startMinute === undefined ? "" : `${String(Math.floor(item.timing.startMinute / 60)).padStart(2, "0")}:${String(item.timing.startMinute % 60).padStart(2, "0")}`);
  const [search, setSearch] = useState(item.placeQuery || item.name), [places, setPlaces] = useState<Place[]>([]), [error, setError] = useState("");
  const [searching, setSearching] = useState(false);
  return <div>
    <label>名称<input disabled={disabled} value={name} onChange={e => setName(e.target.value)} maxLength={160} /></label>
    <label>哪一天<select disabled={disabled} value={targetDay} onChange={e => setTargetDay(Number(e.target.value))}>{Array.from({ length: dayCount }, (_, i) => <option key={i} value={i}>第 {i + 1} 天</option>)}</select></label>
    <label>时段<select disabled={disabled} value={period} onChange={e => setPeriod(Number(e.target.value) as 0 | 1 | 2)}>{periods.map((p, i) => <option key={i} value={i}>{p}</option>)}</select></label>
    <label>开始时间<input disabled={disabled} type="time" value={start} onChange={e => setStart(e.target.value)} /></label>
    <label>停留多久（分钟）<input disabled={disabled} type="number" min={0} max={1440} value={duration} onChange={e => setDuration(e.target.value)} /></label>
    {item.type === 'food' && foods.length > 0 && <label>{localCityName}的特色美食<select disabled={disabled} value={foodAssetId} onChange={e=>setFoodAssetId(e.target.value)}><option value="">普通用餐</option>{foods.map(asset=><option key={asset.id} value={asset.id}>{asset.dishName||asset.name}</option>)}</select></label>}
    <label>备注<input disabled={disabled} value={time} onChange={e => setTime(e.target.value)} maxLength={200} /></label>
    <Button variant="primary" disabled={disabled || !name.trim() || (duration !== "" && (!Number.isFinite(Number(duration)) || Number(duration) < 0 || Number(duration) > 1440))} onClick={() => { mutate({ type: "update", itemId: item.id, patch: { name: name.trim(), time, ...(item.type==='food'?{foodAssetId:foods.some(asset=>asset.id===foodAssetId)?foodAssetId:undefined,...(region?{cityId:region.id,cityName:region.name}:{})}:{}), timing: { ...(start ? { startMinute: Number(start.split(":")[0]) * 60 + Number(start.split(":")[1]), locked: true } : {}), ...(duration !== "" && Number(duration) >= 0 ? { durationMinutes: Number(duration) } : {}) } } }); if (targetDay !== item.day || period !== item.period) mutate({ type: "move", itemId: item.id, day: targetDay, period }); }}>应用调整</Button>
    <label>地点<input disabled={disabled} value={search} onChange={e => setSearch(e.target.value)} /></label>
    <Button disabled={disabled || searching || !search.trim()} onClick={async () => { setSearching(true); setError(""); try { const result = await request<{ places: Place[] }>(`/api/places?q=${encodeURIComponent(search)}&city=${encodeURIComponent(item.cityName || "")}`); setPlaces(result.places); if (!result.places.length) setError("没找到这个地方，换个说法试试。"); } catch (e) { setError(e instanceof Error ? e.message : "地点搜索失败。"); } finally { setSearching(false); } }}>{searching ? "查找中…" : "查找地点"}</Button>
    {!!error && <p role="status">{error}</p>}
    {places.map(place => <button className="mg-canvas-place-result" key={place.id} disabled={disabled} onClick={() => mutate({ type: "update", itemId: item.id, patch: { location: place } })}><b>{place.name}</b><br /><small>{place.address || place.city}</small></button>)}
    {!!item.location && <><p className="mg-canvas-status">当前：{String(item.location.name || item.name)}</p><Button variant="soft" disabled={disabled} onClick={()=>mutate({type:"update",itemId:item.id,patch:{location:undefined}})}>清除地点</Button></>}
  </div>;
}
