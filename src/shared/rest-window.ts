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

export const ROAST_LEVEL_SHORT: Record<RoastLevel, string> = {
  ultralight: "UL",
  extralight: "EL",
  light: "L",
  medium_light: "ML",
  medium: "M",
  medium_dark: "MD",
  dark: "D",
};

/** Day boundaries in days rested: ready from, peak from, peak to (inclusive). */
export interface LevelWindow {
  ready: number;
  peak_start: number;
  peak_end: number;
}

export interface DecafShift {
  /** Percent sooner for ready and peak. */
  start: number;
}

export interface RestConfig {
  enabled: boolean;
  windows: Record<RoastLevel, LevelWindow>;
  decaf: DecafShift;
}

export const DEFAULT_REST_CONFIG: RestConfig = {
  enabled: true,
  windows: {
    ultralight: { ready: 42, peak_start: 56, peak_end: 98 },
    extralight: { ready: 30, peak_start: 42, peak_end: 75 },
    light: { ready: 21, peak_start: 35, peak_end: 56 },
    medium_light: { ready: 14, peak_start: 21, peak_end: 42 },
    medium: { ready: 7, peak_start: 14, peak_end: 28 },
    medium_dark: { ready: 4, peak_start: 7, peak_end: 21 },
    dark: { ready: 2, peak_start: 4, peak_end: 14 },
  },
  decaf: { start: 25 },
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
export type RestStage = "resting" | "ready" | "peak" | "fading";
export type RestAlert = "freeze" | "fading" | null;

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

const KEYS = ["ready", "peak_start", "peak_end"] as const;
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

  // A bag's own rest days already describe the decaf.
  if (input.caffeine === "decaf" && source !== "bag") {
    const start = 1 - config.decaf.start / 100;
    w = mapWindow(w, (v) => v * start);
  }

  const ready = Math.max(0, Math.round(w.ready));
  const peak_start = Math.max(ready, Math.round(w.peak_start));
  const peak_end = Math.max(peak_start, Math.round(w.peak_end));
  return { ready, peak_start, peak_end, source };
}

export interface RestStatus {
  window: RestWindow;
  agtronAdjustment: number | null;
  decafAdjustment: boolean;
  stage: RestStage;
  /** Days until the next stage, or null once fading. */
  days_to_next: number | null;
  alert: RestAlert;
}

export function restStage(window: LevelWindow, daysRested: number): { stage: RestStage; days_to_next: number | null } {
  if (daysRested < window.ready) return { stage: "resting", days_to_next: window.ready - daysRested };
  if (daysRested < window.peak_start) return { stage: "ready", days_to_next: window.peak_start - daysRested };
  if (daysRested <= window.peak_end) return { stage: "peak", days_to_next: window.peak_end + 1 - daysRested };
  return { stage: "fading", days_to_next: null };
}

export function restAlert(state: BagState, stage: RestStage): RestAlert {
  if (stage === "peak" && state === "sealed") return "freeze";
  if (stage === "fading" && (state === "sealed" || state === "open")) return "fading";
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
  const decafAdjustment = Boolean(regular && KEYS.some((k) => window[k] !== regular[k]));
  return { window, stage, days_to_next, alert: restAlert(input.state, stage), agtronAdjustment, decafAdjustment };
}

/** Reads saved settings over the defaults, ignoring anything malformed or legacy. */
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
      const raw = (windows as Record<string, Record<string, unknown>>)[level];
      if (raw && KEYS.every((k) => isDay(raw[k]))) {
        const w: LevelWindow = {
          ready: raw.ready as number,
          peak_start: raw.peak_start as number,
          peak_end: raw.peak_end as number,
        };
        if (validWindow(w)) config.windows[level] = w;
      }
    }
  }
  const decaf = parse(decafJson) as Record<string, unknown> | null;
  if (decaf && typeof decaf === "object") {
    const v = decaf.start;
    if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 90) config.decaf.start = v;
  }
  return config;
}

export function validWindow(w: LevelWindow): boolean {
  return w.ready <= w.peak_start && w.peak_start <= w.peak_end;
}

export const STAGE_LABEL: Record<RestStage, string> = {
  resting: "Resting",
  ready: "Ready",
  peak: "Peak",
  fading: "Fading",
};
