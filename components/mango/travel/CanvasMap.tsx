"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type { EditorSnapshot } from "./CanvasKit";
import { readJson } from "./read-json";
import { navigateTo, NavLink } from "../NavLink";
import { Icon } from "../Icon";
import { useAnimatedPresence } from "../useAnimatedPresence";
import { useTravelCatalog } from "./catalog";
import { isMapLocation } from "./CanvasKit";

type Overlay = object;
type MapView = {
  add(overlays: Overlay[]): void; remove(overlays: Overlay[]): void;
  setFitView(overlays: Overlay[], immediately?: boolean, padding?: number[], maxZoom?: number): void;
  on(event: "click", handler: () => void): void; off(event: "click", handler: () => void): void;
  getZoom(): number; setZoom(zoom: number, immediately?: boolean): void; destroy(): void;
};
type InfoWindow = { open(map: MapView, position: [number, number]): void; close(): void };
type SDK = {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => MapView;
  Marker: new (options: Record<string, unknown>) => Overlay & { on(event: "click", handler: () => void): void };
  Polyline: new (options: Record<string, unknown>) => Overlay;
  Pixel: new (x: number, y: number) => object;
  InfoWindow: new (options: Record<string, unknown>) => InfoWindow;
  TileLayer: new (options: Record<string, unknown>) => Overlay;
};
type MapRuntime = { view: MapView; engine: SDK };
type MapWindow = Window & { AMap?: SDK; _AMapSecurityConfig?: { serviceHost: string } };
let loading: Promise<SDK> | null = null;

