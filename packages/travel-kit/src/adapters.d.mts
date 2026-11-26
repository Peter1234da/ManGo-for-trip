import type { Connection, DeepReadonly, TripDocument, TripEditor, SavePayload, TransportResult } from './editor.mjs';
export type RouteResolver = (connection: DeepReadonly<Connection>, trip: DeepReadonly<TripDocument>, options?: { signal?: AbortSignal }) => Promise<TransportResult | null>;
export function createAmapRouteResolver(options?: { fetchImpl?: typeof fetch; endpoint?: string }): RouteResolver;
export function refreshTransport(editor: TripEditor, resolver: RouteResolver, options?: { signal?: AbortSignal }): Promise<{
  updated: string[]; skipped: string[]; failed: { id: string; message: string }[];
}>;
export interface SavedJourney { trip: DeepReadonly<TripDocument>; extras: SavePayload['extras']; revision: number }
export interface LegacyBundle {
  token: string; trip: TripDocument;
  extras: SavePayload['extras'] & { tripFields: Record<string, unknown>; itemFields: Record<string, Record<string, unknown>> };
}
export function splitLegacySave(payload: SavePayload): LegacyBundle;
export function mergeLegacySave(bundle: Omit<LegacyBundle, 'token'> & { revision: number }): SavedJourney;
export function createSaveAction(editor: TripEditor,
  persist: (payload: SavePayload, options: { expectedRevision: number }) => Promise<{ revision: number }>,
  options?: { revision?: number }): () => Promise<SavedJourney>;
