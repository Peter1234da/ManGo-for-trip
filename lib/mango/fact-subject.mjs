// Applicability is curated metadata, never inferred from a place-name substring.
export function normalizeFactSubject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.type === 'venue' || value.type === 'mixed') return { type: value.type };
  if (value.type !== 'part' || typeof value.name !== 'string') return null;
  const name = value.name.trim().replace(/\s+/g, ' ');
  return name && name.length <= 100 ? { type: 'part', name } : null;
}

export function factSubjectKey(value) {
  const subject = normalizeFactSubject(value);
  return subject ? subject.type === 'part' ? `part:${subject.name}` : subject.type : null;
}

// Legacy execution records retain their established whole-place semantics.
// A reviewed partial/mixed statement cannot supply a whole-place constraint.
export function canUseVenueExecution(subject) {
  return subject == null || normalizeFactSubject(subject)?.type === 'venue';
}
