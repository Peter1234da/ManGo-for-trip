import type { FactSubject } from './fact-subject.mjs';
export type ExecutionCondition = 'holiday' | 'weather' | 'seasonal' | 'notice' | 'weekly_exception';
export type ExecutionBasis = 'dated' | 'published_rule';
export type ExecutionFields = {
  openingWindows?: readonly { startMinute: number; endMinute: number }[];
  /** Admission stops at this minute; distinct from the venue closing time. */
  lastEntryMinute?: number;
  closed?: boolean;
  reservationRequired?: boolean;
};
export type WeeklyExecution = ExecutionFields & {
  weekdays: readonly number[];
  quote: string;
  unresolvedConditions?: readonly ExecutionCondition[];
};
export type ExecutionException = ExecutionFields & {
  from: string;
  until: string;
  quote: string;
  unresolvedConditions?: readonly ExecutionCondition[];
};
export type ExecutionDetails = ExecutionFields & {
  scope: 'venue' | 'access';
  basis?: ExecutionBasis;
  weekly?: readonly WeeklyExecution[];
  exceptions?: readonly ExecutionException[];
  unresolvedConditions?: readonly ExecutionCondition[];
};
export type ExecutionSource = {
  id: string; sourceType?: string; excerpt?: string; isCurrent?: boolean;
  queriedAt?: string | null; validFrom?: string | null; validUntil?: string | null;
};
export type ExecutionRecord = {
  subject?: FactSubject;
  kind?: string; quote?: string; status?: string; sourceIds?: readonly string[];
  validFrom?: string | null; validUntil?: string | null;
  execution?: ExecutionDetails;
};
export type ExecutionClause = ExecutionFields & {
  scope: 'venue' | 'access'; priority: number; basis: ExecutionBasis; quote: string;
};
export function executionDate(value: unknown): string | null;
export function executionQuote(value: unknown): string;
export function normalizeExecution(value: unknown, context: {
  kind?: string; quote?: string; matched: readonly ExecutionSource[];
  validFrom?: string | null; validUntil?: string | null; backed: boolean;
}): ExecutionDetails | null;
export function executionForDate(fact: ExecutionRecord, sources: readonly ExecutionSource[], date: string | null): {
  clauses: ExecutionClause[]; pending: string[]; blocked: {scope:'venue'|'access';fields:(keyof ExecutionFields)[];conditions:readonly ExecutionCondition[]}[]; normalized: ExecutionDetails | null;
};
export const conditionMessages: Record<ExecutionCondition, string>;
