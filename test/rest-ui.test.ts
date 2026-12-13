import { describe, expect, it } from "vitest";
import { rulerView, type RulerBag } from "../src/lib/rest-ui";
import { restStatus } from "../src/shared/rest-window";

const TODAY = "2026-12-12";

function bag(fields: Partial<RulerBag> & { days_rested: number }, rest: { roaster_rest_days?: number } = {}): RulerBag {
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
      agtron: null,
      caffeine: base.caffeine as "regular" | "decaf",
      rest_days: null,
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

  it("says when a resting bag is ready", () => {
    expect(rulerView(bag({ days_rested: 22 }), TODAY)?.line).toBe("Resting · ready Dec 20");
  });

  it("asks to freeze a bag at peak, by the last peak day", () => {
    const view = rulerView(bag({ days_rested: 58 }, { roaster_rest_days: 30 }), TODAY)!;
    expect(view.line).toBe("At peak · freeze by Dec 29");
    expect(view.urgent).toBe(true);
    expect(view.source).toBe("From Shoebox's 30-day rest");
  });

  it("says when decaf shortens a roaster's rest", () => {
    const view = rulerView(bag({ days_rested: 10, caffeine: "decaf" }, { roaster_rest_days: 40 }), TODAY)!;
    expect(view.status.window.ready).toBe(30);
    expect(view.source).toBe("From Shoebox's 40-day rest, shortened for decaf");
  });

  it("pauses frozen bags and drops dates", () => {
    const view = rulerView(bag({ days_rested: 58, state: "frozen" }), TODAY)!;
    expect(view.line).toBe("Peak · paused in freezer");
    expect(view.urgent).toBe(false);
    expect(view.dateFor(75)).toBeNull();
  });

  it("warns when a bag goes stale and pins today to the end", () => {
    const view = rulerView(bag({ days_rested: 200, state: "open" }), TODAY)!;
    expect(view.line).toBe("Going stale");
    expect(view.pct(200)).toBe(100);
  });
});
