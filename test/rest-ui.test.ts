import { describe, expect, it } from "vitest";
import {
  actionRank,
  approxMark,
  approxRange,
  compareQueue,
  compareSealedByReadiness,
  nextMostRested,
  nextToOpen,
  restDaysTitle,
  rulerView,
  upNextReason,
  type RulerBag,
} from "../src/lib/rest-ui";
import { formatRunway } from "../src/lib/ui";
import { DEFAULT_REST_CONFIG, restStatus } from "../src/shared/rest-window";

const ENABLED = { ...DEFAULT_REST_CONFIG, enabled: true };

function bag(fields: Partial<RulerBag> & { days_rested: number }, rest: { roaster_rest_days?: number; agtron?: number; rest_days?: number } = {}): RulerBag {
  const base = {
    state: "sealed" as const,
    roast_level: "extralight" as const,
    roaster: { name: "Shoebox" },
    roaster_rest_days: rest.roaster_rest_days ?? null,
    caffeine: "regular",
    ...fields,
  };
  return {
    ...base,
    rest: restStatus({
      roast_level: base.roast_level,
      agtron: rest.agtron ?? null,
      caffeine: base.caffeine as "regular" | "decaf",
      rest_days: rest.rest_days ?? null,
      roaster_rest_days: rest.roaster_rest_days ?? null,
      state: base.state,
      days_rested: base.days_rested,
    }, ENABLED),
  };
}

describe("approxMark & approxRange", () => {
  it("formats milestones in approximate weeks and falls back to days below a week", () => {
    expect(approxMark(0)).toBe("Day 0");
    expect(approxMark(4)).toBe("~4 d");
    expect(approxMark(7)).toBe("~1 wk");
    expect(approxMark(42)).toBe("~6 wk");
    expect(approxRange(56, 98)).toBe("~8–14 wk");
    expect(approxRange(4, 14)).toBe("~4 d–2 wk");
    expect(approxRange(2, 5)).toBe("~2–5 d");
    expect(approxRange(21, 22)).toBe("~3 wk");
  });
});

describe("rulerView", () => {
  it("hides without a window or for empty bags", () => {
    expect(rulerView(bag({ days_rested: 10, roast_level: null }))).toBeNull();
    expect(rulerView(bag({ days_rested: 10, state: "empty" }))).toBeNull();
  });

  it("names the level window only while roast level is shown", () => {
    expect(rulerView(bag({ days_rested: 12 }))?.source).toMatch(/^From the .+ window$/);
    expect(rulerView(bag({ days_rested: 12 }), false)?.source).toBe("From your rest window settings");
  });

  it("gives state-aware waiting cues for resting bags", () => {
    expect(rulerView(bag({ days_rested: 12 }))?.line).toBe("Ready in ~3 wk");
    expect(rulerView(bag({ days_rested: 25 }))?.line).toBe("Ready this week");
    expect(rulerView(bag({ days_rested: 12, state: "open" }))?.line).toBe("Ready in ~3 wk");
    expect(rulerView(bag({ days_rested: 25, state: "open" }))?.line).toBe("Ready this week");
  });

  it("gives actionable peak cues and formats possessives cleanly", () => {
    const sealed = rulerView(bag({ days_rested: 58 }, { roaster_rest_days: 30 }))!;
    expect(sealed.line).toBe("In peak window");
    expect(sealed.urgent).toBe(false);
    expect(sealed.source).toBe("From Shoebox’s 30-day rest");
    expect(rulerView(bag({ days_rested: 58, state: "open" }))).toMatchObject({ line: "In peak window", urgent: false });
    expect(rulerView(bag({ days_rested: 58, roaster: { name: "Bean’s Beans" } }, { roaster_rest_days: 60 }))?.source).toBe(
      "From Bean’s Beans’ 60-day rest",
    );
    expect(rulerView(bag({ days_rested: 58, roaster: { name: "H&S" } }, { roaster_rest_days: 40 }))?.source).toBe(
      "From H&S’ 40-day rest",
    );
  });

  it("flags sealed and open bags in the last week of peak", () => {
    expect(rulerView(bag({ days_rested: 68 }))).toMatchObject({ line: "In peak window", urgent: false });
    expect(rulerView(bag({ days_rested: 69 }))).toMatchObject({ line: "Late in peak", urgent: true, urgency: "peak" });
    expect(rulerView(bag({ days_rested: 75 }))).toMatchObject({ line: "Late in peak", urgent: true, urgency: "peak" });
    expect(rulerView(bag({ days_rested: 70, state: "open" }))).toMatchObject({ line: "Late in peak", urgent: true, urgency: "peak" });
  });

  it("names only adjustments that change the window", () => {
    const fields = { days_rested: 10, roast_level: "light" as const };
    expect(rulerView(bag(fields, { agtron: 107 }))?.source).toContain("adjusted for Agtron 107");
    expect(rulerView(bag(fields, { agtron: 101 }))?.source).not.toContain("Agtron");
    expect(rulerView(bag({ ...fields, caffeine: "decaf" }, { rest_days: 21 }))?.source).toBe("From this bag’s 21-day rest");
  });

  it("says when decaf shortens a roaster's rest", () => {
    const view = rulerView(bag({ days_rested: 10, caffeine: "decaf" }, { roaster_rest_days: 40 }))!;
    expect(view.status.window.ready).toBe(30);
    expect(view.source).toBe("From Shoebox’s 40-day rest, shortened for decaf");
  });

  it("states where frozen bags were paused without middots", () => {
    expect(rulerView(bag({ days_rested: 10, state: "frozen" }))?.line).toBe("Frozen, resting");
    expect(rulerView(bag({ days_rested: 35, state: "frozen" }))?.line).toBe("Frozen, ready");
    const peak = rulerView(bag({ days_rested: 58, state: "frozen" }))!;
    expect(peak.line).toBe("Frozen, in peak");
    expect(peak.paused).toBe(true);
    expect(peak.urgent).toBe(false);
    expect(peak.label).toMatch(/^In peak window\. Ready ~\d+ wk, peak .*\. Paused at 58 days in freezer\.$/);
    expect(rulerView(bag({ days_rested: 90, state: "frozen" }))?.line).toBe("Frozen, past peak");
  });

  it("names frozen doses on an open bag so the caption doesn't read as a frozen bag", () => {
    const view = rulerView(bag({ days_rested: 58, state: "open", freezes: [{ mode: "doses", started_on: "2026-11-16", ended_on: null }] }))!;
    expect(view.line).toBe("Doses frozen");
    expect(view.paused).toBe(true);
  });

  it("shows a full day for an inclusive single-day peak", () => {
    const b = bag({ days_rested: 5 });
    b.rest!.window = { ready: 2, peak_start: 5, peak_end: 5, source: "level" };
    const view = rulerView(b)!;
    expect(view.peakStyle).toContain("width:max(2px,");
    expect(view.label).toContain("peak ~5 d.");
  });

  it("gives actionable fading cues without a stale countdown", () => {
    const openFading = rulerView(bag({ days_rested: 90, state: "open" }))!;
    expect(openFading).toMatchObject({ line: "Past peak", urgent: true, urgency: "fading", fading: true });

    const sealedFading = rulerView(bag({ days_rested: 90, state: "sealed" }))!;
    expect(sealedFading).toMatchObject({ line: "Past peak", urgent: true, urgency: "fading", fading: true });
  });

  it("formats ready horizons cleanly", () => {
    expect(rulerView(bag({ days_rested: 33 }))?.line).toBe("Peak in ~1 wk");
    expect(rulerView(bag({ days_rested: 36 }))?.line).toBe("Peak this week");
    expect(rulerView(bag({ days_rested: 33, state: "open" }))?.line).toBe("Peak in ~1 wk");
  });
});

