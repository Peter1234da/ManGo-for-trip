import type { Trip } from './types';

export type TripStopClue = {
  type: string;
  name: string;
  cardId?: string;
  placeId?: string;
  placeQuery?: string;
  assetId?: string;
  cityId?: string;
  cityName?: string;
  location?: { name?: string; city?: string };
};

export type TripSummary = {
  id: string;
  revision?: number;
  title: string;
  city?: string;
  cityName?: string;
  dayCount: number;
  itemCount?: number;
  startDate?: string;
  departureDate?: string;
  date?: string;
  createdAt?: string;
  updatedAt?: string;
  cities?: string[];
  stops?: TripStopClue[];
};

const CACHE_PREFIX = 'mango-trip-summaries-v1:';
const cacheKey = (userId: string) => `${CACHE_PREFIX}${encodeURIComponent(userId)}`;

let activeUser: string | null = null;
let memoryCache: { userId: string; trips: TripSummary[] } | null = null;
let inFlight: { userId: string; key: string; promise: Promise<TripSummary[]> } | null = null;

function defaultStorage(): Storage | null {
  try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null; } catch { return null; }
}

function validSummary(value: unknown): value is TripSummary {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as TripSummary).id === 'string'
    && typeof (value as TripSummary).title === 'string'
    && typeof (value as TripSummary).dayCount === 'number';
}

/** True only when the summary lacks server-computed cities or photo clues and must fall back to GET /api/trips/:id. */
export function needsTripDetail(trip: TripSummary): boolean {
  return !Array.isArray(trip.stops) || !Array.isArray(trip.cities);
}

/** Clears cached summaries whenever the signed-in account changes so two accounts never see each other's trips. */
export function syncTripCacheAccount(userId: string | null, storage: Storage | null = defaultStorage()) {
  if (activeUser === userId) return;
  const previous = activeUser;
  activeUser = userId;
  if (memoryCache && memoryCache.userId !== userId) memoryCache = null;
  if (inFlight && inFlight.userId !== userId) inFlight = null;
  if (previous && storage) {
    try { storage.removeItem(cacheKey(previous)); } catch { /* Ignore storage errors. */ }
  }
}

export function readTripSummariesCache(userId: string | null, storage: Storage | null = defaultStorage()): TripSummary[] | null {
  syncTripCacheAccount(userId, storage);
  if (!userId) return null;
  if (memoryCache?.userId === userId) return memoryCache.trips;
  if (!storage) return null;
  try {
    const raw = storage.getItem(cacheKey(userId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as { userId?: unknown; trips?: unknown };
    if (record.userId !== userId || !Array.isArray(record.trips) || !record.trips.every(validSummary)) return null;
    memoryCache = { userId, trips: record.trips };
    return record.trips;
  } catch {
    return null;
  }
}

export function writeTripSummariesCache(userId: string, trips: TripSummary[], storage: Storage | null = defaultStorage()) {
  syncTripCacheAccount(userId, storage);
  memoryCache = { userId, trips };
  if (!storage) return;
  try {
    storage.setItem(cacheKey(userId), JSON.stringify({ userId, trips }));
  } catch { /* Private browsing or full sessionStorage still keeps the in-memory cache. */ }
}

/** Reset helper for tests. */
export function resetTripSummariesCacheForTests() {
  activeUser = null;
  memoryCache = null;
  inFlight = null;
}

/** Builds a TripSummary from an in-memory saved Trip so a newly saved trip shows up immediately before the refresh finishes. */
function summaryFromSavedTrip(trip: Trip): TripSummary {
  const items = Array.isArray(trip.items) ? trip.items : [];
  const itemCities = [...new Set(items.map(item => item.cityName).filter((name): name is string => !!name))];
  const cities = itemCities.length ? itemCities : (trip.cityName ? [trip.cityName] : []);
  const startDate = typeof trip.startDate === 'string' ? trip.startDate
    : typeof trip.departureDate === 'string' ? trip.departureDate
      : typeof trip.date === 'string' ? trip.date : undefined;
  const stops: TripStopClue[] = items
    .filter(item => item.type === 'place' || typeof item.assetId === 'string')
    .map(item => {
      const loc = item.location && typeof item.location === 'object' ? item.location as { name?: string; city?: string } : null;
      return {
        type: item.type,
        name: item.name,
        ...(typeof item.cardId === 'string' && item.cardId ? { cardId: item.cardId } : {}),
        ...(typeof item.placeId === 'string' && item.placeId ? { placeId: item.placeId } : {}),
        ...(typeof item.placeQuery === 'string' && item.placeQuery ? { placeQuery: item.placeQuery } : {}),
        ...(typeof item.assetId === 'string' && item.assetId ? { assetId: item.assetId } : {}),
        ...(typeof item.cityId === 'string' && item.cityId ? { cityId: item.cityId } : {}),
        ...(item.cityName ? { cityName: item.cityName } : {}),
        ...(loc && (loc.name || loc.city) ? { location: { ...(loc.name ? { name: loc.name } : {}), ...(loc.city ? { city: loc.city } : {}) } } : {}),
      };
    });
  return {
    id: trip.id!,
    revision: trip.revision,
    title: trip.title,
    city: trip.city,
    cityName: trip.cityName,
    dayCount: trip.dayCount,
    itemCount: items.length,
    ...(startDate ? { startDate } : {}),
    ...(typeof trip.createdAt === 'string' ? { createdAt: trip.createdAt } : {}),
    ...(typeof trip.updatedAt === 'string' ? { updatedAt: trip.updatedAt } : {}),
    cities,
    stops,
  };
}

/** Merges the currently active saved trip into a cached list if missing or newer, while keeping server order otherwise. */
export function mergeWorkspaceTripSummary(cached: TripSummary[] | null, savedTrip: Trip | null): TripSummary[] | null {
  if (!savedTrip?.id) return cached;
  if (!cached) return null;
  const existing = cached.find(row => row.id === savedTrip.id);
  if (!existing) return [summaryFromSavedTrip(savedTrip), ...cached];
  if ((savedTrip.revision ?? 0) > (existing.revision ?? 0)) {
    const updated = summaryFromSavedTrip(savedTrip);
    return [updated, ...cached.filter(row => row.id !== savedTrip.id)];
  }
  return cached;
}

/** Deduplicates identical concurrent GET /api/trips calls for the same account + revision key. */
export function loadTripSummaries(
  userId: string,
  revisionKey: string,
  fetcher: () => Promise<TripSummary[]>,
  storage: Storage | null = defaultStorage(),
): Promise<TripSummary[]> {
  syncTripCacheAccount(userId, storage);
  if (inFlight && inFlight.userId === userId && inFlight.key === revisionKey) return inFlight.promise;
  const promise = fetcher().then(trips => {
    if (activeUser === userId) writeTripSummariesCache(userId, trips, storage);
    return trips;
  }).finally(() => {
    if (inFlight?.promise === promise) inFlight = null;
  });
  inFlight = { userId, key: revisionKey, promise };
  return promise;
}
