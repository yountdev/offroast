import { addDays, daysBetween } from "../shared/dates";
import { ROAST_LEVEL_LABEL, STAGE_LABEL, type RestStatus, type RoastLevel } from "../shared/rest-window";
import type { BagState, FreezePeriod } from "../shared/rest";
import { possessive } from "./ui";

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const short = (iso: string) => shortDate.format(new Date(`${iso}T00:00:00Z`));
const inDays = (n: number) => (n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

export interface RulerBag {
  state: BagState;
  freezes: readonly FreezePeriod[];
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
  urgency: "peak" | "stale" | null;
  paused: boolean;
  scale: number;
  readyStyle: string;
  peakStyle: string;
  staleLeft: number;
  pastStale: boolean;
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
  const dateFor = (day: number) => {
    if (frozen) return null;
    let date = addDays(today, day - now);
    // Walk backward through chronological freezes to find when the day was first reached.
    for (let i = bag.freezes.length - 1; i >= 0; i--) {
      const { started_on, ended_on } = bag.freezes[i];
      if (!ended_on) continue;
      if (date > ended_on) break;
      date = addDays(date, -daysBetween(started_on, ended_on));
    }
    return short(date);
  };

  const horizon = (daysLeft: number, targetDay: number) => (daysLeft <= 7 ? inDays(daysLeft) : (dateFor(targetDay) ?? inDays(daysLeft)));
  const peakEndingSoon = stage === "peak" && !frozen && w.peak_end - now <= 1;
  const freezeSoon = alert === "freeze" && peakEndingSoon;
  let line: string;
  if (frozen) line = `${STAGE_LABEL[stage]} · paused`;
  else if (freezeSoon) line = now === w.peak_end ? "At peak, freeze today" : "At peak, freeze by tomorrow";
  else if (peakEndingSoon) line = now === w.peak_end ? "Peak ends today" : "Peak ends tomorrow";
  else if (stage === "peak") line = `At peak through ${dateFor(w.peak_end)}`;
  else if (alert === "stale") line = "Stale";
  else if (stage === "resting") line = `Resting, ready ${horizon(days_to_next ?? 0, w.ready)}`;
  else if (stage === "ready") line = `Ready, peak ${horizon(days_to_next ?? 0, w.peak_start)}`;
  else if (stage === "fading") line = `Fading, stale ${horizon(days_to_next ?? 0, w.stale)}`;
  else line = STAGE_LABEL[stage];

  const urgency: RulerView["urgency"] = frozen ? null : alert === "stale" ? "stale" : peakEndingSoon ? "peak" : null;
  const scale = Math.max(w.stale, now, 1);
  const pct = (day: number) => Math.min(100, Math.max(0, (day / scale) * 100));
  const readyLeft = pct(w.ready);
  const staleLeft = pct(w.stale);
  const readyStyle = `left:${readyLeft}%;width:${Math.max(0, staleLeft - readyLeft)}%`;
  const peakLeft = pct(w.peak_start);
  const peakWidth = pct(w.peak_end + 1) - peakLeft;
  const peakStyle = `left:${peakLeft}%;width:max(2px, ${peakWidth}%)`;
  const peakDesc = w.peak_start === w.peak_end ? `peak day ${w.peak_start}` : `peak days ${w.peak_start} to ${w.peak_end}`;
  const nowDesc = frozen ? `Paused at day ${now} in freezer.` : `Today is day ${now}.`;
  const label = `Ready day ${w.ready}, ${peakDesc}, stale from day ${w.stale}. ${nowDesc}`;
  const level = bag.roast_level ? ROAST_LEVEL_LABEL[bag.roast_level].toLowerCase() : "";

  const roasterName = bag.roaster?.name ?? "the roaster";
  let source =
    w.source === "bag"
      ? `From this bag’s ${w.ready}-day rest`
      : w.source === "roaster"
        ? bag.roaster_rest_days != null
          ? `From ${possessive(roasterName)} ${bag.roaster_rest_days}-day rest`
          : `From ${possessive(roasterName)} minimum rest`
        : `From the ${level} window`;

  if (status.agtronAdjustment !== null) source += `, adjusted for Agtron ${status.agtronAdjustment}`;
  if (status.decafAdjustment === "stale") source += ", stale sooner for decaf";
  if (status.decafAdjustment === "window") source += ", shortened for decaf";

  return {
    status,
    line,
    urgent: urgency !== null,
    urgency,
    paused: frozen,
    scale,
    readyStyle,
    peakStyle,
    staleLeft,
    pastStale: now > w.stale,
    pct,
    label,
    dateFor,
    source,
  };
}
