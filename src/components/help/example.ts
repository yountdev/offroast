import type { Bag } from "../../lib/db/bags";
import { dosesSince } from "../../shared/rest";
import { restStatus, type RestConfig } from "../../shared/rest-window";

export interface HelpSample {
  /** One of your bags with a rest window, even when rest windows are off. */
  timeline: Bag | null;
  coffeeName?: boolean;
}

export const NO_SAMPLE: HelpSample = { timeline: null, coffeeName: true };

/** A real bag from the reader's queue to show beside the rest bar explanation. */
export function helpSample(bags: Bag[], config: RestConfig, coffeeName = true): HelpSample {
  const withWindow = (b: Bag): Bag | null => {
    const rest = b.rest ?? restStatus({ ...b, agtron: null }, { ...config, enabled: true });
    return rest && b.days_rested !== null ? { ...b, rest } : null;
  };
  // An unfrozen bag already inside its window shows Ready, Peak and today all at once.
  const candidates = bags
    .filter((b) => b.state !== "empty" && b.state !== "frozen" && !dosesSince(b))
    .map(withWindow)
    .filter((b): b is Bag => b !== null);
  const timeline =
    candidates.find((b) => b.rest?.stage === "peak") ??
    candidates.find((b) => b.rest?.stage === "ready") ??
    candidates[0] ??
    null;
  return { timeline, coffeeName };
}
