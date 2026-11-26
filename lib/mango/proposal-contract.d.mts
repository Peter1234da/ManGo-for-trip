import type { TripDocument, TripItem, TransportMode } from '../../packages/travel-kit/src/editor.mjs';

export type ProposalOperation =
  | { type: 'add'; item: TripItem; index?: number }
  | { type: 'remove'; id: string }
  | { type: 'update'; id: string; patch: Record<string, unknown>; clearFields?: string[] }
  | { type: 'move'; id: string; day?: number; period?: 0 | 1 | 2; index?: number }
  | { type: 'setTransport'; fromId: string; toId: string; mode: TransportMode };
export type ProposalChange = {
  schemaVersion: 1;
  mode: 'create' | 'patch' | 'replace';
  operations?: ProposalOperation[];
  tripPatch?: Record<string, unknown>;
  clearTripFields?: string[];
  referenceEvidence?: Record<string, unknown>;
};
export function applyProposalChange(previous: TripDocument | null, change: ProposalChange, proposal?: TripDocument): TripDocument;
