// Trip dates are stored as 'YYYY-MM-DD'. Day arithmetic reads them as UTC midnight so the result never shifts with
// the device's time zone. Shared by the server pipeline and the browser (canvas review, trip tags).

/** The date `days` days after `iso` (negative goes back). */
export function addDays(iso, days) {
  return new Date(Date.parse(iso + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}
