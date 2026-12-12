// Shared by the forecast, the itinerary and the day's screen. Keep a
// negative sign separate from the punctuation between the two readings.
export function temperatureRange({ minC, maxC }) {
  const separator = minC < 0 || maxC < 0 ? ' 到 ' : '—';
  return (minC ?? '未知') + separator + (maxC ?? '未知') + '℃';
}
