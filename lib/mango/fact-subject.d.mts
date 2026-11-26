export type FactSubject = { type: 'venue' } | { type: 'part'; name: string } | { type: 'mixed' };
export function normalizeFactSubject(value: unknown): FactSubject | null;
export function factSubjectKey(value: unknown): string | null;
export function canUseVenueExecution(subject: unknown): boolean;
