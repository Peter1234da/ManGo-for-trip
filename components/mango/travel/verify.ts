import { createAmapRouteResolver, refreshTransport, type TripEditor, type TransportMode } from "./CanvasKit";

type Place = { id: string; name: string; lng: number; lat: number; source: "amap" | "osm"; crs: "GCJ-02" | "WGS-84"; address?: string; city?: string };
type Request = <T>(path: string, options?: { signal?: AbortSignal }) => Promise<T>;

/** Straight-line distance in km between two map points. */
function distanceKm(a: { lng: number; lat: number }, b: { lng: number; lat: number }) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** A search hit counts only when its name really is the place asked for: the same name, or (for names of three
 *  characters or more) one contains the other or they share three characters in a row. A near miss stays 位置待定 rather than pinning the wrong spot. */
function samePlace(found: string, wanted: string) {
  const a = found.replace(/\s/g, ""), b = wanted.replace(/\s|一带|附近|周边/g, "");
  if (!a || !b) return false;
  if (a === b) return true;
  // A two-character name (洱海, 苍山) is a whole lake or range: only the exact name counts, never 洱海公园 20 km away.
  if (b.length < 3) return false;
  if (a.includes(b) || b.includes(a)) return true;
  for (let i = 0; i + 3 <= b.length; i++) if (a.includes(b.slice(i, i + 3))) return true;
  return false;
}

/** How to get between two stops when nobody has said yet. On the map: on foot when close, a taxi across town,
 *  driving between towns. Without both ends on the map (a meal, a rest): a taxi to or from a station, otherwise
 *  on foot, since such a stop is usually right by the one before it. */
function guessMode(km: number | null, ends: { type?: unknown }[]): TransportMode {
  if (km !== null) return km <= 1.2 ? "walk" : km <= 60 ? "taxi" : km <= 150 ? "car" : "train";
  return ends.some(item => item.type === "arrive" || item.type === "leave") ? "taxi" : "walk";
}

/** Speed (km/h), detour on the road and fixed overhead (waiting, parking) per way of travelling. */
const PACE: Partial<Record<TransportMode, [number, number]>> = { walk: [4.5, 0], bicycle: [12, 0], car: [40, 5], taxi: [32, 5], bus: [18, 10], metro: [30, 10], train: [120, 30], flight: [600, 90], ferry: [20, 15] };
/** A typical leg when the distance is not known. */
const TYPICAL: Partial<Record<TransportMode, number>> = { walk: 10, bicycle: 10, car: 15, taxi: 15, bus: 25, metro: 20, train: 120, flight: 150, ferry: 40 };
/** A rough time for a leg, rounded to 5 minutes: from the straight-line distance (×1.3 for real roads) when both
 *  ends are on the map, else a typical time for that way of travelling. Shown as 约 until AMap gives a real one. */
export function estimateMinutes(mode: TransportMode, km: number | null) {
  const pace = PACE[mode];
  if (!pace) return null;
  const raw = km === null ? TYPICAL[mode] ?? 15 : km * 1.3 / pace[0] * 60 + pace[1];
  return Math.max(5, Math.round(raw / 5) * 5);
}
type Located = { lng: number; lat: number };
const located = (value: unknown): value is Located => !!value && Number.isFinite((value as Located).lng) && Number.isFinite((value as Located).lat);
/** Straight-line km between two stops of the trip, or null when either is not on the map. */
export function legKm(items: readonly { id: string; location?: unknown }[], fromId: string, toId: string) {
  const from = items.find(item => item.id === fromId)?.location, to = items.find(item => item.id === toId)?.location;
  return located(from) && located(to) ? distanceKm(from, to) : null;
}

/** Every leg with a way of travelling gets a time: AMap's real one where it can route it, a rough estimate for the
 *  rest. Legs that already have a time are left alone. */
