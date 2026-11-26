import type { Trip, TripItem } from './types';

export type TripProgress = { schemaVersion: 3; completed: Record<string, string> };
export const emptyTripProgress = (): TripProgress => ({ schemaVersion: 3, completed: {} });
const string = (value: unknown) => typeof value === 'string' ? value : '';
export function tripProgressKey(ownerId: string, tripId: string) {
  return `mango-trip-progress-v3:${encodeURIComponent(ownerId)}:${encodeURIComponent(tripId)}`;
}
const legacyKey = (trip: Trip) => `mango-trip-progress-v1:${trip.id}:${trip.revision || 0}`;
const previousKey = (ownerId: string, trip: Trip) => `mango-trip-progress-v2:${encodeURIComponent(ownerId)}:${trip.id}:${trip.revision || 0}`;

// This identifies the activity, not its scheduled position. Moving an existing
// visit or changing its time should not erase what the traveler already did.
function activityIdentity(item: TripItem, trip: Trip): string {
  const place = item.location, itemCity = item.cityName || place?.city;
  return JSON.stringify({
    name: item.name, type: item.type, activityKind: string(item.activityKind),
    cityName: itemCity || trip.cityName, cityId: string(item.cityId) || (itemCity ? '' : trip.city),
    placeId: string(item.placeId), placeQuery: string(item.placeQuery),
    location: place ? { id: place.id, name: place.name, lng: place.lng, lat: place.lat, city: place.city || '', source: place.source, crs: place.crs } : null,
  });
}
function currentTripProgress(record: TripProgress, trip: Trip): TripProgress {
  return { schemaVersion: 3, completed: Object.fromEntries(trip.items.flatMap(item => {
    const signature = activityIdentity(item, trip);
    return record.completed[item.id] === signature ? [[item.id, signature]] : [];
  })) };
}
export function completedTripItemIds(record: TripProgress, trip: Trip): string[] {
  return Object.keys(currentTripProgress(record, trip).completed);
}
export function updateTripProgress(record: TripProgress, trip: Trip, item: TripItem, completed: boolean): TripProgress {
  const next: TripProgress = { schemaVersion: 3, completed: { ...record.completed } };
  if (completed) next.completed[item.id] = activityIdentity(item, trip);
  else delete next.completed[item.id];
  return next;
}
function parseProgress(raw: string): TripProgress {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || !('schemaVersion' in value) || value.schemaVersion !== 3 || !('completed' in value)
    || !value.completed || typeof value.completed !== 'object' || Array.isArray(value.completed)
    || !Object.values(value.completed).every(signature => typeof signature === 'string')) throw new Error('本地完成记录格式无法读取，原记录仍保留。');
  return value as TripProgress;
}
function progressFromIds(raw: string, trip: Trip): TripProgress {
  const ids: unknown = JSON.parse(raw);
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) throw new Error('旧版完成记录格式无法读取，原记录仍保留。');
  return { schemaVersion: 3, completed: Object.fromEntries(trip.items.filter(item => ids.includes(item.id)).map(item => [item.id, activityIdentity(item, trip)])) };
}
export function readTripProgress(ownerId: string, trip: Trip) {
  const stored = localStorage.getItem(tripProgressKey(ownerId, trip.id!));
  if (stored !== null) {
    // Reconcile for display rather than deleting unmatched entries on read.
    // An older open trip version must not erase a newer activity's completion.
    return { record: parseProgress(stored), hasAccountRecord: true, pendingWrite: false, legacyAvailable: false };
  }
  // Only the current saved revision can give old bare IDs an activity identity.
  // Older revisions may refer to a replaced place; never scan or merge them.
  const previous = localStorage.getItem(previousKey(ownerId, trip));
  if (previous !== null) return { record: progressFromIds(previous, trip), hasAccountRecord: true, pendingWrite: true, legacyAvailable: false };
  return { record: emptyTripProgress(), hasAccountRecord: false, pendingWrite: false, legacyAvailable: localStorage.getItem(legacyKey(trip)) !== null };
}
export function saveTripProgress(ownerId: string, trip: Trip, record: TripProgress) {
  localStorage.setItem(tripProgressKey(ownerId, trip.id!), JSON.stringify(record));
}
