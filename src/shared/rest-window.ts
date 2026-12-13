import type { BagState } from "./rest.ts";

export const ROAST_LEVELS = ["ultralight", "extralight", "light", "medium_light", "medium", "medium_dark", "dark"] as const;
export type RoastLevel = (typeof ROAST_LEVELS)[number];

export const ROAST_LEVEL_LABEL: Record<RoastLevel, string> = {
  ultralight: "Ultralight",
  extralight: "Extralight",
  light: "Light",
  medium_light: "Medium-light",
  medium: "Medium",
  medium_dark: "Medium-dark",
  dark: "Dark",
};

/** Day boundaries in days rested: ready from, peak from, peak to (inclusive), stale from. */
export interface LevelWindow {
  ready: number;
  peak_start: number;
  peak_end: number;
  stale: number;
}

export interface DecafShift {
  /** Percent sooner for ready and peak. */
  start: number;
  /** Percent sooner for stale. */
  stale: number;
}

export interface RestConfig {
  enabled: boolean;
  windows: Record<RoastLevel, LevelWindow>;
  decaf: DecafShift;
}

export const DEFAULT_REST_CONFIG: RestConfig = {
  enabled: true,
  windows: {
    ultralight: { ready: 42, peak_start: 56, peak_end: 98, stale: 180 },
    extralight: { ready: 30, peak_start: 42, peak_end: 75, stale: 150 },
    light: { ready: 21, peak_start: 35, peak_end: 56, stale: 120 },
    medium_light: { ready: 14, peak_start: 21, peak_end: 42, stale: 90 },
    medium: { ready: 7, peak_start: 14, peak_end: 28, stale: 60 },
    medium_dark: { ready: 4, peak_start: 7, peak_end: 21, stale: 45 },
    dark: { ready: 2, peak_start: 4, peak_end: 14, stale: 30 },
  },
  decaf: { start: 25, stale: 45 },
};

/** Approximate ground Agtron range per level, on the extended scale home meters report. */
export const AGTRON_RANGE: Record<RoastLevel, [number, number]> = {
  ultralight: [120, 135],
  extralight: [108, 119],
  light: [95, 107],
  medium_light: [80, 94],
  medium: [65, 79],
  medium_dark: [50, 64],
  dark: [25, 49],
};

export type RestSource = "bag" | "roaster" | "level";
export type RestStage = "resting" | "ready" | "peak" | "fading" | "stale";
export type RestAlert = "freeze" | "stale" | null;

export interface WindowInput {
  roast_level: RoastLevel | null;
  agtron: number | null;
  caffeine: string;
  rest_days: number | null;
  roaster_rest_days: number | null;
}

export interface RestWindow extends LevelWindow {
  source: RestSource;
}

const KEYS = ["ready", "peak_start", "peak_end", "stale"] as const;
const mapWindow = (w: LevelWindow, f: (v: number, k: (typeof KEYS)[number]) => number): LevelWindow =>
  Object.fromEntries(KEYS.map((k) => [k, f(w[k], k)])) as unknown as LevelWindow;

/** Moves the level's window up to halfway toward a neighboring level, by where the Agtron falls in the level's range. */
function nudgeByAgtron(level: RoastLevel, agtron: number, windows: RestConfig["windows"]): LevelWindow {
  const base = windows[level];
  const [low, high] = AGTRON_RANGE[level];
  const t = Math.min(1, Math.max(0, (agtron - low) / (high - low))) - 0.5;
  const i = ROAST_LEVELS.indexOf(level);
  const neighbor = t > 0 ? ROAST_LEVELS[i - 1] : ROAST_LEVELS[i + 1];
  if (!neighbor || t === 0) return base;
  const other = windows[neighbor];
  return mapWindow(base, (v, k) => v + (other[k] - v) * Math.abs(t));
}

