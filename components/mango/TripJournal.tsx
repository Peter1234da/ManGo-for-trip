"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTravel } from "@/components/mango/travel/TravelProvider";
import { useTravelCatalog, type TravelLibrary } from "@/components/mango/travel/catalog";
import { getIdentitySnapshot, subscribeIdentity } from "@/components/mango/travel/identity";
import {
  loadTripSummaries,
  mergeWorkspaceTripSummary,
  needsTripDetail,
  readTripSummariesCache,
  syncTripCacheAccount,
  type TripSummary,
} from "@/components/mango/travel/trip-cards-cache";
import type { TripItem as KitItem } from "@/components/mango/travel/CanvasKit";
import type { Trip } from "@/components/mango/travel/types";

if (typeof window !== "undefined") {
  subscribeIdentity(() => {
    const identity = getIdentitySnapshot();
    syncTripCacheAccount(identity.status === "authenticated" ? identity.userId : null);
  });
}

export type TripCard = {
  id: string; title: string;
  /** Cities in visiting order. */
  cities: string[];
  days: number;
  /** Departure as "11·02". */
  date: string | null;
  /** Departure as an ISO day, for whether the trip is under way. */
  start: string | null;
  /** How many stops and notes the plan holds. */
  itemCount: number;
  /** The year it is listed under: its departure year, else the year it was planned. */
  year: string;
  /** The cover: a photograph of the trip's best-known sight, else of its city's top sight. */
  photo: string | null;
  /** The city the cover should show: where the trip goes, never the city it sets off from. */
  coverCity: string;
};

/** A saved trip as a card: its cover photograph, its cities in order, and its departure.
 *  The cover is the trip's best-known sight: there is no popularity figure, but the library lists each city's
 *  headline sights first (大理: 洱海, 大理古城), so the stop whose place comes earliest there with a real photo
 *  wins. With no photo among its stops, the cover is the top sight of the trip's city. */
function tripCard(trip: TripSummary, full: Trip | null, library: TravelLibrary, rank: Map<string, number>): TripCard {
  const rawDate = trip.startDate || trip.departureDate || trip.date || "";
  const start = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDate), made = /^(\d{4})/.exec(trip.createdAt || "");
  const year = start?.[1] || made?.[1] || "";
  const items = full?.items || trip.stops || [];
  const cities = full
    ? [...new Set(full.items.map(item => item.cityName).filter((name): name is string => !!name))]
    : (trip.cities?.length ? trip.cities : trip.cityName ? [trip.cityName] : []);
  const shots = items.flatMap(item => {
    const { card, asset } = library.resolveItem(item as unknown as KitItem);
    return asset?.kind === "photo" && asset.src ? [{ src: asset.src, rank: card ? rank.get(card.id) ?? 9999 : 9999 }] : [];
  });
  shots.sort((a, b) => a.rank - b.rank);
  let photo = shots[0]?.src || null;
  // A trip that sets off from home lists home first (广州 · 厦门): the cover belongs to where it goes, so the trip's
  // own destination wins, and failing that every city but the first.
  const destination = (full?.cityName || trip.cityName || "").replace(/市$/, "");
  const coverCities = destination ? [destination, ...cities.filter(city => city !== destination && city !== cities[0])] : cities.length > 1 ? cities.slice(1) : cities;
  if (!photo && coverCities.length) for (const card of library.findCards()) {
    if (!coverCities.includes(card.cityName) || !card.assetId) continue;
    const asset = library.getAsset(card.assetId);
    if (asset?.kind === "photo" && asset.src) { photo = asset.src; break; }
  }
  return {
    id: trip.id,
    title: trip.title,
    days: trip.dayCount,
    date: start ? `${start[2]}·${start[3]}` : null,
    start: start ? start[0] : null,
    itemCount: trip.itemCount ?? items.length,
    photo,
    coverCity: coverCities[0] || "",
    year,
    cities,
  };
}

/**
 * Saved trips as cards, newest first.
 * Shows the account-scoped cached list immediately (shared by Home and Profile in memory + sessionStorage),
 * refreshes GET /api/trips in the background, and only falls back to GET /api/trips/:id when a summary lacks
 * server-computed photo clues.
 */
