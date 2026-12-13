import { addDays } from "../shared/dates";
import { ROAST_LEVEL_LABEL, STAGE_LABEL, type RestStatus, type RoastLevel } from "../shared/rest-window";
import type { BagState } from "../shared/rest";

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const short = (iso: string) => shortDate.format(new Date(`${iso}T00:00:00Z`));
const inDays = (n: number) => (n === 1 ? "tomorrow" : `in ${n} days`);

export interface RulerBag {
  state: BagState;
  days_rested: number | null;
  rest: RestStatus | null;
  roast_level: RoastLevel | null;
  roaster?: { name: string } | null;
  roaster_rest_days?: number | null;
  caffeine?: string;
}

export interface RulerView {
  status: RestStatus;
  line: string;
  urgent: boolean;
  scale: number;
  pct: (day: number) => number;
  label: string;
  /** Calendar date for a day rested, or null while the clock is paused. */
  dateFor: (day: number) => string | null;
  source: string;
}

export function rulerView(bag: RulerBag, today: string): RulerView | null {
  const status = bag.rest;
  if (!status || bag.days_rested === null || bag.state === "empty") return null;
  const { window: w, stage, days_to_next, alert } = status;
  const now = bag.days_rested;
  const frozen = bag.state === "frozen";
  const dateFor = (day: number) => (frozen ? null : short(addDays(today, day - now)));

  let line: string;
  if (frozen) line = `${STAGE_LABEL[stage]} · paused in freezer`;
  else if (alert === "freeze") line = `At peak · freeze by ${dateFor(w.peak_end)}`;
  else if (alert === "stale") line = "Going stale";
  else if (stage === "resting") line = `Resting · ready ${dateFor(w.ready)}`;
  else if (stage === "ready") line = `Ready · peak ${inDays(days_to_next ?? 0)}`;
  else if (stage === "peak") line = `Peak · ${days_to_next} ${days_to_next === 1 ? "day" : "days"} left`;
  else if (stage === "fading") line = `Fading · stale ${inDays(days_to_next ?? 0)}`;
  else line = STAGE_LABEL[stage];

  const scale = Math.max(w.stale, now, 1);
  const pct = (day: number) => Math.min(100, Math.max(0, (day / scale) * 100));
  const label = `Ready day ${w.ready}, peak days ${w.peak_start} to ${w.peak_end}, stale from day ${w.stale}. Today is day ${now}.`;
  const level = bag.roast_level ? ROAST_LEVEL_LABEL[bag.roast_level].toLowerCase() : "";
  const decaf = bag.caffeine === "decaf";
  const roasterName = bag.roaster?.name ?? "the roaster";
  const source =
    w.source === "bag"
      ? `From this bag's ${w.ready}-day rest`
      : w.source === "roaster"
        ? bag.roaster_rest_days != null
          ? `From ${roasterName}'s ${bag.roaster_rest_days}-day rest${decaf ? ", shortened for decaf" : ""}`
          : `From ${roasterName}'s minimum rest`
        : `From the ${level} window${decaf ? ", shortened for decaf" : ""}`;

  return { status, line, urgent: alert !== null && !frozen, scale, pct, label, dateFor, source };
}
