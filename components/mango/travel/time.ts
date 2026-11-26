import type { TripItem } from "./types";

/** The three parts of a day an arrangement without a clock time falls into (TripItem.period). */
export const PERIODS = ["上午", "下午", "傍晚"];

/** Minutes since midnight as 09:30; a time past midnight wraps into the next day. */
/** Route times come back from AMap in fractions of a minute, so the minute is rounded first. */
export const clock = (value: number) => { const minute = Math.round(value); return `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`; };

/** When an arrangement happens: its clock time when it has one, else the part of the day. */
export function itemTime(item: TripItem) {
  const start = (item.timing as { startMinute?: number | null } | undefined)?.startMinute;
  return typeof start === "number" ? clock(start) : PERIODS[item.period];
}
