import type { BagState } from "../../shared/rest";
import type { SettingsUpdate } from "../../shared/schemas";

export interface Settings {
  weekly_grams: number;
  other_threshold: number;
}

const DEFAULTS: Settings = { weekly_grams: 200, other_threshold: 2 };

export async function getSettings(db: D1Database): Promise<Settings> {
  const { results } = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  const settings = { ...DEFAULTS };
  for (const { key, value } of results) {
    if (key in settings && Number.isFinite(Number(value))) settings[key as keyof Settings] = Number(value);
  }
  return settings;
}

export async function updateSettings(db: D1Database, patch: SettingsUpdate): Promise<Settings> {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (entries.length) {
    await db.batch(
      entries.map(([key, value]) =>
        db
          .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
          .bind(key, String(value)),
      ),
    );
  }
  return getSettings(db);
}

export type StateCounts = Record<BagState, number>;

export interface RoasterBar {
  id: number | null;
  name: string;
  counts: StateCounts;
  total: number;
  roasters?: string[];
}

export interface Stats {
  grams_on_hand: number;
  bags_on_hand: number;
  weekly_grams: number;
  runway_weeks: number;
  roasters: RoasterBar[];
  settings: Settings;
}

const emptyCounts = (): StateCounts => ({ sealed: 0, frozen: 0, open: 0, empty: 0 });

export async function getStats(db: D1Database): Promise<Stats> {
  const [settings, [onHand, perRoaster]] = await Promise.all([
    getSettings(db),
    db.batch([
      db.prepare("SELECT coalesce(sum(amount_g), 0) AS grams, count(*) AS bags FROM bags WHERE state != 'empty'"),
      db.prepare(
        `SELECT b.roaster_id AS id, r.name, b.state, count(*) AS n FROM bags b
           LEFT JOIN roasters r ON r.id = b.roaster_id
          GROUP BY b.roaster_id, b.state`,
      ),
    ]),
  ]);

  const { grams, bags } = onHand.results[0] as { grams: number; bags: number };
  const byRoaster = new Map<number | null, RoasterBar>();
  for (const row of perRoaster.results as { id: number | null; name: string | null; state: BagState; n: number }[]) {
    const bar = byRoaster.get(row.id) ?? {
      id: row.id,
      name: row.name ?? "No roaster",
      counts: emptyCounts(),
      total: 0,
    };
    bar.counts[row.state] += row.n;
    bar.total += row.n;
    byRoaster.set(row.id, bar);
  }

  const bars: RoasterBar[] = [];
  const other: RoasterBar = { id: null, name: "Other", counts: emptyCounts(), total: 0, roasters: [] };
  for (const bar of byRoaster.values()) {
    if (bar.total > settings.other_threshold) {
      bars.push(bar);
      continue;
    }
    for (const state of Object.keys(other.counts) as BagState[]) other.counts[state] += bar.counts[state];
    other.total += bar.total;
    other.roasters!.push(bar.name);
  }
  bars.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  if (other.total) {
    other.roasters!.sort((a, b) => a.localeCompare(b));
    bars.push(other);
  }

  return {
    grams_on_hand: grams,
    bags_on_hand: bags,
    weekly_grams: settings.weekly_grams,
    runway_weeks: Math.round((grams / settings.weekly_grams) * 10) / 10,
    roasters: bars,
    settings,
  };
}
