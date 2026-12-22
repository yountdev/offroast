import { hasRewindHistory } from "../rewind";
import { byName, mergeSpellings, sameText } from "../../shared/text-values";
import type { BagState } from "../../shared/rest";
import type { Family, SettingsUpdate } from "../../shared/schemas";

export interface Settings {
  weekly_grams: number;
  other_threshold: number;
  show_roast_level: boolean;
  /** Year whose Rewind link was dismissed from the nav; 0 when none. */
  rewind_dismissed: number;
  rewind_enabled: boolean;
  /** Orders, subscriptions and what each bag cost. Off by default. */
  price_tracking: boolean;
  /** Agtron readings on bags. Off by default. */
  agtron_enabled: boolean;
  /** Up next suggestion band on Queue. On by default. */
  up_next_enabled: boolean;
  /** Explicit coffee name field on bags. On by default. */
  coffee_name_enabled: boolean;
}

const DEFAULTS: Settings = { weekly_grams: 200, other_threshold: 2, show_roast_level: true, rewind_dismissed: 0, rewind_enabled: true, price_tracking: false, agtron_enabled: false, up_next_enabled: true, coffee_name_enabled: true };

export async function getSettings(db: D1Database): Promise<Settings> {
  const { results } = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  return parseSettings(results);
}

export function parseSettings(results: { key: string; value: string }[]): Settings {
  const settings = { ...DEFAULTS };
  for (const { key, value } of results) {
    if (key === "show_roast_level" || key === "rewind_enabled" || key === "price_tracking" || key === "agtron_enabled" || key === "up_next_enabled" || key === "coffee_name_enabled") settings[key] = value === "1";
    else if ((key === "weekly_grams" || key === "other_threshold" || key === "rewind_dismissed") && Number.isFinite(Number(value))) settings[key] = Number(value);
  }
  return settings;
}

/** Whether there's enough history for Rewind: the earliest roast date is more than a month ago. */
export async function rewindReady(db: D1Database, today: string): Promise<boolean> {
  const row = await db.prepare("SELECT MIN(roast_date) AS first FROM bags WHERE roast_date IS NOT NULL").first<{ first: string | null }>();
  return hasRewindHistory(row?.first ?? null, today);
}

/** Rewind is enabled and there is roast history. Loaded bags skip the query. Season is the caller's call. */
export async function rewindAvailable(
  db: D1Database,
  settings: { rewind_enabled: boolean },
  today: string,
  bags?: { roast_date: string | null }[] | null,
): Promise<boolean> {
  if (!settings.rewind_enabled) return false;
  return bags ? bags.some((bag) => hasRewindHistory(bag.roast_date, today)) : rewindReady(db, today);
}

export async function updateSettings(db: D1Database, userId: number, patch: SettingsUpdate): Promise<Settings> {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (entries.length) {
    await db.batch(
      entries.map(([key, value]) =>
        db
          .prepare("INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
          .bind(userId, key, typeof value === "boolean" ? (value ? "1" : "0") : String(value)),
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

export interface NamedCount {
  id: number;
  name: string;
  bags: number;
}

export interface TastingNoteCount extends NamedCount {
  family: Family | null;
}

export interface FamilyStat {
  family: Family;
  bags: number;
  notes: TastingNoteCount[];
}

export interface TextCount {
  name: string;
  bags: number;
}

export interface RegionCount extends TextCount {
  origin_id: number | null;
  origin: string | null;
  label: string;
}

export interface TagStats {
  origins: NamedCount[];
  regions: RegionCount[];
  producers: TextCount[];
  processes: NamedCount[];
  varieties: NamedCount[];
  families: FamilyStat[];
  unclassifiedNotes: TastingNoteCount[];
}

export async function getTagStats(db: D1Database): Promise<TagStats> {
  const byCount = (a: TextCount, b: TextCount) => b.bags - a.bags || byName(a, b);
  const [originsRes, procRes, varRes, notesRes, famBagsRes, regionsRes, producersRes] = await db.batch([
    db.prepare(
      `SELECT o.id, o.name, count(b.id) AS bags
         FROM origins o JOIN bags b ON b.origin_id = o.id
        GROUP BY o.id ORDER BY bags DESC, o.name COLLATE NOCASE`,
    ),
    db.prepare(
      `SELECT t.id, t.name, count(bt.bag_id) AS bags
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.kind = 'processing'
        GROUP BY t.id ORDER BY bags DESC, t.name COLLATE NOCASE`,
    ),
    db.prepare(
      `SELECT t.id, t.name, count(bt.bag_id) AS bags
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.kind = 'varietal'
        GROUP BY t.id ORDER BY bags DESC, t.name COLLATE NOCASE`,
    ),
    db.prepare(
      `SELECT t.id, t.name, t.family, count(bt.bag_id) AS bags
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.kind = 'tasting_note'
        GROUP BY t.id ORDER BY bags DESC, t.name COLLATE NOCASE`,
    ),
    db.prepare(
      `SELECT t.family, count(DISTINCT bt.bag_id) AS bags
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.kind = 'tasting_note' AND t.family IS NOT NULL
        GROUP BY t.family ORDER BY bags DESC, t.family`,
    ),
    db.prepare(
      `SELECT b.region AS name, b.origin_id, o.name AS origin, count(*) AS bags FROM bags b
         LEFT JOIN origins o ON o.id = b.origin_id
        WHERE b.region IS NOT NULL GROUP BY b.region, b.origin_id ORDER BY b.region`,
    ),
    db.prepare("SELECT producer AS name, count(*) AS bags FROM bags WHERE producer IS NOT NULL GROUP BY producer ORDER BY producer"),
  ]);

  const notes = notesRes.results as unknown as TastingNoteCount[];
  const byFamily = Map.groupBy(notes.filter((n) => n.family !== null), (n) => n.family as Family);
  const families: FamilyStat[] = (famBagsRes.results as unknown as { family: Family; bags: number }[]).map((row) => ({
    family: row.family,
    bags: row.bags,
    notes: byFamily.get(row.family) ?? [],
  }));

  const regionRows = mergeSpellings(
    regionsRes.results as unknown as Omit<RegionCount, "label">[],
    (r) => String(r.origin_id ?? ""),
  ).sort(byCount);
  const regions: RegionCount[] = regionRows.map((r) => ({
    ...r,
    label: r.origin && regionRows.some((o) => o !== r && sameText(o.name, r.name)) ? `${r.name}, ${r.origin}` : r.name,
  }));

  return {
    origins: originsRes.results as unknown as NamedCount[],
    regions,
    producers: mergeSpellings(producersRes.results as unknown as TextCount[]).sort(byCount),
    processes: procRes.results as unknown as NamedCount[],
    varieties: varRes.results as unknown as NamedCount[],
    families,
    unclassifiedNotes: notes.filter((n) => n.family === null),
  };
}

export function runwayWeeks(grams: number, weeklyGrams: number) {
  return Math.round((grams / weeklyGrams) * 10) / 10;
}

export async function getStats(db: D1Database, settingsPromise: Promise<Settings> = getSettings(db)): Promise<Stats> {
  const [settings, [onHand, perRoaster]] = await Promise.all([
    settingsPromise,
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

  const bars = [...byRoaster.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  return {
    grams_on_hand: grams,
    bags_on_hand: bags,
    weekly_grams: settings.weekly_grams,
    runway_weeks: runwayWeeks(grams, settings.weekly_grams),
    roasters: bars,
    settings,
  };
}
