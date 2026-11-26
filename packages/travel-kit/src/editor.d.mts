export type TransportMode = 'unknown' | 'walk' | 'bicycle' | 'car' | 'taxi' | 'bus' | 'metro' | 'train' | 'flight' | 'ferry';
export type ItemType = 'arrive' | 'place' | 'rest' | 'leave' | 'wake' | 'food';

export interface TripItem {
  id: string;
  name: string;
  type: ItemType;
  day: number;
  period: 0 | 1 | 2;
  /** Legacy prose; never treated as a confirmed clock time. */
  time?: string;
  cityName?: string;
  cityId?: string;
  cardId?: string;
  placeId?: string;
  foodAssetId?: string;
  assetId?: string;
  placeQuery?: string;
  routeRole?: 'context';
  activityKind?: 'stay' | 'coffee';
  /** Explicit editable timing, shared with the canvas projection. */
  timing?: { startMinute?: number; durationMinutes?: number; locked?: boolean };
  /** Legacy input fallback; prefer timing.startMinute. */
  startMinute?: number;
  /** Legacy input fallback; prefer timing.durationMinutes. */
  durationMinutes?: number;
  date?: string;
  location?: {
    id: string;
    lng: number;
    lat: number;
    city?: string;
    source?: string;
    crs?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface TripDocument {
  title: string;
  city: string;
  cityName: string;
  dayCount: number;
  items: TripItem[];
  startDate?: string;
  departureDate?: string;
  date?: string;
  revision?: number;
  [key: string]: unknown;
}

export interface TransportResult {
  durationMinutes: number;
  source: string;
  queriedAt: string;
  distanceMeters?: number;
  [key: string]: unknown;
}

export interface Connection {
  id: string;
  fromId: string;
  toId: string;
  kind: 'travel' | 'overnight';
  mode: TransportMode;
  signature: string;
  durationMinutes: number | null;
  status: 'missing' | 'stale' | 'ready';
  source?: string;
  queriedAt?: string;
  distanceMeters?: number;
  [key: string]: unknown;
}

export interface DropTarget {
  day: number;
  period: 0 | 1 | 2;
  /** Insert before an item in the target period, after removing the source. */
  beforeId?: string;
}

export type EditorCommand =
  | ({ type: 'move'; itemId: string } & DropTarget)
  | ({ type: 'insert'; item: TripItem } & DropTarget)
  | { type: 'stash'; itemId: string }
  | ({ type: 'restore'; itemId: string } & DropTarget)
  | { type: 'update'; itemId: string; patch: Partial<TripItem> }
  | { type: 'setTransport'; fromId: string; toId: string; mode: TransportMode }
  | { type: 'resolveTransport'; fromId: string; toId: string; signature: string; result: TransportResult };

export type DeepReadonly<T> = T extends (...args: never[]) => unknown ? T
  : T extends readonly (infer U)[] ? readonly DeepReadonly<U>[]
  : T extends object ? { readonly [P in keyof T]: DeepReadonly<T[P]> }
  : T;

/** A full editable value, including stash and route receipts. */
export interface EditorContent {
  trip: TripDocument;
  stash: TripItem[];
  connections: Connection[];
}

/** Stored with the workspace's current trip/draft, never shared across trips. */
export interface EditorHistory {
  schemaVersion: 1;
  past: EditorContent[];
  future: EditorContent[];
  checkpointPast: EditorContent[];
}

export type EditorSnapshot = DeepReadonly<{
  trip: TripDocument;
  stash: TripItem[];
  connections: Connection[];
  version: number;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}>;

export type SavePayload = DeepReadonly<{
  token: string;
  trip: TripDocument;
  extras: { schemaVersion: 1; stash: TripItem[]; connections: Connection[] };
}>;

export interface TripEditor {
  /** Stable reference until a state change; suitable for useSyncExternalStore. */
  snapshot(): EditorSnapshot;
  dispatch(command: EditorCommand): EditorSnapshot;
  /** Whole-document edits (Agent, place selection, dates) join the same stack. */
  replace(trip: TripDocument | DeepReadonly<TripDocument>, options?: {
    stash?: TripItem[] | DeepReadonly<TripItem[]>;
    connections?: Connection[] | DeepReadonly<Connection[]>;
  }): EditorSnapshot;
  exportHistory(): DeepReadonly<EditorHistory>;
  /** Return to the latest successful save without retaining discarded steps. */
  discard(): EditorSnapshot;
  undo(): EditorSnapshot;
  redo(): EditorSnapshot;
  /** Prepares immutable data only. Does not save anything. */
  prepareSave(): SavePayload;
  /** Call only after both trip and extras have actually persisted. */
  acknowledgeSave(token: string, receipt: {
    revision: number;
    trip?: TripDocument | DeepReadonly<TripDocument>;
    extras?: { stash?: TripItem[] | DeepReadonly<TripItem[]>; connections?: Connection[] | DeepReadonly<Connection[]> };
  }): EditorSnapshot;
  subscribe(listener: (snapshot: EditorSnapshot) => void): () => boolean;
}

export const TRANSPORT_MODES: readonly TransportMode[];
export function connectionId(fromId: string, toId: string): string;
export function connectionSignature(trip: TripDocument | DeepReadonly<TripDocument>, from: TripItem | DeepReadonly<TripItem>, to: TripItem | DeepReadonly<TripItem>, mode?: TransportMode): string;
export function createTripEditor(trip: TripDocument | DeepReadonly<TripDocument>, options?: {
  stash?: TripItem[] | DeepReadonly<TripItem[]>;
  connections?: Connection[] | DeepReadonly<Connection[]>;
  /** null means an itinerary has never been saved. Omission uses current trip. */
  baseline?: EditorContent | DeepReadonly<EditorContent> | null;
  history?: EditorHistory | DeepReadonly<EditorHistory>;
}): TripEditor;

export function routeCategory(from: TripItem, to: TripItem, mode?: TransportMode): 'overnight' | 'context' | 'same_place' | 'scheduled' | 'road';
