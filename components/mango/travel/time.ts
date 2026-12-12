import type { Trip, TripItem } from "./types";
import { buildTripTiming, formatMinute, type TripDocument, type Connection, type CanvasTiming } from "./CanvasKit";

/** The three parts of a day an arrangement without a clock time falls into (TripItem.period). */
export const PERIODS = ["上午", "下午", "傍晚"];

export const clock = formatMinute;

export function tripTimes(trip: Trip | null | undefined) {
  return trip ? buildTripTiming({ trip: trip as TripDocument, connections: (trip.extras?.connections || []) as Connection[] }).byId : undefined;
}

export function itemTime(item: TripItem, times: ReadonlyMap<string, CanvasTiming> | undefined) {
  const start = times?.get(item.id)?.startMinute;
  return typeof start === "number" ? clock(start) : PERIODS[item.period];
}