async function loadMap(): Promise<SDK> {
  const host = window as MapWindow;
  if (host.AMap) return host.AMap;
  if (!loading) loading = (async () => {
    const response = await fetch("/api/config", { cache: "no-store" });
    const config = await readJson<{ configured?: boolean; jsKey?: string; serviceHost: string }>(response);
    if (!response.ok || !config.configured || !config.jsKey) throw new Error(config.error || "高德地图尚未配置，仍可使用流程画布。");
    const jsKey = config.jsKey;
    // The tunnel ends HTTPS before the server, so its own origin reads http://; an http:// service host is blocked as
    // mixed content and the map stays blank. The page's origin is the one the visitor actually reached.
    host._AMapSecurityConfig = { serviceHost: `${location.origin}/_AMapService` };
    return new Promise<SDK>((resolve, reject) => {
      const script = document.createElement("script");
      const timer = setTimeout(() => { script.remove(); reject(new Error("地图加载超时，请重试。")); }, 20000);
      script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(jsKey)}`;
      script.onload = () => { clearTimeout(timer); host.AMap ? resolve(host.AMap) : reject(new Error("地图未能加载，请检查配置。")); };
      script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error("地图加载失败，请检查网络后重试。")); };
      document.head.appendChild(script);
    });
  })().catch(error => { loading = null; throw error; });
  return loading;
}

type MapItem = EditorSnapshot["trip"]["items"][number];
function isLocated(item: MapItem) {
  return isMapLocation(item.location);
}
import { PERIODS as periods } from "./time";

export function CanvasMap({ snapshot, day }: { snapshot: EditorSnapshot; day: number | null }) {
  const router = useRouter();
  const surface = useRef<HTMLDivElement>(null);
  const overlays = useRef<Overlay[]>([]);
  const [runtime, setRuntime] = useState<MapRuntime | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focusedRef = useRef(focusedId);
  useLayoutEffect(() => { focusedRef.current = focusedId; }, [focusedId]);
  const ready = runtime !== null;
  const visible = snapshot.trip.items.filter(item => day === null || item.day === day);
  const located = visible.filter(isLocated);
  // 高德底图在国外放大后没有街道，只剩一片灰；行程里有国外地点时，叠一层 OpenStreetMap 的公开底图。
  const abroad = snapshot.trip.items.some(item => item.location?.source === "osm");
  const detailAction = useRef<(() => void) | null>(null);
  const closeDetail = useCallback(() => { detailAction.current = null; setFocusedId(null); }, []);
  const fit = () => {
    if (runtime && overlays.current.length) runtime.view.setFitView(overlays.current, true, [84, 40, 24, 24], 15);
  };
  const zoom = (change: number) => {
    const view = runtime?.view;
    if (view) view.setZoom(Math.max(3, Math.min(18, view.getZoom() + change)), true);
  };
  useEffect(() => {
    let active = true;
    let view: MapView | null = null;
    setError(""); setRuntime(null);
    loadMap().then(engine => {
      if (!active || !surface.current) return;
      view = new engine.Map(surface.current, { zoom: 11, viewMode: "2D", resizeEnable: true });
      view.on("click", closeDetail);
      setRuntime({ view, engine });
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; view?.off("click", closeDetail); view?.destroy(); overlays.current = []; };
  }, [retry, closeDetail]);
  useEffect(() => {
    if (!runtime || !abroad) return;
    const layer = new runtime.engine.TileLayer({ tileSize: 256, zIndex: 2, zooms: [3, 19],
      getTileUrl: (x: number, y: number, z: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png` });
    runtime.view.add([layer]);
    return () => runtime.view.remove([layer]);
  }, [runtime, abroad]);
  useEffect(() => {
    if (focusedId && !snapshot.trip.items.some(item => item.id === focusedId && (day === null || item.day === day))) setFocusedId(null);
  }, [snapshot, day, focusedId]);
  useEffect(() => {
    if (!runtime) return;
    const { engine, view } = runtime;
    view.remove(overlays.current);
    const selected = snapshot.trip.items.filter(item => day === null || item.day === day);
    const ids = new Set(selected.map(item => item.id));
    const next: Overlay[] = [];
    selected.forEach((item, index) => {
      if (!isLocated(item)) return;
      const badge = document.createElement("button");
      badge.type = "button";
      badge.className = "mg-canvas-map-marker";
      badge.textContent = String(index + 1);
      badge.setAttribute("aria-label", `第 ${index + 1} 站，${item.name}，查看地点信息`);
      badge.setAttribute("aria-haspopup", "dialog");
      const select = () => { detailAction.current = null; setFocusedId(item.id); };
      badge.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); } });
      const marker = new engine.Marker({ position: [item.location!.lng, item.location!.lat], anchor: "center", bubble: false, title: `${item.name} · 第 ${item.day + 1} 天`, content: badge });
      marker.on("click", select);
      next.push(marker);
    });
    snapshot.connections.forEach(connection => {
      const coordinates = connection.coordinates;
      if (!ids.has(connection.fromId) || !ids.has(connection.toId) || connection.kind !== "travel" || connection.status !== "ready" || !Array.isArray(coordinates) || coordinates.length < 2) return;
      next.push(new engine.Polyline({ path: coordinates, strokeColor: "#b78b36", strokeWeight: 5, strokeOpacity: .85, showDir: true }));
    });
    overlays.current = next;
    if (!next.length) return;
    view.add(next);
    const active = selected.find(item => item.id === focusedRef.current && isLocated(item));
    if (!active) view.setFitView(next, true, [84, 40, 24, 24], 15);
  }, [snapshot, day, runtime]);
  const status = error || (!ready ? "正在加载地图…" : !located.length ? "这一天还没有已定位的地点，可切回画布查看安排。" : "");
  return <div className="mg-canvas-map">
    <div className="mg-canvas-map-surface" ref={surface} aria-label="高德行程地图" />
    <div role="group" aria-label="地图视口" style={{ position: "absolute", top: 12, right: 16, display: "flex", gap: 6 }}>
      <button className="mg-canvas-mini" disabled={!ready || !located.length} onClick={() => { closeDetail(); fit(); }}>查看全景</button>
      <button className="mg-canvas-mini" aria-label="缩小地图" disabled={!ready} onClick={() => zoom(-1)}>−</button>
      <button className="mg-canvas-mini" aria-label="放大地图" disabled={!ready} onClick={() => zoom(1)}>＋</button>
    </div>
    {abroad && <a className="mg-canvas-map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>}
    {status && <div className="mg-canvas-map-status" role="status">{status}{error && <button className="mg-canvas-mini" onClick={() => setRetry(x => x + 1)}>重试</button>}</div>}
    {runtime && <MapPlacePopup runtime={runtime} item={located.find(item => item.id === focusedId) ?? null} snapshot={snapshot} onClose={closeDetail} onExit={() => {
      const action = detailAction.current; detailAction.current = null; action?.();
    }} onDetails={id => {
      detailAction.current = () => navigateTo(router, `/place?item=${encodeURIComponent(id)}`);
      setFocusedId(null);
    }} />}
  </div>;
}

