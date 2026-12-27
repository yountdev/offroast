import { hasRewindHistory } from "../rewind";
import { summarizeOpening, type OpeningBag, type OpeningSummary } from "../opening";
import { familySql } from "./family";
import { byName, mergeSpellings, sameText } from "../../shared/text-values";
import { daysOpen, restAtOpen, type BagState, type FreezeMode, type FreezePeriod } from "../../shared/rest";
import type { RoastLevel } from "../../shared/rest-window";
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

export type RoastLevelCounts = Record<RoastLevel, number>;

export interface StatsPageData {
  settings: Settings;
  stats: TagStats;
  roasters: RoasterBar[];
  totalBags: number;
  stateCounts: StateCounts;
  roastLevelCounts: RoastLevelCounts;
  unleveledCount: number;
  processingBagCount: number;
  opening: Pick<OpeningSummary<OpeningBag>, "rest" | "finish">;
  firstRoast: string | null;
  anchorYears: number[];
}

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

function tagStatsStatements(db: D1Database, userId: number): D1PreparedStatement[] {
  return [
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
  ];
}

function buildTagStats([originsRes, procRes, varRes, notesRes, famBagsRes, regionsRes, producersRes]: D1Result[]): TagStats {
  const byCount = (a: TextCount, b: TextCount) => b.bags - a.bags || byName(a, b);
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

export async function getTagStats(db: D1Database, userId: number): Promise<TagStats> {
  return buildTagStats(await db.batch(tagStatsStatements(db, userId)));
}

function roasterStatsStatement(db: D1Database, userId: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT b.roaster_id AS id, r.name, b.state, count(*) AS n FROM bags b
         LEFT JOIN roasters r ON r.id = b.roaster_id
        WHERE b.user_id = ?
        GROUP BY b.roaster_id, b.state`,
    )
    .bind(userId);
}

function buildRoasterBars(perRoaster: D1Result): RoasterBar[] {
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
  return [...byRoaster.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export function runwayWeeks(grams: number, weeklyGrams: number) {
  return Math.round((grams / weeklyGrams) * 10) / 10;
}

export async function getStats(db: D1Database, userId: number, settingsPromise: Promise<Settings> = getSettings(db, userId)): Promise<Stats> {
  const [settings, [onHand, perRoaster]] = await Promise.all([
    settingsPromise,
    db.batch([
      db.prepare("SELECT coalesce(sum(amount_g), 0) AS grams, count(*) AS bags FROM bags WHERE user_id = ? AND state != 'empty'").bind(userId),
      roasterStatsStatement(db, userId),
    ]),
  ]);

  const { grams, bags } = onHand.results[0] as { grams: number; bags: number };
  const bars = buildRoasterBars(perRoaster);

  return {
    grams_on_hand: grams,
    bags_on_hand: bags,
    weekly_grams: settings.weekly_grams,
    runway_weeks: runwayWeeks(grams, settings.weekly_grams),
    roasters: bars,
    settings,
  };
}

interface BagOverviewRow {
  total: number;
  sealed: number;
  open: number;
  frozen: number;
  empty: number;
  ultralight: number;
  extralight: number;
  light: number;
  medium_light: number;
  medium: number;
  medium_dark: number;
  dark: number;
  unleveled: number;
  first_roast: string | null;
  anchor_years: string | null;
}

interface OpenedFreezeRow {
  id: number;
  roast_date: string | null;
  opened_on: string;
  emptied_on: string | null;
  started_on: string | null;
  ended_on: string | null;
  mode: FreezeMode | null;
}

export function statsPageStatements(db: D1Database, userId: number): D1PreparedStatement[] {
  return [
    db.prepare("SELECT key, value FROM settings WHERE user_id = ?").bind(userId),
    db
      .prepare(
        `SELECT
           count(*) AS total,
           coalesce(sum(CASE WHEN state = 'sealed' THEN 1 ELSE 0 END), 0) AS sealed,
           coalesce(sum(CASE WHEN state = 'open' THEN 1 ELSE 0 END), 0) AS open,
           coalesce(sum(CASE WHEN state = 'frozen' THEN 1 ELSE 0 END), 0) AS frozen,
           coalesce(sum(CASE WHEN state = 'empty' THEN 1 ELSE 0 END), 0) AS empty,
           coalesce(sum(CASE WHEN roast_level = 'ultralight' THEN 1 ELSE 0 END), 0) AS ultralight,
           coalesce(sum(CASE WHEN roast_level = 'extralight' THEN 1 ELSE 0 END), 0) AS extralight,
           coalesce(sum(CASE WHEN roast_level = 'light' THEN 1 ELSE 0 END), 0) AS light,
           coalesce(sum(CASE WHEN roast_level = 'medium_light' THEN 1 ELSE 0 END), 0) AS medium_light,
           coalesce(sum(CASE WHEN roast_level = 'medium' THEN 1 ELSE 0 END), 0) AS medium,
           coalesce(sum(CASE WHEN roast_level = 'medium_dark' THEN 1 ELSE 0 END), 0) AS medium_dark,
           coalesce(sum(CASE WHEN roast_level = 'dark' THEN 1 ELSE 0 END), 0) AS dark,
           coalesce(sum(CASE WHEN roast_level IS NULL OR roast_level = '' THEN 1 ELSE 0 END), 0) AS unleveled,
           min(CASE WHEN roast_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN roast_date END) AS first_roast,
           group_concat(DISTINCT CASE
             WHEN roast_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN substr(roast_date, 1, 4)
             WHEN created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN substr(created_at, 1, 4)
           END) AS anchor_years
         FROM bags
         WHERE user_id = ?`,
      )
      .bind(userId),
    db
      .prepare(
        `SELECT count(DISTINCT bt.bag_id) AS n
           FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
          WHERE t.user_id = ? AND t.kind = 'processing'`,
      )
      .bind(userId),
    db
      .prepare(
        `SELECT b.id, b.roast_date, b.opened_on, b.emptied_on,
                f.started_on, f.ended_on, f.mode
           FROM bags b
           LEFT JOIN freezes f ON f.bag_id = b.id AND f.user_id = b.user_id
          WHERE b.user_id = ? AND b.opened_on IS NOT NULL`,
      )
      .bind(userId),
    roasterStatsStatement(db, userId),
    ...tagStatsStatements(db, userId),
  ];
}

export function buildStatsPage(
  [settingsRes, overviewRes, procBagsRes, openedRes, perRoasterRes, ...tagRes]: D1Result[],
  today: string,
): StatsPageData {

  const settings = parseSettings(settingsRes.results as unknown as { key: string; value: string }[]);
  const overview = (overviewRes.results[0] ?? {
    total: 0,
    sealed: 0,
    open: 0,
    frozen: 0,
    empty: 0,
    ultralight: 0,
    extralight: 0,
    light: 0,
    medium_light: 0,
    medium: 0,
    medium_dark: 0,
    dark: 0,
    unleveled: 0,
    first_roast: null,
    anchor_years: null,
  }) as unknown as BagOverviewRow;
  const processingBagCount = ((procBagsRes.results[0] as { n?: number } | undefined)?.n ?? 0) as number;

  const openedById = new Map<
    number,
    { id: number; roast_date: string | null; opened_on: string; emptied_on: string | null; freezes: FreezePeriod[] }
  >();
  for (const row of openedRes.results as unknown as OpenedFreezeRow[]) {
    let entry = openedById.get(row.id);
    if (!entry) {
      entry = { id: row.id, roast_date: row.roast_date, opened_on: row.opened_on, emptied_on: row.emptied_on, freezes: [] };
      openedById.set(row.id, entry);
    }
    if (row.started_on !== null) {
      entry.freezes.push({ started_on: row.started_on, ended_on: row.ended_on, mode: row.mode ?? undefined });
    }
  }
  const openingBags: OpeningBag[] = [...openedById.values()].map((bag) => ({
    id: bag.id,
    opened_on: bag.opened_on,
    emptied_on: bag.emptied_on,
    rest_at_open: restAtOpen(bag, today),
    days_open: daysOpen(bag, today),
  }));
  const { rest, finish } = summarizeOpening(openingBags);

  const anchorYears = overview.anchor_years
    ? overview.anchor_years
        .split(",")
        .map(Number)
        .filter((y) => Number.isFinite(y) && y > 0)
        .sort((a, b) => b - a)
    : [];

  return {
    settings,
    stats: buildTagStats(tagRes),
    roasters: buildRoasterBars(perRoasterRes),
    totalBags: overview.total,
    stateCounts: {
      sealed: overview.sealed,
      open: overview.open,
      frozen: overview.frozen,
      empty: overview.empty,
    },
    roastLevelCounts: {
      ultralight: overview.ultralight,
      extralight: overview.extralight,
      light: overview.light,
      medium_light: overview.medium_light,
      medium: overview.medium,
      medium_dark: overview.medium_dark,
      dark: overview.dark,
    },
    unleveledCount: overview.unleveled,
    processingBagCount,
    opening: { rest, finish },
    firstRoast: overview.first_roast,
    anchorYears,
  };
}

export async function getStatsPage(db: D1Database, userId: number, today: string): Promise<StatsPageData> {
  return buildStatsPage(await db.batch(statsPageStatements(db, userId)), today);
}