export async function fillTravelTimes(editor: TripEditor, signal?: AbortSignal) {
  try { await refreshTransport(editor, createAmapRouteResolver(), { signal }); } catch { /* offline: estimates below */ }
  if (signal?.aborted) return;
  const now = editor.snapshot(), queriedAt = new Date().toISOString();
  for (const leg of now.connections) {
    const category = (leg as { category?: string }).category;
    if (leg.kind !== "travel" || leg.mode === "unknown" || leg.status === "ready" || category === "context" || category === "same_place") continue;
    const km = legKm(now.trip.items, leg.fromId, leg.toId);
    // Without both ends on the map only a short walk can be guessed (a meal next to the last stop). A taxi from
    // 潮汕站 into an unplaced 牌坊街 is 40 minutes, not a "typical" 15: leave it 耗时待查 rather than invent one.
    if (km === null && leg.mode !== "walk") continue;
    const minutes = estimateMinutes(leg.mode, km);
    if (minutes === null) continue;
    try { editor.dispatch({ type: "resolveTransport", fromId: leg.fromId, toId: leg.toId, signature: leg.signature, result: { durationMinutes: minutes, source: "estimate", queriedAt } }); } catch { /* leave it without a time */ }
  }
}

/** Checks a fresh itinerary against the map, quietly, right after 团团 drafts it:
 *  1. finds the map position of each sight that has none yet (by 团团's search words, else by its name);
 *  2. picks a way of travelling for every leg still at 怎么去？;
 *  3. asks AMap (same /api/route the canvas uses) how long each leg takes, and estimates the ones it cannot route.
 *  A place it cannot confirm shows as 位置待定; an estimated time shows as 约 on the canvas. */
export async function verifyDraft(editor: TripEditor, request: Request, signal: AbortSignal) {
  const trip = editor.snapshot().trip;
  // A single search per city and place. The server spaces map requests, so
  // overlap network latency without queuing an entire long itinerary at once.
  const lookupKey = (item: typeof trip.items[number], fallback: string) => {
    const query = typeof item.placeQuery === "string" && item.placeQuery ? item.placeQuery : item.type === "place" ? item.name : "";
    return !query || item.location ? "" : `/api/places?q=${encodeURIComponent(query)}&city=${encodeURIComponent(item.cityName || fallback)}`;
  };
  const searches = new Map<string, typeof trip.items[number][]>();
  for (const item of trip.items) {
    const key = lookupKey(item, trip.cityName || "");
    if (!key) continue;
    const group = searches.get(key);
    if (group) group.push(item);
    else searches.set(key, [item]);
  }
  const pending = searches.entries();
  async function locate() {
    for (const [path, items] of pending) {
      if (signal.aborted) return;
      try {
        const { places } = await request<{ places: Place[] }>(path, { signal });
        if (signal.aborted) return;
        const query = String(items[0].placeQuery || items[0].name);
        // 国外地点由服务端按城市范围和名字核对过（日文汉字和简体字对不上字面），直接用。
        const hit = places.find(place => place.source === "osm") || places.find(place => place.name.replace(/\s/g, "") === query.replace(/\s/g, "")) || places.find(place => samePlace(place.name, query));
        if (!hit) continue;
        for (const item of items) {
          const current = editor.snapshot().trip;
          const match = current.items.find(candidate => candidate.id === item.id);
          if (match && match.name === item.name && lookupKey(match, current.cityName || "") === path) {
            editor.dispatch({ type: "update", itemId: item.id, patch: { location: hit } });
          }
        }
      } catch { /* Not found or offline: the stop stays 位置待定. */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(searches.size, 3) }, locate));
  if (signal.aborted) return;
  await completeLegs(editor, signal);
}

/** Every leg still at 怎么去？ gets a way of travelling, then every leg gets a time (AMap, else an estimate).
 *  Runs after 团团 drafts a trip and after each drag, since a drop makes new neighbours. */
export async function completeLegs(editor: TripEditor, signal?: AbortSignal) {
  const now = editor.snapshot(), byId = new Map(now.trip.items.map(item => [item.id, item]));
  for (const leg of now.connections) {
    const category = (leg as { category?: string }).category;
    if (leg.kind !== "travel" || leg.mode !== "unknown" || category === "context" || category === "same_place") continue;
    const mode = guessMode(legKm(now.trip.items, leg.fromId, leg.toId), [byId.get(leg.fromId) || {}, byId.get(leg.toId) || {}]);
    try { editor.dispatch({ type: "setTransport", fromId: leg.fromId, toId: leg.toId, mode }); } catch { /* leave it unknown */ }
  }
  if (signal?.aborted) return;
  await fillTravelTimes(editor, signal);
}