export function restWindow(input: WindowInput, config: RestConfig = DEFAULT_REST_CONFIG): RestWindow | null {
  if (!input.roast_level) return null;
  let w = input.agtron === null ? config.windows[input.roast_level] : nudgeByAgtron(input.roast_level, input.agtron, config.windows);

  const minimum = input.rest_days ?? input.roaster_rest_days;
  const source: RestSource = input.rest_days !== null ? "bag" : input.roaster_rest_days !== null ? "roaster" : "level";
  if (minimum !== null) {
    // Scaling to or from zero loses the window. Shift it intact in those cases.
    const ready = w.ready;
    if (ready === 0 || minimum === 0) {
      w = mapWindow(w, (v) => v - ready + minimum);
    } else {
      const ratio = minimum / ready;
      w = mapWindow(w, (v, k) => (k === "ready" ? minimum : v * ratio));
    }
  }

  if (input.caffeine === "decaf") {
    const start = 1 - config.decaf.start / 100;
    const stale = 1 - config.decaf.stale / 100;
    // A bag's own rest days already describe the decaf, so only its stale day moves.
    w = mapWindow(w, (v, k) => (k === "stale" ? v * stale : source === "bag" ? v : v * start));
  }

  const ready = Math.max(0, Math.round(w.ready));
  const peak_start = Math.max(ready, Math.round(w.peak_start));
  const peak_end = Math.max(peak_start, Math.round(w.peak_end));
  const stale = Math.max(peak_end + 1, Math.round(w.stale));
  return { ready, peak_start, peak_end, stale, source };
}

export interface RestStatus {
  window: RestWindow;
  agtronAdjustment: number | null;
  decafAdjustment: "stale" | "window" | null;
  stage: RestStage;
  /** Days until the next stage, or null once stale. */
  days_to_next: number | null;
  alert: RestAlert;
}

export function restStage(window: LevelWindow, daysRested: number): { stage: RestStage; days_to_next: number | null } {
  if (daysRested < window.ready) return { stage: "resting", days_to_next: window.ready - daysRested };
  if (daysRested < window.peak_start) return { stage: "ready", days_to_next: window.peak_start - daysRested };
  if (daysRested <= window.peak_end) return { stage: "peak", days_to_next: window.peak_end + 1 - daysRested };
  if (daysRested < window.stale) return { stage: "fading", days_to_next: window.stale - daysRested };
  return { stage: "stale", days_to_next: null };
}

export function restAlert(state: BagState, stage: RestStage): RestAlert {
  if (stage === "peak" && (state === "sealed" || state === "open")) return "freeze";
  if (stage === "stale" && state !== "empty" && state !== "frozen") return "stale";
  return null;
}

export function restStatus(
  input: WindowInput & { state: BagState; days_rested: number | null },
  config: RestConfig = DEFAULT_REST_CONFIG,
): RestStatus | null {
  if (input.days_rested === null || !config.enabled) return null;
  const window = restWindow(input, config);
  if (!window) return null;
  const { stage, days_to_next } = restStage(window, input.days_rested);
  // Compare final days so rounding and overrides cannot produce phantom adjustments.
  const withoutAgtron = input.agtron === null ? null : restWindow({ ...input, agtron: null }, config);
  const regular = input.caffeine === "decaf" ? restWindow({ ...input, caffeine: "regular" }, config) : null;
  const agtronAdjustment = withoutAgtron && KEYS.some((k) => window[k] !== withoutAgtron[k]) ? input.agtron : null;
  let decafAdjustment: RestStatus["decafAdjustment"] = null;
  if (regular) {
    if (KEYS.some((k) => k !== "stale" && window[k] !== regular[k])) decafAdjustment = "window";
    else if (window.stale !== regular.stale) decafAdjustment = "stale";
  }
  return { window, stage, days_to_next, alert: restAlert(input.state, stage), agtronAdjustment, decafAdjustment };
}

/** Reads saved settings over the defaults, ignoring anything malformed. */
export function parseRestConfig(
  windowsJson: string | null | undefined,
  decafJson: string | null | undefined,
  enabled?: string | null,
): RestConfig {
  const config = structuredClone(DEFAULT_REST_CONFIG);
  config.enabled = enabled !== "0";
  const parse = (s: string | null | undefined): unknown => {
    try {
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  };
  const isDay = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 730;
  const windows = parse(windowsJson);
  if (windows && typeof windows === "object") {
    for (const level of ROAST_LEVELS) {
      const w = (windows as Record<string, Record<string, unknown>>)[level];
      if (w && KEYS.every((k) => isDay(w[k])) && validWindow(w as unknown as LevelWindow)) config.windows[level] = w as unknown as LevelWindow;
    }
  }
  const decaf = parse(decafJson) as Record<string, unknown> | null;
  if (decaf && typeof decaf === "object") {
    for (const k of ["start", "stale"] as const) {
      const v = decaf[k];
      if (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 90) config.decaf[k] = v as number;
    }
  }
  return config;
}

export function validWindow(w: LevelWindow): boolean {
  return w.ready <= w.peak_start && w.peak_start <= w.peak_end && w.peak_end < w.stale;
}

export const STAGE_LABEL: Record<RestStage, string> = {
  resting: "Resting",
  ready: "Ready",
  peak: "Peak",
  fading: "Fading",
  stale: "Stale",
};
