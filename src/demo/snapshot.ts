import { addDays } from "../shared/dates";
import type { Settings } from "../lib/db/stats";
import type { loadQueue } from "../views/Queue";

/** The Queue as a first visit sees it, rendered while SQLite loads. */
export interface QueueSnapshot {
  today: string;
  settings: Settings;
  data: Awaited<ReturnType<typeof loadQueue>>;
}

/** The demo's sample dates are written for this day and shifted so ages and rest windows look the same on any day. */
export const SEED_DAY = "2026-12-13";

const LEADING_DATE = /^(\d{4}-\d{2}-\d{2})/;

/** Moves every date (and date-time) string in a value by `days`, the way `populate` shifts the seed. */
export function shiftDates<T>(value: T, days: number): T {
  if (!days) return value;
  if (typeof value === "string") return value.replace(LEADING_DATE, (date) => addDays(date, days)) as T;
  if (Array.isArray(value)) return value.map((v) => shiftDates(v, days)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shiftDates(v, days)])) as T;
  }
  return value;
}
