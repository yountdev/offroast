import { describe, expect, it } from "vitest";
import {
  DEFAULT_REST_CONFIG,
  ROAST_LEVELS,
  parseRestConfig,
  restAlert,
  restStage,
  restStatus,
  restWindow,
  type WindowInput,
} from "../src/shared/rest-window";

const input = (fields: Partial<WindowInput> = {}): WindowInput => ({
  roast_level: "ultralight",
  agtron: null,
  caffeine: "regular",
  rest_days: null,
  roaster_rest_days: null,
  ...fields,
});

describe("restWindow", () => {
  it("shows nothing without a roast level", () => {
    expect(restWindow(input({ roast_level: null }))).toBeNull();
  });

  it("uses the level's row by default", () => {
    for (const level of ROAST_LEVELS) {
      const { source, ...w } = restWindow(input({ roast_level: level }))!;
      expect(source).toBe("level");
      expect(w).toEqual(DEFAULT_REST_CONFIG.windows[level]);
    }
  });

  it("nudges toward the lighter level for a high Agtron and the darker one for a low Agtron, never past halfway", () => {
    const light = DEFAULT_REST_CONFIG.windows.light;
    const extralight = DEFAULT_REST_CONFIG.windows.extralight;
    const medLight = DEFAULT_REST_CONFIG.windows.medium_light;
    const top = restWindow(input({ roast_level: "light", agtron: 150 }))!;
    expect(top.ready).toBe(Math.round((light.ready + extralight.ready) / 2));
    const bottom = restWindow(input({ roast_level: "light", agtron: 10 }))!;
    expect(bottom.ready).toBe(Math.round((light.ready + medLight.ready) / 2));
    const middle = restWindow(input({ roast_level: "light", agtron: 101 }))!;
    expect(middle.ready).toBe(light.ready);
  });

  it("keeps the ultralight row when a high Agtron has no lighter neighbor", () => {
    const w = restWindow(input({ agtron: 135 }))!;
    expect(w.ready).toBe(DEFAULT_REST_CONFIG.windows.ultralight.ready);
  });

  it("starts at the roaster's minimum and stretches the rest of the window with it", () => {
    const w = restWindow(input({ roast_level: "extralight", roaster_rest_days: 60 }))!;
    expect(w).toEqual({ ready: 60, peak_start: 84, peak_end: 150, source: "roaster" });
  });

  it("lets the bag's own rest days win over the roaster's", () => {
    const w = restWindow(input({ rest_days: 50, roaster_rest_days: 40 }))!;
    expect(w.ready).toBe(50);
    expect(w.source).toBe("bag");
  });

  it("brings decaf forward", () => {
    const w = restWindow(input({ roast_level: "light", caffeine: "decaf" }))!;
    expect(w).toEqual({ ready: 16, peak_start: 26, peak_end: 42, source: "level" });
  });

  it("keeps a decaf bag's own rest days intact", () => {
    const w = restWindow(input({ roast_level: "light", caffeine: "decaf", rest_days: 21 }))!;
    expect(w).toEqual({ ready: 21, peak_start: 35, peak_end: 56, source: "bag" });
  });

  it("keeps the intervals after ready when a bag overrides a roaster with zero days", () => {
    const w = restWindow(input({ roast_level: "medium", rest_days: 0, roaster_rest_days: 30 }));
    expect(w).toEqual({ ready: 0, peak_start: 7, peak_end: 21, source: "bag" });
  });

  it("honors a roaster's zero-day minimum", () => {
    const w = restWindow(input({ roast_level: "dark", roaster_rest_days: 0 }));
    expect(w).toEqual({ ready: 0, peak_start: 2, peak_end: 12, source: "roaster" });
  });

  it("moves a zero-ready level forward for bag and roaster minimums", () => {
    const config = structuredClone(DEFAULT_REST_CONFIG);
    config.windows.medium.ready = 0;
    const expected = { ready: 10, peak_start: 24, peak_end: 38 };
    expect(restWindow(input({ roast_level: "medium", rest_days: 10 }), config)).toEqual({ ...expected, source: "bag" });
    expect(restWindow(input({ roast_level: "medium", roaster_rest_days: 10 }), config)).toEqual({
      ...expected,
      source: "roaster",
    });
  });
});

describe("restStage", () => {
  const w = { ready: 30, peak_start: 42, peak_end: 75 };
  it.each([
    [0, "resting", 30],
    [29, "resting", 1],
    [30, "ready", 12],
    [42, "peak", 34],
    [75, "peak", 1],
    [76, "fading", null],
    [150, "fading", null],
  ] as const)("day %i is %s", (day, stage, next) => {
    expect(restStage(w, day)).toEqual({ stage, days_to_next: next });
  });
});

describe("restAlert", () => {
  it("asks to freeze sealed bags at peak, not open or frozen ones", () => {
    expect(restAlert("sealed", "peak")).toBe("freeze");
    expect(restAlert("open", "peak")).toBeNull();
    expect(restAlert("frozen", "peak")).toBeNull();
  });
  it("warns about fading bags that are on the shelf", () => {
    expect(restAlert("open", "fading")).toBe("fading");
    expect(restAlert("sealed", "fading")).toBe("fading");
    expect(restAlert("frozen", "fading")).toBeNull();
    expect(restAlert("empty", "fading")).toBeNull();
  });
});

describe("restStatus", () => {
  it("needs days rested", () => {
    expect(restStatus({ ...input(), state: "sealed", days_rested: null })).toBeNull();
  });
  it("combines window, stage and alert", () => {
    const s = restStatus(
      { ...input({ roast_level: "extralight", roaster_rest_days: 30 }), state: "sealed", days_rested: 58 },
      { ...DEFAULT_REST_CONFIG, enabled: true },
    )!;
    expect(s.stage).toBe("peak");
    expect(s.alert).toBe("freeze");
    expect(s.days_to_next).toBe(18);
  });
});

describe("parseRestConfig", () => {
  it("falls back to the defaults", () => {
    expect(parseRestConfig(null, "not json")).toEqual(DEFAULT_REST_CONFIG);
  });
  it("takes valid saved rows (ignoring legacy stale keys) and skips broken ones", () => {
    const config = parseRestConfig(
      JSON.stringify({
        light: { ready: 25, peak_start: 40, peak_end: 60, stale: 130 },
        dark: { ready: 9, peak_start: 1, peak_end: 2 },
      }),
      JSON.stringify({ start: 10, stale: 500 }),
    );
    expect(config.windows.light).toEqual({ ready: 25, peak_start: 40, peak_end: 60 });
    expect(config.windows.dark).toEqual(DEFAULT_REST_CONFIG.windows.dark);
    expect(config.decaf).toEqual({ start: 10 });
  });
});
