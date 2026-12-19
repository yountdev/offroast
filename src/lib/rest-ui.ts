import { ROAST_LEVEL_LABEL, type RestStage, type RestStatus, type RoastLevel } from "../shared/rest-window";
import { hasFrozenDoses, type FreezePeriod, type BagState } from "../shared/rest";
import { plural, possessive } from "./ui";

export function approxMark(days: number): string {
  if (days <= 0) return "Day 0";
  if (days < 7) return `~${days} d`;
  return `~${Math.round(days / 7)} wk`;
}

export function approxRange(start: number, end: number): string {
  if (start < 7 && end < 7) {
    if (start === end) return approxMark(start);
    return `~${start}–${end} d`;
  }
  if (start < 7) return `~${start} d–${Math.round(end / 7)} wk`;
  const a = Math.round(start / 7);
  const b = Math.round(end / 7);
  return a === b ? `~${a} wk` : `~${a}–${b} wk`;
}

const approxWeeks = (days: number) => Math.max(1, Math.round(days / 7));

const STAGE_TEXT: Record<RestStage, string> = {
  resting: "Resting",
  ready: "Ready",
  peak: "In peak window",
  fading: "Past peak window",
};

const FROZEN_LABEL: Record<RestStage, string> = {
  resting: "Frozen, resting",
  ready: "Frozen, ready",
  peak: "Frozen, in peak",
  fading: "Frozen, past peak",
};

export interface RulerBag {
  state: BagState;
  freezes?: readonly FreezePeriod[];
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
  urgency: "peak" | "fading" | null;
  paused: boolean;
  fading: boolean;
  scale: number;
  readyStyle: string;
  peakStyle: string;
  peakEndLeft: number;
  pct: (day: number) => number;
  label: string;
  source: string;
}

export function rulerView(bag: RulerBag, showLevel = true): RulerView | null {
  const status = bag.rest;
  if (!status || bag.days_rested === null || bag.state === "empty") return null;
  const { window: w, stage, days_to_next } = status;
  const now = bag.days_rested;
  const frozen = bag.state === "frozen" || hasFrozenDoses(bag);
  const open = bag.state === "open";
  const sealed = bag.state === "sealed";
  const fading = stage === "fading";

  const peakDaysLeft = w.peak_end + 1 - now;
  const peakEndingSoon = stage === "peak" && !frozen && peakDaysLeft <= 7;
  let line: string;
  if (frozen) {
    line = bag.state === "frozen" ? FROZEN_LABEL[stage] : "Doses frozen";
  } else if (sealed) {
    if (stage === "resting") {
      line = (days_to_next ?? 0) <= 7 ? "Ready this week" : `Ready in ~${approxWeeks(days_to_next ?? 0)} wk`;
    } else if (stage === "ready") {
      line = (days_to_next ?? 0) <= 7 ? "Peak this week" : `Peak in ~${approxWeeks(days_to_next ?? 0)} wk`;
    } else if (stage === "peak") {
      line = peakEndingSoon ? "Late in peak" : "In peak window";
    } else {
      line = "Past peak";
    }
  } else if (open) {
    if (stage === "resting") {
      line = (days_to_next ?? 0) <= 7 ? "Ready this week" : `Ready in ~${approxWeeks(days_to_next ?? 0)} wk`;
    } else if (stage === "ready") {
      line = (days_to_next ?? 0) <= 7 ? "Peak this week" : `Peak in ~${approxWeeks(days_to_next ?? 0)} wk`;
    } else if (stage === "peak") {
      line = peakEndingSoon ? "Late in peak" : "In peak window";
    } else {
      line = "Past peak";
    }
  } else {
    line = "";
  }

  const urgency: RulerView["urgency"] = frozen ? null : fading ? "fading" : peakEndingSoon ? "peak" : null;
  const fadingTail = Math.max(14, Math.round(w.peak_end * 0.35));
  const scale = Math.max(w.peak_end + fadingTail, now, 1);
  const pct = (day: number) => Math.min(100, Math.max(0, (day / scale) * 100));
  const readyLeft = pct(w.ready);
  const peakEndLeft = pct(w.peak_end + 1);
  const readyStyle = `left:${readyLeft}%;width:${Math.max(0, peakEndLeft - readyLeft)}%`;
  const peakLeft = pct(w.peak_start);
  const peakWidth = peakEndLeft - peakLeft;
  const peakStyle = `left:${peakLeft}%;width:max(2px, ${peakWidth}%)`;
  const nowDesc = frozen ? `Paused at ${now} days in freezer.` : `Rested ${now} days.`;
  const label = `${STAGE_TEXT[stage]}. Ready ${approxMark(w.ready)}, peak ${approxRange(w.peak_start, w.peak_end)}. ${nowDesc}`;
  const level = bag.roast_level ? ROAST_LEVEL_LABEL[bag.roast_level].toLowerCase() : "";

  const roasterName = bag.roaster?.name ?? "the roaster";
  let source =
    w.source === "bag"
      ? `From this bag’s ${w.ready}-day rest`
      : w.source === "roaster"
        ? bag.roaster_rest_days != null
          ? `From ${possessive(roasterName)} ${bag.roaster_rest_days}-day rest`
          : `From ${possessive(roasterName)} minimum rest`
        : showLevel
          ? `From the ${level} window`
          : "From your rest window settings";

  if (status.agtronAdjustment !== null) source += `, adjusted for Agtron ${status.agtronAdjustment}`;
  if (status.decafAdjustment) source += ", shortened for decaf";

  return {
    status,
    line,
    urgent: urgency !== null,
    urgency,
    paused: frozen,
    fading,
    scale,
    readyStyle,
    peakStyle,
    peakEndLeft,
    pct,
    label,
    source,
  };
}

