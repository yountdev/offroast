import { describe, expect, it } from "vitest";
import { rulerView, type RulerBag } from "../src/lib/rest-ui";
import { restStatus } from "../src/shared/rest-window";

const TODAY = "2026-12-12";

function bag(fields: Partial<RulerBag> & { days_rested: number }, rest: { roaster_rest_days?: number; agtron?: number; rest_days?: number } = {}): RulerBag {
  const base = {
    state: "sealed" as const,
    freezes: [],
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
    }),
  };
}

describe("rulerView", () => {
  it("hides without a window or for empty bags", () => {
    expect(rulerView(bag({ days_rested: 10, roast_level: null }), TODAY)).toBeNull();
    expect(rulerView(bag({ days_rested: 10, state: "empty" }), TODAY)).toBeNull();
  });

  it("says when a resting bag is ready using dates past a week and relative days within a week", () => {
    expect(rulerView(bag({ days_rested: 22 }), TODAY)?.line).toBe("Resting, ready Dec 20");
    expect(rulerView(bag({ days_rested: 25 }), TODAY)?.line).toBe("Resting, ready in 5 days");
    expect(rulerView(bag({ days_rested: 29 }), TODAY)?.line).toBe("Resting, ready tomorrow");
  });

  it("keeps distant peak deadlines quiet and formats possessives cleanly", () => {
    const view = rulerView(bag({ days_rested: 58 }, { roaster_rest_days: 30 }), TODAY)!;
    expect(view.line).toBe("At peak through Dec 29");
    expect(view.urgent).toBe(false);
    expect(view.source).toBe("From Shoebox’s 30-day rest");
    expect(rulerView(bag({ days_rested: 58, roaster: { name: "Bean’s Beans" } }, { roaster_rest_days: 60 }), TODAY)?.source).toBe(
      "From Bean’s Beans’ 60-day rest",
    );
    expect(rulerView(bag({ days_rested: 58, roaster: { name: "H&S" } }, { roaster_rest_days: 40 }), TODAY)?.source).toBe(
      "From H&S’ 40-day rest",
    );
  });

  it("reserves freeze reminders for sealed bags on the last two peak days, and peak-ending reminders for open bags", () => {
    expect(rulerView(bag({ days_rested: 73 }), TODAY)?.urgent).toBe(false);
    expect(rulerView(bag({ days_rested: 74 }), TODAY)).toMatchObject({ line: "At peak, freeze by tomorrow", urgent: true, urgency: "peak" });
    expect(rulerView(bag({ days_rested: 75 }), TODAY)).toMatchObject({ line: "At peak, freeze today", urgent: true, urgency: "peak" });
    expect(rulerView(bag({ days_rested: 74, state: "open" }), TODAY)).toMatchObject({ line: "Peak ends tomorrow", urgent: true, urgency: "peak" });
    expect(rulerView(bag({ days_rested: 75, state: "open" }), TODAY)).toMatchObject({ line: "Peak ends today", urgent: true, urgency: "peak" });
  });

  it("names only adjustments that change dates", () => {
    const fields = { days_rested: 10, roast_level: "light" as const };
    expect(rulerView(bag(fields, { agtron: 107 }), TODAY)?.source).toContain("adjusted for Agtron 107");
    expect(rulerView(bag(fields, { agtron: 101 }), TODAY)?.source).not.toContain("Agtron");
    expect(rulerView(bag({ ...fields, caffeine: "decaf" }, { rest_days: 21 }), TODAY)?.source)
      .toBe("From this bag’s 21-day rest, stale sooner for decaf");
  });

  it("says when decaf shortens a roaster's rest", () => {
    const view = rulerView(bag({ days_rested: 10, caffeine: "decaf" }, { roaster_rest_days: 40 }), TODAY)!;
    expect(view.status.window.ready).toBe(30);
    expect(view.source).toBe("From Shoebox’s 40-day rest, shortened for decaf");
  });

  it("pauses frozen bags, drops dates and notes the pause in its accessible label", () => {
    const view = rulerView(bag({ days_rested: 58, state: "frozen" }), TODAY)!;
    expect(view.line).toBe("Peak · paused");
    expect(view.paused).toBe(true);
    expect(view.urgent).toBe(false);
    expect(view.dateFor(75)).toBeNull();
    expect(view.label).toContain("Paused at day 58 in freezer.");
  });

  it("dates milestones before, during and after multiple pauses", () => {
    const view = rulerView(bag({ days_rested: 32, freezes: [
      { started_on: "2026-11-10", ended_on: "2026-11-15" },
      { started_on: "2026-12-01", ended_on: "2026-12-05" },
    ] }), TODAY)!;
    expect(view.dateFor(0)).toBe("Nov 1");
    expect(view.dateFor(9)).toBe("Nov 10");
    expect(view.dateFor(10)).toBe("Nov 16");
    expect(view.dateFor(25)).toBe("Dec 1");
    expect(view.dateFor(26)).toBe("Dec 6");
    expect(view.dateFor(33)).toBe("Dec 13");
  });

  it("shows a full day for an inclusive single-day peak and collapses its accessible range", () => {
    const b = bag({ days_rested: 5 });
    b.rest!.window = { ready: 2, peak_start: 5, peak_end: 5, stale: 10, source: "level" };
    const view = rulerView(b, TODAY)!;
    expect(view.peakStyle).toBe("left:50%;width:max(2px, 10%)");
    expect(view.label).toContain("peak day 5,");
  });

  it("warns when a bag is stale, caps the ready band at stale and pins today to the end", () => {
    const exact = rulerView(bag({ days_rested: 150, state: "open" }), TODAY)!;
    expect(exact).toMatchObject({ line: "Stale", urgency: "stale", pastStale: false, staleLeft: 100 });

    const view = rulerView(bag({ days_rested: 200, state: "open" }), TODAY)!;
    expect(view.line).toBe("Stale");
    expect(view.urgency).toBe("stale");
    expect(view.pastStale).toBe(true);
    expect(view.staleLeft).toBe(75);
    expect(view.readyStyle).toBe("left:15%;width:60%");
    expect(view.pct(200)).toBe(100);
  });

  it("formats ready and fading horizons consistently around the 7-day boundary", () => {
    expect(rulerView(bag({ days_rested: 33 }), TODAY)?.line).toBe("Ready, peak Dec 21");
    expect(rulerView(bag({ days_rested: 36 }), TODAY)?.line).toBe("Ready, peak in 6 days");
    expect(rulerView(bag({ days_rested: 140 }), TODAY)?.line).toBe("Fading, stale Dec 22");
    expect(rulerView(bag({ days_rested: 145 }), TODAY)?.line).toBe("Fading, stale in 5 days");
  });
});
