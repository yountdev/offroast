import { daysBetween } from "./dates.ts";

export type BagState = "sealed" | "frozen" | "open" | "empty";

export interface FreezePeriod {
  started_on: string;
  ended_on: string | null;
}

export interface RestInput {
  state: BagState;
  roast_date: string | null;
  freezes: readonly FreezePeriod[];
}

export function daysFrozen(freezes: readonly FreezePeriod[], today: string): number {
  return freezes.reduce((total, freeze) => total + daysBetween(freeze.started_on, freeze.ended_on ?? today), 0);
}

export function daysRested(bag: RestInput, today: string): number | null {
  if (bag.state === "empty" || !bag.roast_date) return null;
  return daysBetween(bag.roast_date, today) - daysFrozen(bag.freezes, today);
}

export function restDays(bag: RestInput, today: string) {
  return { days_frozen: daysFrozen(bag.freezes, today), days_rested: daysRested(bag, today) };
}
