import type { Bag } from "./db/bags";

export type OpeningBag = Pick<Bag, "id" | "opened_on" | "emptied_on" | "rest_at_open" | "days_open">;

export interface DaySpread {
  count: number;
  average: number;
  median: number;
}

export interface OpeningSummary<T extends OpeningBag = Bag> {
  rest: DaySpread | null;
  finish: DaySpread | null;
  fastest: T | null;
}

export const MIN_OPENING_BAGS = 2;

export function daySpread(values: readonly number[], min = MIN_OPENING_BAGS): DaySpread | null {
  if (values.length < min) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const average = sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
  return { count: sorted.length, average: Math.round(average), median: Math.round(median) };
}

export function isFinished(bag: Pick<Bag, "opened_on" | "emptied_on" | "days_open">): boolean {
  return bag.opened_on !== null && bag.emptied_on !== null && bag.days_open !== null && bag.days_open > 0;
}

export function summarizeOpening<T extends OpeningBag>(bags: readonly T[], min = MIN_OPENING_BAGS): OpeningSummary<T> {
  const finished = bags.filter(isFinished);
  const fastest =
    [...finished].sort((a, b) => (a.days_open ?? 0) - (b.days_open ?? 0) || a.id - b.id)[0] ?? null;
  return {
    rest: daySpread(
      bags.filter((b) => b.rest_at_open !== null && b.rest_at_open >= 0).map((b) => b.rest_at_open as number),
      min,
    ),
    finish: daySpread(
      finished.map((b) => b.days_open as number),
      min,
    ),
    fastest: finished.length >= min ? fastest : null,
  };
}