export function useTripCards(limit = Infinity) {
  const { state, session, request } = useTravel(), api = useRef(request);
  useEffect(() => { api.current = request; }, [request]);
  const { library } = useTravelCatalog();
  const userId = session.status === "authenticated" ? session.userId : null;

  const [view, setView] = useState<{ userId: string | null; trips: TripSummary[] | null }>(() => ({
    userId,
    trips: userId ? readTripSummariesCache(userId) : null,
  }));
  const [details, setDetails] = useState<{ userId: string | null; map: Record<string, Trip | null> }>(() => ({
    userId,
    map: {},
  }));

  if (view.userId !== userId) {
    syncTripCacheAccount(userId);
    setView({ userId, trips: userId ? readTripSummariesCache(userId) : null });
  }
  if (details.userId !== userId) {
    setDetails({ userId, map: {} });
  }

  const revisionKey = `${state.trip?.id || ""}:${state.trip?.revision ?? ""}`;
  useEffect(() => {
    if (!state.ready || !userId) return;
    let active = true;
    loadTripSummaries(
      userId,
      revisionKey,
      () => api.current<{ trips: TripSummary[] }>("/api/trips").then(data => data.trips),
    ).then(
      fresh => { if (active) setView({ userId, trips: fresh }); },
      () => { if (active) setView(old => old.userId === userId ? { userId, trips: old.trips ?? [] } : old); },
    );
    return () => { active = false; };
  }, [state.ready, userId, revisionKey]);

  const trips = useMemo(
    () => mergeWorkspaceTripSummary(view.trips, state.role === "owner" ? state.trip : null),
    [view.trips, state.role, state.trip],
  );

  useEffect(() => {
    if (!trips?.length || !userId) return;
    const missing = trips.slice(0, limit).filter(trip => needsTripDetail(trip) && !(trip.id in details.map));
    if (!missing.length) return;
    let active = true;
    const controller = new AbortController();
    void (async () => {
      for (let i = 0; i < missing.length && active; i += 4) {
        const batch = missing.slice(i, i + 4);
        const full = await Promise.all(batch.map(trip =>
          api.current<{ trip: Trip }>(`/api/trips/${encodeURIComponent(trip.id)}`, { signal: controller.signal }).then(data => data.trip, () => null),
        ));
        if (active) {
          setDetails(old => old.userId === userId
            ? { userId, map: { ...old.map, ...Object.fromEntries(batch.map((trip, j) => [trip.id, full[j]])) } }
            : old);
        }
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [trips, limit, userId, details.map]);

  const baseCards = useMemo(() => {
    const rank = new Map(library.findCards().map((card, i) => [card.id, i]));
    return (trips || []).slice(0, limit).map(trip => tripCard(trip, details.map[trip.id] ?? null, library, rank));
  }, [trips, details.map, library, limit]);

  // A trip with no photo of ours borrows a real one: the best-rated sight of its city on 高德, looked up once per city
  // and remembered on this device, so a trip to anywhere still gets a proper cover.
  // Read after mount: the server render has no device storage, and both renders must start the same.
  const [covers, setCovers] = useState<Record<string, string> | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- device storage is only readable in the browser.
  useEffect(() => { setCovers(readCityCovers()); }, []);
  useEffect(() => {
    if (!covers) return;
    const wanted = [...new Set(baseCards.filter(card => !card.photo && card.coverCity).map(card => card.coverCity))].filter(city => !(city in covers));
    if (!wanted.length || !userId) return;
    let active = true;
    void (async () => {
      for (const city of wanted.slice(0, 4)) {
        const photo = await api.current<{ places: { photos: string[] }[] }>(`/api/explore?${new URLSearchParams({ city, kind: "sight" })}`)
          .then(data => data.places.find(place => place.photos.length)?.photos[0] || "", () => null);
        if (!active) return;
        if (photo === null) continue; // offline or out of quota: try again another time
        setCovers(old => { const next = { ...old, [city]: photo }; writeCityCovers(next); return next; });
      }
    })();
    return () => { active = false; };
  }, [baseCards, covers, userId]);
  const cards = useMemo(() => baseCards.map(card => card.photo || !covers?.[card.coverCity] ? card : { ...card, photo: covers[card.coverCity] }), [baseCards, covers]);

  return { trips, cards };
}

const CITY_COVER_KEY = "mango-city-covers-v1";
/** City → cover photo found on 高德 ("" when the city had none, so it is not asked again). */
function readCityCovers(): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try { const value = JSON.parse(localStorage.getItem(CITY_COVER_KEY) || "{}"); return value && typeof value === "object" ? value : {}; } catch { return {}; }
}
function writeCityCovers(value: Record<string, string>) {
  try { localStorage.setItem(CITY_COVER_KEY, JSON.stringify(value)); } catch { /* covers are found again next time */ }
}