describe("Queue triage helpers", () => {
  it("pauses urgency for frozen doses until thawed", () => {
    const coffee = bag({ state: "open", days_rested: 130 });
    const doses = { mode: "doses" as const, started_on: "2026-12-01", ended_on: null };
    coffee.freezes = [doses];
    expect(actionRank(coffee)).toBeNull();
    expect(rulerView(coffee)).toMatchObject({ paused: true, urgency: null });
    coffee.freezes = [{ ...doses, ended_on: "2026-12-07" }];
    expect(actionRank(coffee)).toBe(1);
  });

  it("ranks actionable bags by urgency and excludes resting/frozen/mid-peak open bags", () => {
    const openFading = bag({ days_rested: 90, state: "open" });
    const sealedFading = bag({ days_rested: 90, state: "sealed" });
    const sealedFreezeSoon = bag({ days_rested: 72, state: "sealed" });
    const openPeakSoon = bag({ days_rested: 72, state: "open" });
    const sealedPeak = bag({ days_rested: 55, state: "sealed" });
    const openPeak = bag({ days_rested: 55, state: "open" });
    const sealedResting = bag({ days_rested: 10, state: "sealed" });
    const frozenPeak = bag({ days_rested: 55, state: "frozen" });

    expect(actionRank(openFading)).toBe(1);
    expect(actionRank(sealedFading)).toBe(2);
    expect(actionRank(sealedFreezeSoon)).toBe(3);
    expect(actionRank(openPeakSoon)).toBe(4);
    expect(actionRank(sealedPeak)).toBe(5);
    expect(actionRank(openPeak)).toBeNull();
    expect(actionRank(sealedResting)).toBeNull();
    expect(actionRank(frozenPeak)).toBeNull();
  });

  it("sorts sealed bags by readiness across roast levels", () => {
    const ultralightResting = bag({ days_rested: 38, roast_level: "ultralight" }); // 4 days to ready
    const lightPeak = bag({ days_rested: 45, roast_level: "light" }); // at peak
    const lightReady = bag({ days_rested: 25, roast_level: "light" }); // ready
    const lightFading = bag({ days_rested: 60, roast_level: "light" }); // fading
    const extralightRestingFar = bag({ days_rested: 10, roast_level: "extralight" }); // 20 days to ready

    const sorted = [extralightRestingFar, ultralightResting, lightReady, lightPeak, lightFading].sort(compareSealedByReadiness);
    expect(sorted).toEqual([lightFading, lightPeak, lightReady, ultralightResting, extralightRestingFar]);
  });

  it("orders the All view open, then sealed by readiness, then frozen", () => {
    const frozenOld = bag({ days_rested: 90, state: "frozen" });
    const frozenNew = bag({ days_rested: 40, state: "frozen" });
    const openPeak = bag({ days_rested: 55, state: "open" });
    const openFading = bag({ days_rested: 90, state: "open" });
    const sealedResting = bag({ days_rested: 10 });
    const sealedPeak = bag({ days_rested: 55 });
    const noDate = { ...bag({ days_rested: 0 }), days_rested: null, rest: null };

    const sorted = [frozenNew, sealedResting, noDate, frozenOld, openPeak, sealedPeak, openFading].sort(compareQueue);
    expect(sorted).toEqual([openFading, openPeak, sealedPeak, sealedResting, noDate, frozenOld, frozenNew]);
  });
});

