import { hasRewindHistory } from "../rewind";
import { summarizeOpening, type OpeningBag, type OpeningSummary } from "../opening";
import { familySql } from "./family";
import { onHandStateSql } from "./states";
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

const DEFAULTS: Settings = {
  weekly_grams: 200,
  other_threshold: 2,
  show_roast_level: true,
  rewind_dismissed: 0,
  rewind_enabled: true,
  price_tracking: false,
  agtron_enabled: false,
  up_next_enabled: true,
  coffee_name_enabled: true,
  keyboard_shortcuts_enabled: true,
};

export const settingsQuery = (db: D1Database, userId: number) =>
  db.prepare("SELECT key, value FROM settings WHERE user_id = ?").bind(userId);

export async function getSettings(db: D1Database, userId: number): Promise<Settings> {
  const { results } = await settingsQuery(db, userId).all<{ key: string; value: string }>();
  return parseSettings(results);
}

export function parseSettings(results: { key: string; value: string }[]): Settings {
  const settings = { ...DEFAULTS };
  for (const { key, value } of results) {
    if (
      key === "show_roast_level" ||
      key === "rewind_enabled" ||
      key === "price_tracking" ||
      key === "agtron_enabled" ||
      key === "up_next_enabled" ||
      key === "coffee_name_enabled" ||
      key === "keyboard_shortcuts_enabled"
    )
      settings[key] = value === "1";
    else if (
      (key === "weekly_grams" || key === "other_threshold" || key === "rewind_dismissed") &&
      Number.isFinite(Number(value))
    )
      settings[key] = Number(value);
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
          .prepare(
            "INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
          )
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

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

const compareBinary = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const foldAscii = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

const compareNoCase = (a: string, b: string) => compareBinary(foldAscii(a), foldAscii(b));

interface TagStatRow {
  id: number;
  kind: "processing" | "varietal" | "tasting_note";
  name: string;
  family: Family | null;
  bags: number;
  bag_ids: string | null;
}

function allTagStatsStatement(db: D1Database, userId: number, includeProcessingBagIds: boolean): D1PreparedStatement {
  const bagIdsExpr = includeProcessingBagIds
    ? "CASE WHEN t.kind != 'varietal' THEN group_concat(bt.bag_id) END"
    : "CASE WHEN t.kind = 'tasting_note' THEN group_concat(bt.bag_id) END";
  return db
    .prepare(
      `SELECT t.id, t.kind, t.name,
              CASE WHEN t.kind = 'tasting_note' THEN ${familySql("t.family", "t.name")} END AS family,
              count(bt.bag_id) AS bags,
              ${bagIdsExpr} AS bag_ids
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.user_id = ?
        GROUP BY t.id
        ORDER BY t.kind, bags DESC, t.name COLLATE NOCASE`,
    )
    .bind(userId);
}

function parseTagStatRows(rows: TagStatRow[]) {
  const processes: NamedCount[] = [];
  const varieties: NamedCount[] = [];
  const unclassifiedNotes: TastingNoteCount[] = [];
  const notesByFamily = new Map<Family, TastingNoteCount[]>();
  const bagsByFamily = new Map<Family, Set<string>>();
  const processingBagIds = new Set<string>();

  for (const row of rows) {
    if (row.kind === "processing") {
      processes.push({ id: row.id, name: row.name, bags: row.bags });
      if (row.bag_ids) {
        for (const id of row.bag_ids.split(",")) processingBagIds.add(id);
      }
    } else if (row.kind === "varietal") {
      varieties.push({ id: row.id, name: row.name, bags: row.bags });
    } else {
      const note: TastingNoteCount = { id: row.id, name: row.name, family: row.family, bags: row.bags };
      if (row.family === null) {
        unclassifiedNotes.push(note);
      } else {
        let notes = notesByFamily.get(row.family);
        if (!notes) {
          notes = [];
          notesByFamily.set(row.family, notes);
        }
        notes.push(note);
        let bagSet = bagsByFamily.get(row.family);
        if (!bagSet) {
          bagSet = new Set();
          bagsByFamily.set(row.family, bagSet);
        }
        if (row.bag_ids) {
          for (const id of row.bag_ids.split(",")) bagSet.add(id);
        }
      }
    }
  }

  const families: FamilyStat[] = [...bagsByFamily.entries()]
    .map(([family, bagSet]) => ({
      family,
      bags: bagSet.size,
      notes: notesByFamily.get(family) ?? [],
    }))
    .sort((a, b) => b.bags - a.bags || compareBinary(a.family, b.family));

  return { processes, varieties, families, unclassifiedNotes, processingBagCount: processingBagIds.size };
}

function buildRegionsAndProducers(
  rows: { region: string | null; origin_id: number | null; producer: string | null }[],
  originById: Map<number, string>,
): { regions: RegionCount[]; producers: TextCount[] } {
  const byCount = (a: TextCount, b: TextCount) => b.bags - a.bags || byName(a, b);
  const regionCounts = new Map<string, Omit<RegionCount, "label">>();
  const producerCounts = new Map<string, number>();

  for (const row of rows) {
    if (row.region !== null) {
      const key = `${row.region}\u0000${row.origin_id ?? ""}`;
      const existing = regionCounts.get(key);
      if (existing) existing.bags += 1;
      else {
        regionCounts.set(key, {
          name: row.region,
          origin_id: row.origin_id,
          origin: row.origin_id !== null ? (originById.get(row.origin_id) ?? null) : null,
          bags: 1,
        });
      }
    }
    if (row.producer !== null) {
      producerCounts.set(row.producer, (producerCounts.get(row.producer) ?? 0) + 1);
    }
  }

  const rawRegions = [...regionCounts.values()].sort((a, b) => compareBinary(a.name, b.name));
  const regionRows = mergeSpellings(rawRegions, (r) => String(r.origin_id ?? "")).sort(byCount);
  const regions: RegionCount[] = regionRows.map((r) => ({
    ...r,
    label: r.origin && regionRows.some((o) => o !== r && sameText(o.name, r.name)) ? `${r.name}, ${r.origin}` : r.name,
  }));

  const rawProducers = [...producerCounts]
    .map(([name, bags]) => ({ name, bags }))
    .sort((a, b) => compareBinary(a.name, b.name));
  const producers = mergeSpellings(rawProducers).sort(byCount);

  return { regions, producers };
}

function tagStatsStatements(db: D1Database, userId: number): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `SELECT o.id, o.name, count(b.id) AS bags
           FROM origins o JOIN bags b ON b.user_id = o.user_id AND b.origin_id = o.id
          WHERE o.user_id = ?
          GROUP BY o.id ORDER BY bags DESC, o.name COLLATE NOCASE`,
      )
      .bind(userId),
    allTagStatsStatement(db, userId, false),
    db
      .prepare(
        `SELECT region, origin_id, producer FROM bags
          WHERE user_id = ? AND (region IS NOT NULL OR producer IS NOT NULL)`,
      )
      .bind(userId),
  ];
}

