import { hasRewindHistory } from "../rewind";
import { familySql } from "./family";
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
  /** Single-character keyboard shortcuts (n, o, /, and Rewind Space). On by default. */
  keyboard_shortcuts_enabled: boolean;
}

const DEFAULTS: Settings = { weekly_grams: 200, other_threshold: 2, show_roast_level: true, rewind_dismissed: 0, rewind_enabled: true, price_tracking: false, agtron_enabled: false, up_next_enabled: true, coffee_name_enabled: true, keyboard_shortcuts_enabled: true };

export const settingsQuery = (db: D1Database, userId: number) =>
  db.prepare("SELECT key, value FROM settings WHERE user_id = ?").bind(userId);

export async function getSettings(db: D1Database, userId: number): Promise<Settings> {
  const { results } = await settingsQuery(db, userId).all<{ key: string; value: string }>();
  return parseSettings(results);
}

export function parseSettings(results: { key: string; value: string }[]): Settings {
  const settings = { ...DEFAULTS };
  for (const { key, value } of results) {
    if (key === "show_roast_level" || key === "rewind_enabled" || key === "price_tracking" || key === "agtron_enabled" || key === "up_next_enabled" || key === "coffee_name_enabled" || key === "keyboard_shortcuts_enabled") settings[key] = value === "1";
    else if ((key === "weekly_grams" || key === "other_threshold" || key === "rewind_dismissed") && Number.isFinite(Number(value))) settings[key] = Number(value);
  }
  return settings;
}

export const rewindFirstRoastQuery = (db: D1Database, userId: number) =>
  db.prepare("SELECT MIN(roast_date) AS first FROM bags WHERE user_id = ? AND roast_date IS NOT NULL").bind(userId);

/** Whether there's enough history for Rewind: the earliest roast date is more than a month ago. */
export async function rewindReady(db: D1Database, userId: number, today: string): Promise<boolean> {
  const row = await rewindFirstRoastQuery(db, userId).first<{ first: string | null }>();
  return hasRewindHistory(row?.first ?? null, today);
}

/** Rewind is enabled and there is roast history. Loaded bags skip the query. Season is the caller's call. */
export async function rewindAvailable(
  db: D1Database,
  userId: number,
  settings: { rewind_enabled: boolean },
  today: string,
  bags?: { roast_date: string | null }[] | null,
): Promise<boolean> {
  if (!settings.rewind_enabled) return false;
  return bags ? bags.some((bag) => hasRewindHistory(bag.roast_date, today)) : rewindReady(db, userId, today);
}

export async function updateSettings(db: D1Database, userId: number, patch: SettingsUpdate): Promise<Settings> {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (entries.length) {
    await db.batch(
      entries.map(([key, value]) =>
        db
          .prepare("INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value")
          .bind(userId, key, typeof value === "boolean" ? (value ? "1" : "0") : String(value)),
      ),
    );
  }
  return getSettings(db, userId);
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

export async function getTagStats(db: D1Database, userId: number): Promise<TagStats> {
  const byCount = (a: TextCount, b: TextCount) => b.bags - a.bags || byName(a, b);
  const [originsRes, procRes, varRes, notesRes, famBagsRes, regionsRes, producersRes] = await db.batch([
    db.prepare(
      `SELECT o.id, o.name, count(b.id) AS bags
         FROM origins o JOIN bags b ON b.user_id = o.user_id AND b.origin_id = o.id
        WHERE o.user_id = ?
        GROUP BY o.id ORDER BY bags DESC, o.name COLLATE NOCASE`,
    ).bind(userId),
    db.prepare(
      `SELECT t.id, t.name, count(bt.bag_id) AS bags
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.user_id = ? AND t.kind = 'processing'
        GROUP BY t.id ORDER BY bags DESC, t.name COLLATE NOCASE`,
    ).bind(userId),
    db.prepare(
      `SELECT t.id, t.name, count(bt.bag_id) AS bags
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.user_id = ? AND t.kind = 'varietal'
        GROUP BY t.id ORDER BY bags DESC, t.name COLLATE NOCASE`,
    ).bind(userId),
    db.prepare(
      `SELECT t.id, t.name, ${familySql("t.family", "t.name")} AS family, count(bt.bag_id) AS bags
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.user_id = ? AND t.kind = 'tasting_note'
        GROUP BY t.id ORDER BY bags DESC, t.name COLLATE NOCASE`,
    ).bind(userId),
    db.prepare(
      `SELECT ${familySql("t.family", "t.name")} AS shown, count(DISTINCT bt.bag_id) AS bags
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.user_id = ? AND t.kind = 'tasting_note' AND shown IS NOT NULL
        GROUP BY shown ORDER BY bags DESC, shown`,
    ).bind(userId),
    db.prepare(
      `SELECT b.region AS name, b.origin_id, o.name AS origin, count(*) AS bags FROM bags b
         LEFT JOIN origins o ON o.id = b.origin_id
        WHERE b.user_id = ? AND b.region IS NOT NULL GROUP BY b.region, b.origin_id ORDER BY b.region`,
    ).bind(userId),
    db.prepare("SELECT producer AS name, count(*) AS bags FROM bags WHERE user_id = ? AND producer IS NOT NULL GROUP BY producer ORDER BY producer").bind(userId),
  ]);

  const notes = notesRes.results as unknown as TastingNoteCount[];
  const byFamily = Map.groupBy(notes.filter((n) => n.family !== null), (n) => n.family as Family);
  const families: FamilyStat[] = (famBagsRes.results as unknown as { shown: Family; bags: number }[]).map((row) => ({
    family: row.shown,
    bags: row.bags,
    notes: byFamily.get(row.shown) ?? [],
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

export async function getStats(db: D1Database, userId: number, settingsPromise: Promise<Settings> = getSettings(db, userId)): Promise<Stats> {
  const [settings, [onHand, perRoaster]] = await Promise.all([
    settingsPromise,
    db.batch([
      db.prepare("SELECT coalesce(sum(amount_g), 0) AS grams, count(*) AS bags FROM bags WHERE user_id = ? AND state != 'empty'").bind(userId),
      db.prepare(
        `SELECT b.roaster_id AS id, r.name, b.state, count(*) AS n FROM bags b
           LEFT JOIN roasters r ON r.id = b.roaster_id
          WHERE b.user_id = ?
          GROUP BY b.roaster_id, b.state`,
      ).bind(userId),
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