describe("formatRunway", () => {
  it("speaks in approximate weeks", () => {
    expect(formatRunway(0)).toBe("0 wk of coffee");
    expect(formatRunway(0.4)).toBe("<1 wk of coffee");
    expect(formatRunway(3.6)).toBe("~4 wk of coffee");
    expect(formatRunway(24.9)).toBe("~25 wk of coffee");
    expect(formatRunway(120)).toBe("~120 wk of coffee");
  });
});

describe("nextToOpen & nextMostRested", () => {
  it("skips open bags and prefers sealed bags past or at peak", () => {
    const open = bag({ days_rested: 90, state: "open" });
    const resting = bag({ days_rested: 10 });
    const peakSoon = bag({ days_rested: 70 });
    const peakLater = bag({ days_rested: 50 });
    const fading = bag({ days_rested: 90 });
    expect(nextToOpen([open, resting, peakLater, peakSoon])).toBe(peakSoon);
    expect(upNextReason(peakSoon)).toEqual({ text: "In peak, 6 days left", urgency: "peak" });
    expect(nextToOpen([open, peakSoon, fading])).toBe(fading);
    expect(upNextReason(fading)).toEqual({ text: "Past peak, drink soon", urgency: "fading" });
    expect(nextToOpen([open])).toBeNull();
  });

  it("puts frozen bags at peak ahead of sealed bags that are only ready", () => {
    const frozenPeak = bag({ days_rested: 50, state: "frozen" });
    const ready = bag({ days_rested: 35 });
    expect(nextToOpen([ready, frozenPeak])).toBe(frozenPeak);
    expect(upNextReason(frozenPeak)).toEqual({ text: "Frozen, in peak", urgency: null });
  });

  it("picks the bag closest to ready when everything is resting", () => {
    const soon = bag({ days_rested: 25 });
    const later = bag({ days_rested: 5 });
    expect(nextToOpen([later, soon])).toBe(soon);
    expect(upNextReason(soon)).toEqual({ text: "Nothing ready yet, ready in 5 days", urgency: null });
  });

  it("falls back to the most rested bag without rest windows", () => {
    const older = bag({ days_rested: 40, roast_level: null });
    const newer = bag({ days_rested: 10, roast_level: null });
    expect(nextToOpen([newer, older])).toBe(older);
    expect(upNextReason(older)).toBeNull();
  });

  it("picks the true most rested unopened bag in nextMostRested", () => {
    const open = bag({ days_rested: 120, state: "open" });
    const peakSealed = bag({ days_rested: 65, state: "sealed" });
    const frozenOlder = bag({ days_rested: 90, state: "frozen" });
    expect(nextToOpen([open, peakSealed, frozenOlder])).toBe(peakSealed);
    expect(nextMostRested([open, peakSealed, frozenOlder])).toBe(frozenOlder);
    expect(nextMostRested([open])).toBeNull();
  });

  it("keeps the 7-day boundary consistent in upNextReason", () => {
    expect(upNextReason(bag({ days_rested: 69 }))).toEqual({ text: "In peak, 7 days left", urgency: "peak" });
    expect(upNextReason(bag({ days_rested: 68 }))).toEqual({ text: "In peak window", urgency: null });
    expect(upNextReason(bag({ days_rested: 30 }))).toEqual({ text: "Ready, peak in about 2 weeks", urgency: null });
    expect(upNextReason(bag({ days_rested: 35 }))).toEqual({ text: "Ready, peak in 7 days", urgency: null });
  });

  it("formats freeze tooltips for frozen and previously-frozen bags", () => {
    expect(restDaysTitle({ state: "sealed", days_frozen: 0 })).toBeUndefined();
    expect(restDaysTitle({ state: "sealed", days_frozen: 12 })).toBe("Days since roast minus 12 days frozen");
    expect(restDaysTitle({ state: "frozen", days_frozen: 0 })).toBe("Days rested, paused while frozen");
    expect(restDaysTitle({ state: "frozen", days_frozen: 5 })).toBe("Days since roast minus 5 days frozen, paused while frozen");
  });
});
