import type { SavePayload } from './editor.mjs';
import type { TravelCatalog } from './library.mjs';
import type { SavedJourney } from './adapters.mjs';
export interface LocalSavedJourney extends SavedJourney { schemaVersion: 1; id: string; savedAt: string }
/** One instance per storage directory, in one local Node application process. */
export function createFileRepository(directory: string): {
  readTrip(id: string): Promise<LocalSavedJourney | null>;
  saveTrip(id: string, payload: SavePayload, options: { expectedRevision: number }): Promise<{ revision: number }>;
  readCatalog(): Promise<TravelCatalog | null>;
  saveCatalog(catalog: TravelCatalog): Promise<void>;
};