/** Lower number = higher morning triage priority. Null means the bag is not in the Action list. */
export function actionRank(bag: RulerBag): number | null {
  const status = bag.rest;
  if (!status || bag.days_rested === null || hasFrozenDoses(bag)) return null;
  if (bag.state !== "open" && bag.state !== "sealed") return null;
  const { stage, window: w } = status;
  const peakEndingSoon = stage === "peak" && w.peak_end + 1 - bag.days_rested <= 7;
  if (bag.state === "open" && stage === "fading") return 1;
  if (bag.state === "sealed" && stage === "fading") return 2;
  if (bag.state === "sealed" && peakEndingSoon) return 3;
  if (bag.state === "open" && peakEndingSoon) return 4;
  if (bag.state === "sealed" && stage === "peak") return 5;
  return null;
}

/** Readiness sort rank for the Sealed view: fading -> freeze soon -> peak -> ready -> resting -> unknown. */
export function sealedReadinessRank(bag: RulerBag): number {
  const status = bag.rest;
  if (!status || bag.days_rested === null) return 6;
  const { stage, window: w } = status;
  if (stage === "fading") return 1;
  if (stage === "peak" && w.peak_end + 1 - bag.days_rested <= 7) return 2;
  if (stage === "peak") return 3;
  if (stage === "ready") return 4;
  return 5;
}

export function compareSealedByReadiness(a: RulerBag, b: RulerBag): number {
  const rankDiff = sealedReadinessRank(a) - sealedReadinessRank(b);
  if (rankDiff !== 0) return rankDiff;
  // For resting bags, closest to ready first; otherwise most rested first.
  if (a.rest?.stage === "resting" && b.rest?.stage === "resting") {
    return (a.rest.days_to_next ?? Infinity) - (b.rest.days_to_next ?? Infinity);
  }
  return (b.days_rested ?? -1) - (a.days_rested ?? -1);
}

const QUEUE_STATE_ORDER: Partial<Record<BagState, number>> = { open: 0, sealed: 1, frozen: 2 };