function buildTagStats([originsRes, tagsRes, textRes]: D1Result[]): TagStats {
  const origins = originsRes.results as unknown as NamedCount[];
  const originById = new Map(origins.map((o) => [o.id, o.name]));
  const { processes, varieties, families, unclassifiedNotes } = parseTagStatRows(
    tagsRes.results as unknown as TagStatRow[],
  );
  const { regions, producers } = buildRegionsAndProducers(
    textRes.results as unknown as { region: string | null; origin_id: number | null; producer: string | null }[],
    originById,
  );

  return {
    origins,
    regions,
    producers,
    processes,
    varieties,
    families,
    unclassifiedNotes,
  };
}

/** @internal */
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

export async function getStats(
  db: D1Database,
  userId: number,
  settingsPromise: Promise<Settings> = getSettings(db, userId),
): Promise<Stats> {
  const [settings, [onHand, perRoaster]] = await Promise.all([
    settingsPromise,
    db.batch([
      db
        .prepare(
          `SELECT coalesce(sum(amount_g), 0) AS grams, count(*) AS bags FROM bags WHERE user_id = ? AND ${onHandStateSql()}`,
        )
        .bind(userId),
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

interface StatsBagRow {
  id: number;
  state: BagState;
  roast_level: RoastLevel | "" | null;
  roast_date: string | null;
  created_at: string | null;
  opened_on: string | null;
  emptied_on: string | null;
  roaster_id: number | null;
  origin_id: number | null;
  region: string | null;
  producer: string | null;
}

interface StatsFreezeRow {
  bag_id: number;
  started_on: string;
  ended_on: string | null;
  mode: FreezeMode | null;
}

export function statsPageStatements(db: D1Database, userId: number) {
  return [
    settingsQuery(db, userId),
    db
      .prepare(
        `SELECT id, state, roast_level, roast_date, created_at, opened_on, emptied_on, roaster_id, origin_id, region, producer
           FROM bags
          WHERE user_id = ?`,
      )
      .bind(userId),
    db.prepare("SELECT id, name FROM roasters WHERE user_id = ?").bind(userId),
    db.prepare("SELECT id, name FROM origins WHERE user_id = ?").bind(userId),
    db.prepare("SELECT bag_id, started_on, ended_on, mode FROM freezes WHERE user_id = ?").bind(userId),
    allTagStatsStatement(db, userId, true),
  ];
}

export function buildStatsPage(
  [settingsRes, bagsRes, roastersRes, originsRes, freezesRes, tagsRes]: D1Result[],
  today: string,
): StatsPageData {
  const settings = parseSettings(settingsRes.results as unknown as { key: string; value: string }[]);
  const bags = bagsRes.results as unknown as StatsBagRow[];
  const roasterById = new Map(
    (roastersRes.results as unknown as { id: number; name: string }[]).map((r) => [r.id, r.name]),
  );
  const originById = new Map(
    (originsRes.results as unknown as { id: number; name: string }[]).map((o) => [o.id, o.name]),
  );

  const stateCounts = emptyCounts();
  const roastLevelCounts: RoastLevelCounts = {
    ultralight: 0,
    extralight: 0,
    light: 0,
    medium_light: 0,
    medium: 0,
    medium_dark: 0,
    dark: 0,
  };
  let unleveledCount = 0;
  let firstRoast: string | null = null;
  const anchorYearSet = new Set<number>();
  const byRoaster = new Map<number | null, RoasterBar>();
  const originCounts = new Map<number, number>();
  const openedById = new Map<
    number,
    { id: number; roast_date: string | null; opened_on: string; emptied_on: string | null; freezes: FreezePeriod[] }
  >();

  for (const bag of bags) {
    stateCounts[bag.state] += 1;

    if (bag.roast_level === null || bag.roast_level === "") {
      unleveledCount += 1;
    } else if (Object.hasOwn(roastLevelCounts, bag.roast_level)) {
      roastLevelCounts[bag.roast_level] += 1;
    }

    const hasRoastDate = bag.roast_date !== null && ISO_DATE_PREFIX.test(bag.roast_date);
    if (hasRoastDate && (firstRoast === null || bag.roast_date! < firstRoast)) {
      firstRoast = bag.roast_date;
    }

    const anchor = hasRoastDate
      ? bag.roast_date
      : bag.created_at !== null && ISO_DATE_PREFIX.test(bag.created_at)
        ? bag.created_at
        : null;
    if (anchor) {
      const year = Number(anchor.slice(0, 4));
      if (Number.isFinite(year) && year > 0) anchorYearSet.add(year);
    }

    let bar = byRoaster.get(bag.roaster_id);
    if (!bar) {
      bar = {
        id: bag.roaster_id,
        name: bag.roaster_id !== null ? (roasterById.get(bag.roaster_id) ?? "No roaster") : "No roaster",
        counts: emptyCounts(),
        total: 0,
      };
      byRoaster.set(bag.roaster_id, bar);
    }
    bar.counts[bag.state] += 1;
    bar.total += 1;

    if (bag.origin_id !== null && originById.has(bag.origin_id)) {
      originCounts.set(bag.origin_id, (originCounts.get(bag.origin_id) ?? 0) + 1);
    }

    if (bag.opened_on !== null) {
      openedById.set(bag.id, {
        id: bag.id,
        roast_date: bag.roast_date,
        opened_on: bag.opened_on,
        emptied_on: bag.emptied_on,
        freezes: [],
      });
    }
  }

  for (const row of freezesRes.results as unknown as StatsFreezeRow[]) {
    const entry = openedById.get(row.bag_id);
    if (entry) {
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

  const origins: NamedCount[] = [...originCounts.entries()]
    .map(([id, count]) => ({ id, name: originById.get(id)!, bags: count }))
    .sort((a, b) => b.bags - a.bags || compareNoCase(a.name, b.name));
  const { regions, producers } = buildRegionsAndProducers(bags, originById);
  const { processes, varieties, families, unclassifiedNotes, processingBagCount } = parseTagStatRows(
    tagsRes.results as unknown as TagStatRow[],
  );

  const roasters = [...byRoaster.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const anchorYears = [...anchorYearSet].sort((a, b) => b - a);

  return {
    settings,
    stats: { origins, regions, producers, processes, varieties, families, unclassifiedNotes },
    roasters,
    totalBags: bags.length,
    stateCounts,
    roastLevelCounts,
    unleveledCount,
    processingBagCount,
    opening: { rest, finish },
    firstRoast,
    anchorYears,
  };
}

export async function getStatsPage(db: D1Database, userId: number, today: string): Promise<StatsPageData> {
  return buildStatsPage(await db.batch(statsPageStatements(db, userId)), today);
}