/** A native map anchor owns positioning; React owns content and the reversible exit. */
function MapPlacePopup({ runtime, item, snapshot, onClose, onExit, onDetails }: {
  runtime: MapRuntime; item: MapItem | null; snapshot: EditorSnapshot;
  onClose(): void; onExit(): void; onDetails(id: string): void;
}) {
  const { library } = useTravelCatalog();
  const [host] = useState(() => document.createElement("div"));
  const windowRef = useRef<InfoWindow | null>(null);
  const { value: shown, ref: popupElement, closing } = useAnimatedPresence<MapItem, HTMLElement>(item, "up", onExit);
  useLayoutEffect(() => {
    const popup = new runtime.engine.InfoWindow({
      isCustom: true, content: host, anchor: "bottom-center", offset: new runtime.engine.Pixel(0, -26),
      autoMove: true, avoid: [84, 20, 32, 20], closeWhenClickMap: false,
    });
    windowRef.current = popup;
    return () => { popup.close(); windowRef.current = null; };
  }, [runtime, host]);
  const lng = shown?.location?.lng, lat = shown?.location?.lat;
  useLayoutEffect(() => {
    // Keeping `shown` during the reverse also keeps the geographic anchor alive.
    if (lng !== undefined && lat !== undefined) windowRef.current?.open(runtime.view, [lng, lat]);
    else windowRef.current?.close();
  }, [runtime, lng, lat, shown?.id]);
  useEffect(() => {
    if (!item) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [item, onClose]);
  if (!shown) return null;
  const description = library.resolveItem(shown).card?.description;
  const address = String(shown.location?.address || shown.location?.name || "");
  const incoming = snapshot.connections.find(connection => connection.toId === shown.id && connection.kind === "travel");
  return createPortal(<section ref={popupElement} inert={closing} className="mg-canvas-map-popup" role="dialog" aria-label={`${shown.name}的地点信息`}
    onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
    <div className="mg-canvas-map-popup__body">
      <header><div><h2>{shown.name}</h2><p className="mg-canvas-map-popup__meta">第 {shown.day + 1} 天 · {periods[shown.period]}</p></div><button type="button" className="mg-canvas-map-popup__close" aria-label="关闭地点信息" onClick={onClose}><Icon name="close" size={16} /></button></header>
      {description && <p className="mg-canvas-map-popup__description">{description}</p>}
      {shown.time && <p className="mg-canvas-map-popup__note">{shown.time}</p>}
      {address && <p className="mg-canvas-map-popup__address"><Icon name="pin" size={14} /><span>{address}</span></p>}
      {incoming?.status === "ready" && incoming.durationMinutes !== null && <p className="mg-canvas-map-popup__meta">从上一站过来约 {Math.round(incoming.durationMinutes)} 分钟</p>}
      <NavLink href={`/place?item=${encodeURIComponent(shown.id)}`} className="mg-canvas-map-popup__details" onClick={event => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault(); onDetails(shown.id);
      }}>查看详情<Icon name="chevron" size={14} /></NavLink>
    </div>
  </section>, host);
}