/** Queue "All" order: open bags by urgency, then sealed by readiness, then frozen, most rested first. */
export function compareQueue(a: RulerBag, b: RulerBag): number {
  const stateDiff = (QUEUE_STATE_ORDER[a.state] ?? 3) - (QUEUE_STATE_ORDER[b.state] ?? 3);
  if (stateDiff !== 0) return stateDiff;
  if (a.state === "sealed") return compareSealedByReadiness(a, b);
  if (a.state === "open") {
    const rankDiff = (actionRank(a) ?? 9) - (actionRank(b) ?? 9);
    if (rankDiff !== 0) return rankDiff;
  }
  return (b.days_rested ?? -1) - (a.days_rested ?? -1);
}

export interface UpNextReason {
  text: string;
  urgency: "peak" | "fading" | null;
}

const inDays = (n: number) =>
  n <= 7
    ? `${n} ${n === 1 ? "day" : "days"}`
    : `about ${Math.round(n / 7)} ${Math.round(n / 7) === 1 ? "week" : "weeks"}`;

export function upNextReason(bag: Pick<RulerBag, "state" | "rest">): UpNextReason | null {
  const status = bag.rest;
  if (!status) return null;
  const { stage, days_to_next: left } = status;
  if (bag.state === "frozen") {
    return { text: FROZEN_LABEL[stage], urgency: null };
  }
  if (stage === "fading") {
    return { text: "Past peak, drink soon", urgency: "fading" };
  }
  if (stage === "peak") {
    if (left !== null && left <= 7) {
      return { text: `In peak, ${inDays(left)} left`, urgency: "peak" };
    }
    return { text: "In peak window", urgency: null };
  }
  if (stage === "ready") {
    return { text: left !== null ? `Ready, peak in ${inDays(left)}` : "Ready", urgency: null };
  }
  return { text: left !== null ? `Nothing ready yet, ready in ${inDays(left)}` : "Nothing ready yet", urgency: null };
}

export function restDaysTitle(bag: { state: BagState; days_frozen: number }): string | undefined {
  if (bag.state === "frozen") {
    return bag.days_frozen > 0
      ? `Days since roast minus ${plural(bag.days_frozen, "day")} frozen, paused while frozen`
      : "Days rested, paused while frozen";
  }
  return bag.days_frozen > 0 ? `Days since roast minus ${plural(bag.days_frozen, "day")} frozen` : undefined;
}

function openRank(bag: RulerBag): number {
  const stage = bag.rest?.stage;
  if (!stage) return 6;
  const sealed = bag.state === "sealed";
  if (stage === "fading") return sealed ? 0 : 2;
  if (stage === "peak") return sealed ? 1 : 2;
  if (stage === "ready") return sealed ? 3 : 4;
  return 5;
}

/** The one sealed or frozen bag to open next: past peak, then at peak, then ready, then closest to ready. */
export function nextToOpen<T extends RulerBag>(bags: readonly T[]): T | null {
  const candidates = bags.filter((b) => b.state === "sealed" || b.state === "frozen");
  if (!candidates.length) return null;
  const [bag] = [...candidates].sort((a, b) => {
    const rankDiff = openRank(a) - openRank(b);
    if (rankDiff !== 0) return rankDiff;
    if (openRank(a) === 1 || openRank(a) === 5) return (a.rest?.days_to_next ?? Infinity) - (b.rest?.days_to_next ?? Infinity);
    return (b.days_rested ?? -1) - (a.days_rested ?? -1);
  });
  return bag;
}

/** The most rested sealed or frozen bag, ignoring rest windows (used when rest windows are hidden). */
export function nextMostRested<T extends RulerBag>(bags: readonly T[]): T | null {
  const candidates = bags.filter((b) => b.state === "sealed" || b.state === "frozen");
  if (!candidates.length) return null;
  const [bag] = [...candidates].sort((a, b) => (b.days_rested ?? -1) - (a.days_rested ?? -1));
  return bag;
}
