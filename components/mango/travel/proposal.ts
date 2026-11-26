import { applyProposalChange, type ProposalChange } from '../../../lib/mango/proposal-contract.mjs';
import type { TripDocument } from './CanvasKit';
import type { Trip } from './types';
export type { ProposalChange } from '../../../lib/mango/proposal-contract.mjs';

// Legacy create responses remain usable. A legacy whole document cannot prove
// a local edit preserved the draft, so an existing trip requires the contract.
export function reconcileProposal(proposal: Trip, previous: Trip | null, change?: ProposalChange): Trip {
  if (previous && !change) throw new Error('助手返回了旧版完整行程，无法确认局部修改范围。原草稿未改变，请重试。');
  return applyProposalChange(previous as TripDocument | null, change || { schemaVersion: 1, mode: 'create' }, proposal as TripDocument) as Trip;
}
