import type { DeepReadonly } from './editor.mjs';

export interface CanvasPoint { x: number; y: number }
export interface CanvasCamera extends CanvasPoint { zoom: number }
export interface CanvasGeometry {
  nodeWidth: number; nodeHeight: number; nodeGap: number; columnGap: number;
  padding: number; headerHeight: number;
}
export type CanvasMode = 'unknown' | 'walk' | 'bicycle' | 'car' | 'taxi' | 'bus' | 'metro' | 'train' | 'flight' | 'ferry';
export interface CanvasTimingInput { startMinute?: number; durationMinutes?: number; locked?: boolean }
export interface CanvasTripItem {
  id: string; name: string; day: number; period: 0 | 1 | 2; type: string;
  cityName?: string; time?: string; timing?: CanvasTimingInput;
  [key: string]: unknown;
}
export interface CanvasTrip {
  title?: string; cityName?: string; dayCount: number; items: CanvasTripItem[];
  [key: string]: unknown;
}
export interface CanvasConnection {
  id: string; fromId: string; toId: string; kind: 'travel' | 'overnight';
  mode: CanvasMode; durationMinutes: number | null; status: 'missing' | 'stale' | 'ready';
  signature?: string; source?: unknown; queriedAt?: string;
}
export interface CanvasSnapshot {
  trip: CanvasTrip; stash?: unknown[]; connections?: CanvasConnection[];
  version?: number; dirty?: boolean; canUndo?: boolean; canRedo?: boolean;
}
export interface CanvasCard { id: string; name: string; [key: string]: unknown }
export interface CanvasAsset {
  id: string; name: string; kind: 'photo' | 'illustration';
  category: 'place' | 'food' | 'transport' | 'activity' | 'decoration';
  status: 'ready' | 'planned'; src: string | null; style?: string;
  sprite?: { columns: number; rows: number; index: number };
  attribution?: { sourceUrl?: string | null; author?: string; license?: string; licenseUrl?: string | null; changes?: string };
  [key: string]: unknown;
}
export interface CanvasLibrary {
  resolveItem(item: CanvasTripItem): { card: CanvasCard | null; asset: CanvasAsset | null };
  transport(mode: CanvasMode): CanvasAsset | null;
}
export interface CanvasConstraint {
  openingWindows?: { startMinute: number; endMinute: number }[];
  closed?: boolean; sourceId?: string; date?: string;
}
export interface CanvasWarning {
  code: string; message: string; day: number; itemId?: string; edgeId?: string; sourceId?: string; date?: string;
}
export interface CanvasTiming {
  startMinute: number | null; endMinute: number | null; durationMinutes: number | null;
  arrivalMinute: number | null; locked: boolean;
  basis: 'unknown' | 'explicit' | 'calculated' | 'day_start';
  status: 'unknown' | 'partial' | 'planned'; issues: string[]; label: string; note: string;
}
export interface CanvasNode extends CanvasPoint {
  id: string; day: number; period: 0 | 1 | 2; index: number;
  width: number; height: number; item: CanvasTripItem;
  card: CanvasCard | null; asset: CanvasAsset | null; timing: CanvasTiming;
}
export interface CanvasEdge {
  id: string; fromId: string; toId: string; kind: 'travel' | 'overnight';
  mode: CanvasMode; durationMinutes: number | null; status: 'missing' | 'stale' | 'ready';
  category: 'overnight' | 'context' | 'same_place' | 'scheduled' | 'road';
  path: string; midpoint: CanvasPoint; angle: number; label: string;
  asset: CanvasAsset | null; source?: unknown; queriedAt?: string;
}
export interface CanvasDay extends CanvasPoint {
  day: number; label: string; cityName: string; width: number; headerHeight: number; height: number; nodeIds: string[];
}
export interface CanvasModel {
  days: CanvasDay[]; nodes: CanvasNode[]; edges: CanvasEdge[]; stash: unknown[];
  geometry: CanvasGeometry; warnings: CanvasWarning[];
  bounds: CanvasPoint & { width: number; height: number };
}
export interface CanvasOptions {
  library?: CanvasLibrary; geometry?: Partial<CanvasGeometry>;
  dayStartMinutes?: Record<number, number>;
  /** Caller must select constraints applicable to the intended travel date. */
  constraints?: Record<string, CanvasConstraint>;
}
export function formatMinute(value: number): string;
export function buildTripTiming(snapshot: DeepReadonly<CanvasSnapshot>, options?: Pick<CanvasOptions, 'constraints' | 'dayStartMinutes'>): {
  byId: Map<string, CanvasTiming>; warnings: CanvasWarning[];
};
/** Pure per-day flow projection. Original item.time text is never parsed. */
export function buildCanvasModel(snapshot: DeepReadonly<CanvasSnapshot>, options?: CanvasOptions): CanvasModel;
export function screenToCanvas(point: CanvasPoint, camera: CanvasCamera): CanvasPoint;
export function hitTestDrop(model: CanvasModel, point: CanvasPoint, options?: { draggedItemId?: string }): { day: number; period: 0 | 1 | 2; beforeId?: string } | null;
export interface PosterAsset {
  id: string; name: string; kind: CanvasAsset['kind']; category: CanvasAsset['category']; src: string; style: string;
  sprite?: CanvasAsset['sprite']; attribution?: CanvasAsset['attribution'];
}
export interface PosterStop {
  id: string; name: string; type: string; period: 0 | 1 | 2; periodLabel: string;
  cardId?: string; asset: PosterAsset | null; startMinute?: number; durationMinutes?: number;
}
export interface PosterModel {
  demoNotice?: string;
  title: string; revision: number | string; dayCount: number;
  days: { day: number; label: string; stops: PosterStop[]; connections: {
    fromId: string; toId: string; kind: 'travel' | 'overnight'; category?: string; fromName?: string; toName?: string; mode: CanvasMode;
    durationMinutes: number | null; label: string; asset: PosterAsset | null;
  }[] }[];
  credits: (NonNullable<CanvasAsset['attribution']> & { assetId: string })[];
  privacy: { includeAccommodation: boolean; includeExactTimes: boolean };
}
/** Use the actual persistence result; an unsaved dirty editor snapshot is rejected. */
export function buildPosterModel(saved: DeepReadonly<{
  trip: CanvasTrip; revision: number | string; extras?: { connections?: CanvasConnection[] }; dirty?: boolean;
}>, options?: { library?: CanvasLibrary; includeAccommodation?: boolean; includeExactTimes?: boolean }): PosterModel;
