import { daysBetween } from "./dates.ts";

export type BagState = "sealed" | "frozen" | "open" | "empty";

const ON_HAND_BAG_STATE_FLAGS: Record<Exclude<BagState, "empty">, true> = {
  sealed: true,
  open: true,
  frozen: true,
};

export const ON_HAND_BAG_STATES = Object.keys(ON_HAND_BAG_STATE_FLAGS) as readonly Exclude<BagState, "empty">[];

export type FreezeMode = "bag" | "doses";

export function dosesSince(bag: { freezes?: readonly FreezePeriod[] }): string | null {
  return bag.freezes?.find((f) => f.mode === "doses" && f.ended_on === null)?.started_on ?? null;
}

export function hasFrozenDoses(bag: { freezes?: readonly FreezePeriod[] }): boolean {
  return dosesSince(bag) !== null;
}

export interface FreezePeriod {
  mode?: FreezeMode;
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

/** Days frozen that fall inside [from, to). A freeze still running counts up to today. */
export function daysFrozenBetween(freezes: readonly FreezePeriod[], from: string, to: string, today: string): number {
  return freezes.reduce((total, freeze) => {
    const start = freeze.started_on > from ? freeze.started_on : from;
    const freezeEnd = freeze.ended_on ?? today;
    const end = freezeEnd < to ? freezeEnd : to;
    return end > start ? total + daysBetween(start, end) : total;
  }, 0);
}

export interface UseInput {
  roast_date: string | null;
  opened_on: string | null;
  emptied_on: string | null;
  freezes: readonly FreezePeriod[];
}

/** Days rested on the day the bag was opened: days from roast to opening, minus days frozen in between. */
export function restAtOpen(bag: UseInput, today: string): number | null {
  if (!bag.roast_date || !bag.opened_on) return null;
  return (
    daysBetween(bag.roast_date, bag.opened_on) - daysFrozenBetween(bag.freezes, bag.roast_date, bag.opened_on, today)
  );
}

/** Days rested on the day the bag was emptied: days from roast to emptying, minus days frozen in between. */
export function restAtEmpty(bag: UseInput, today: string): number | null {
  if (!bag.roast_date || !bag.emptied_on) return null;
  return (
    daysBetween(bag.roast_date, bag.emptied_on) - daysFrozenBetween(bag.freezes, bag.roast_date, bag.emptied_on, today)
  );
}

/** Days the bag has been (or was) in use: opened to emptied, or to today, minus whole-bag freezes. */
export function daysOpen(bag: UseInput, today: string): number | null {
  if (!bag.opened_on) return null;
  const end = bag.emptied_on ?? today;
  const stored = bag.freezes.filter((f) => f.mode !== "doses");
  return daysBetween(bag.opened_on, end) - daysFrozenBetween(stored, bag.opened_on, end, today);
}
