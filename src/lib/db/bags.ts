import { bagTitle, hasBagIdentity, type BagTitleFields } from "../../shared/bag-title";
import { compareBaseText } from "../../shared/text-values";
import { daysOpen, restAtOpen, restDays, type BagState, type FreezeMode } from "../../shared/rest";
import { restStatus, type RestStatus, type RoastLevel } from "../../shared/rest-window";
import { noteFamily } from "../../shared/note-families";
import { findRoaster } from "../../shared/roaster-catalog";
import { REST_KEYS, parseSettingsAndRest } from "./rest";
import type { BagCreate, BagFilters, BagUpdate, CaffeineLevel, Family, TagKind } from "../../shared/schemas";
import { familySql } from "./family";
import { onHandStateSql } from "./states";
import { badRequest, conflict, notFound } from "./errors";
import { buildOrderStatements, prepareOrder, prepareOrderCheck } from "./pricing";

export interface Named {
  id: number;
  name: string;
}

export interface TagRef extends Named {
  family: Family | null;
}

export interface Freeze {
  mode?: FreezeMode;
  id: number;
  started_on: string;
  ended_on: string | null;
  state_before: "sealed" | "open";
}

export interface Bag {
  id: number;
  name: string;
  state: BagState;
  caffeine: CaffeineLevel;
  decaf_method: string | null;
  low_caf_reason: string | null;
  product_url: string | null;
  image_key: string | null;
  roaster: Named | null;
  origin: Named | null;
  region: string | null;
  producer: string | null;
  farm: string | null;
  amount_g: number;
  roast_date: string | null;
  roast_level: RoastLevel | null;
  agtron: number | null;
  /** This bag's own rest days, overriding the roaster's minimum. */
  rest_days: number | null;
  roaster_rest_days: number | null;
  rest: RestStatus | null;
  opened_on: string | null;
  emptied_on: string | null;
  processing: TagRef[];
  varietals: TagRef[];
  /** In the order they were entered, unlike the other tags, which are alphabetical. */
  tasting_notes: TagRef[];
  freezes: Freeze[];
  days_frozen: number;
  days_rested: number | null;
  /** Days rested on the day it was opened, or null without both dates. */
  rest_at_open: number | null;
  /** Days in use from opening to emptying (or today), minus whole-bag freezes. */
  days_open: number | null;
  /** The order this bag was paid through; its cost is a share of the order (src/lib/db/pricing.ts). */
  order_id: number | null;
  /** The bag's own line price within its order, if it had one. */
  item_cents: number | null;
  created_at: string;
  updated_at: string;
}

interface BagRow {
  id: number;
  name: string;
  state: BagState;
  caffeine: CaffeineLevel;
  decaf_method: string | null;
  low_caf_reason: string | null;
  product_url: string | null;
  image_key: string | null;
  region: string | null;
  producer: string | null;
  farm: string | null;
  amount_g: number;
  roast_date: string | null;
  roast_level: RoastLevel | null;
  agtron: number | null;
  rest_days: number | null;
  opened_on: string | null;
  emptied_on: string | null;
  order_id: number | null;
  item_cents: number | null;
  created_at: string;
  updated_at: string;
  roaster_id: number | null;
  roaster_name: string | null;
  roaster_rest_days: number | null;
  origin_id: number | null;
  origin_name: string | null;
}

interface TagRow extends TagRef {
  bag_id: number;
  kind: TagKind;
}

interface FreezeRow extends Freeze {
  bag_id: number;
}

const TAG_FIELDS = { processing: "processing", varietal: "varietals", tasting_note: "tasting_notes" } as const;
const LOOKUPS = { roaster: "roasters", origin: "origins" } as const;
type LookupField = keyof typeof LOOKUPS;

interface Where {
  sql: string;
  params: unknown[];
}

function bagWhere(userId: number, filters: Omit<BagFilters, "today"> & { id?: number }): Where {
  const clauses = ["b.user_id = ?"];
  const params: unknown[] = [userId];
  if (filters.id !== undefined) {
    clauses.push("b.id = ?");
    params.push(filters.id);
  }
  if (filters.state) {
    clauses.push("b.state = ?");
    params.push(filters.state);
  }
  if (filters.caffeine) {
    clauses.push("b.caffeine = ?");
    params.push(filters.caffeine);
  }
  if (filters.roaster !== undefined) {
    clauses.push("b.roaster_id = ?");
    params.push(filters.roaster);
  }
  if (filters.tag !== undefined) {
    clauses.push("EXISTS (SELECT 1 FROM bag_tags x WHERE x.bag_id = b.id AND x.tag_id = ?)");
    params.push(filters.tag);
  }
  return { sql: `WHERE ${clauses.join(" AND ")}`, params };
}

const named = (id: number | null, name: string | null): Named | null =>
  id === null || name === null ? null : { id, name };

export type BagSort = "daysRested" | "roastDate" | "none";

export interface LoadCollectionOptions {
  sort?: BagSort;
}

type BagConfig = ReturnType<typeof parseSettingsAndRest>;

function bagReadStatements(db: D1Database, userId: number, where: Where, bagsOnly = false, config?: BagConfig): D1PreparedStatement[] {
  const ids = `SELECT b.id FROM bags b ${where.sql}`;
  return [
    db
      .prepare(
        `SELECT b.id, b.name, b.state, b.caffeine, b.decaf_method, b.low_caf_reason, b.product_url, b.image_key, b.region, b.producer, b.farm, b.amount_g, b.roast_date, b.roast_level, b.agtron, b.rest_days, b.opened_on, b.emptied_on, b.order_id, b.item_cents, b.created_at, b.updated_at,
                b.roaster_id, r.name AS roaster_name, r.rest_min_days AS roaster_rest_days, b.origin_id, o.name AS origin_name
           FROM bags b
           LEFT JOIN roasters r ON r.id = b.roaster_id
           LEFT JOIN origins o ON o.id = b.origin_id
           ${where.sql}`,
      )
      .bind(...where.params),
    db
      .prepare(
        `SELECT bt.bag_id, t.id, t.kind, t.name, ${familySql("t.family", "t.name")} AS family
           FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id
          WHERE bt.bag_id IN (${ids})
          ORDER BY bt.position IS NULL, bt.position, t.name COLLATE NOCASE`,
      )
      .bind(...where.params),
    db
      .prepare(
        `SELECT id, bag_id, started_on, ended_on, state_before, mode FROM freezes
          WHERE bag_id IN (${ids}) ORDER BY started_on, id`,
      )
      .bind(...where.params),
    ...(config ? [] : [db.prepare(bagsOnly
      ? `SELECT key, value FROM settings WHERE user_id = ? AND key IN ('${REST_KEYS.windows}', '${REST_KEYS.decaf}', '${REST_KEYS.enabled}', 'agtron_enabled', 'coffee_name_enabled')`
      : "SELECT key, value FROM settings WHERE user_id = ?").bind(userId)]),
  ];
}

function hydrateBags(results: D1Result[], today: string, sort: BagSort = "daysRested", config?: BagConfig) {
  const [bagRows, tagRows, freezeRows, settingRows] = results;
  const { settings, rest: restConfig } = config ?? parseSettingsAndRest(settingRows.results as unknown as { key: string; value: string }[]);
  const { agtron_enabled: agtronOn, coffee_name_enabled: coffeeNameOn } = settings;

  const tagsByBag = Map.groupBy(tagRows.results as unknown as TagRow[], (t) => t.bag_id);
  const freezesByBag = Map.groupBy(freezeRows.results as unknown as FreezeRow[], (f) => f.bag_id);

  const bags = (bagRows.results as unknown as BagRow[]).map((row): Bag => {
    const tags = tagsByBag.get(row.id) ?? [];
    const freezes = (freezesByBag.get(row.id) ?? []).map(({ id, started_on, ended_on, state_before, mode }) => ({
      mode,
      id,
      started_on,
      ended_on,
      state_before,
    }));
    const byKind = (kind: TagKind) =>
      tags.filter((t) => t.kind === kind).map(({ id, name, family }) => ({ id, name, family }));
    const rest = restDays({ state: row.state, roast_date: row.roast_date, freezes }, today);
    return {
      id: row.id,
      name: row.name,
      state: row.state,
      caffeine: row.caffeine,
      decaf_method: row.decaf_method,
      low_caf_reason: row.low_caf_reason,
      product_url: row.product_url,
      image_key: row.image_key,
      roaster: named(row.roaster_id, row.roaster_name),
      origin: named(row.origin_id, row.origin_name),
      region: row.region,
      producer: row.producer,
      farm: row.farm,
      amount_g: row.amount_g,
      roast_date: row.roast_date,
      roast_level: row.roast_level,
      agtron: row.agtron,
      rest_days: row.rest_days,
      roaster_rest_days: row.roaster_rest_days,
      rest: restStatus({ ...row, agtron: agtronOn ? row.agtron : null, state: row.state, days_rested: rest.days_rested }, restConfig),
      opened_on: row.opened_on,
      emptied_on: row.emptied_on,
      processing: byKind("processing"),
      varietals: byKind("varietal"),
      tasting_notes: byKind("tasting_note"),
      freezes,
      ...rest,
      rest_at_open: restAtOpen({ ...row, freezes }, today),
      days_open: daysOpen({ ...row, freezes }, today),
      order_id: row.order_id,
      item_cents: row.item_cents,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  });

  if (sort === "roastDate") {
    return { bags: sortByRoastDate(bags, coffeeNameOn), settings, restConfig };
  }
  if (sort === "daysRested" && bags.length > 1) {
    const keyed = bags.map((bag) => ({ bag, title: bagTitle(bag, coffeeNameOn) }));
    keyed.sort(
      (a, b) =>
        (b.bag.days_rested ?? -Infinity) - (a.bag.days_rested ?? -Infinity) ||
        compareBaseText(a.title, b.title) ||
        a.bag.id - b.bag.id,
    );
    return { bags: keyed.map((entry) => entry.bag), settings, restConfig };
  }
  return { bags, settings, restConfig };
}

function hydrateSingleBag(results: D1Result[], today: string): Bag {
  const { bags: [bag] } = hydrateBags(results, today, "none");
  if (!bag) throw notFound("Bag");
  return bag;
}

async function queryBags(db: D1Database, userId: number, where: Where, today: string, bagsOnly = false, sort: BagSort = "daysRested", config?: BagConfig) {
  const results = await db.batch(bagReadStatements(db, userId, where, bagsOnly, config));
  return hydrateBags(results, today, sort, config);
}

export function compareByRoastDate(
  a: Pick<Bag, "roast_date" | "name" | "id"> & BagTitleFields,
  b: Pick<Bag, "roast_date" | "name" | "id"> & BagTitleFields,
  coffeeNameEnabled = true,
): number {
  return (
    (b.roast_date ?? "").localeCompare(a.roast_date ?? "") ||
    compareBaseText(bagTitle(a, coffeeNameEnabled), bagTitle(b, coffeeNameEnabled)) ||
    a.id - b.id
  );
}

export function sortByRoastDate<T extends Pick<Bag, "roast_date" | "name" | "id"> & BagTitleFields>(
  bags: readonly T[],
  coffeeNameEnabled = true,
): T[] {
  if (bags.length <= 1) return [...bags];
  const keyed = bags.map((bag) => ({
    bag,
    roastDate: bag.roast_date ?? "",
    title: bagTitle(bag, coffeeNameEnabled),
  }));
  keyed.sort(
    (a, b) =>
      b.roastDate.localeCompare(a.roastDate) ||
      compareBaseText(a.title, b.title) ||
      a.bag.id - b.bag.id,
  );
  return keyed.map((entry) => entry.bag);
}

export function loadCollection(
  db: D1Database,
  userId: number,
  today: string,
  scope: "all" | "onHand" | "active" | { id: number },
  options: LoadCollectionOptions = {},
) {
  const sort = options.sort ?? "daysRested";
  if (typeof scope === "object") return queryBags(db, userId, bagWhere(userId, scope), today, false, sort);
  const where = bagWhere(userId, {});
  if (scope === "onHand") where.sql += ` AND ${onHandStateSql("b.state")}`;
  else if (scope === "active") where.sql += " AND b.state IN ('sealed', 'open')";
  return queryBags(db, userId, where, today, false, sort);
}

export interface LastRoastDateOptions {
  /** Prefer the most recently added dated bag in this order before falling back globally. */
  orderId?: number | null;
  /** Ignore global fallback bags roasted before this ISO date (YYYY-MM-DD). */
  since?: string | null;
}

export async function lastRoastDate(db: D1Database, userId: number, options: LastRoastDateOptions = {}): Promise<string | null> {
  const latest = db.prepare("SELECT roast_date FROM bags WHERE user_id = ? AND roast_date IS NOT NULL ORDER BY id DESC LIMIT 1").bind(userId);
  const statements =
    options.orderId != null
      ? [
          db
            .prepare("SELECT roast_date FROM bags WHERE user_id = ? AND order_id = ? AND roast_date IS NOT NULL ORDER BY id DESC LIMIT 1")
            .bind(userId, options.orderId),
          latest,
        ]
      : [latest];
  const results = await db.batch<{ roast_date: string }>(statements);
  const inOrder = results.length > 1 ? results[0].results[0] : undefined;
  if (inOrder?.roast_date) return inOrder.roast_date;
  const row = results[results.length - 1].results[0];
  if (!row?.roast_date) return null;
  if (options.since && row.roast_date < options.since) return null;
  return row.roast_date;
}

const ISO_DATE_GLOB = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*";

function anchorYearWhere(userId: number, year: number): Where {
  const yearStart = `${String(year).padStart(4, "0")}-01-01`;
  const nextYearStart = `${String(year + 1).padStart(4, "0")}-01-01`;
  return {
    sql: `WHERE b.user_id = ? AND (
      (b.roast_date GLOB '${ISO_DATE_GLOB}' AND b.roast_date >= ? AND b.roast_date < ?)
      OR ((b.roast_date IS NULL OR NOT b.roast_date GLOB '${ISO_DATE_GLOB}') AND b.created_at GLOB '${ISO_DATE_GLOB}' AND b.created_at >= ? AND b.created_at < ?)
    )`,
    params: [userId, yearStart, nextYearStart, yearStart, nextYearStart],
  };
}

export async function listBags(db: D1Database, userId: number, filters: Omit<BagFilters, "today">, today: string): Promise<Bag[]> {
  return (await queryBags(db, userId, bagWhere(userId, filters), today, true)).bags;
}

export async function listBagsByAnchorYear(db: D1Database, userId: number, year: number, today: string, config?: BagConfig): Promise<Bag[]> {
  return (await queryBags(db, userId, anchorYearWhere(userId, year), today, true, "daysRested", config)).bags;
}

export async function listBagAnchorYears(db: D1Database, userId: number): Promise<number[]> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT CASE
         WHEN roast_date GLOB '${ISO_DATE_GLOB}' THEN substr(roast_date, 1, 4)
         WHEN created_at GLOB '${ISO_DATE_GLOB}' THEN substr(created_at, 1, 4)
       END AS year
       FROM bags
       WHERE user_id = ?`,
    )
    .bind(userId)
    .all<{ year: string | null }>();
  const years: number[] = [];
  for (const row of results) {
    if (!row.year) continue;
    const y = Number(row.year);
    if (Number.isFinite(y)) years.push(y);
  }
  return years.sort((a, b) => b - a);
}

export async function getBag(db: D1Database, userId: number, id: number, today: string): Promise<Bag> {
  const { bags: [bag] } = await queryBags(db, userId, bagWhere(userId, { id }), today, true);
  if (!bag) throw notFound("Bag");
  return bag;
}

const FUTURE_ROAST = "The roast date can't be in the future.";

const lookupId = (field: LookupField) => `(SELECT id FROM ${LOOKUPS[field]} WHERE user_id = ? AND name = ?)`;

function upsertLookups(db: D1Database, userId: number, values: Partial<Record<LookupField, string | null | undefined>>): D1PreparedStatement[] {
  return (Object.keys(LOOKUPS) as LookupField[])
    .filter((field) => values[field])
    .map((field) =>
      field === "roaster"
        ? db
            .prepare("INSERT INTO roasters (user_id, name, rest_min_days) VALUES (?, ?, ?) ON CONFLICT (user_id, name) DO NOTHING")
            .bind(userId, values.roaster, findRoaster(values.roaster)?.rest_days ?? null)
        : db.prepare(`INSERT INTO ${LOOKUPS[field]} (user_id, name) VALUES (?, ?) ON CONFLICT (user_id, name) DO NOTHING`).bind(userId, values[field]),
    );
}

function linkTags(db: D1Database, userId: number, bagIdSql: string, bagIdParams: unknown[], kind: TagKind, names: string[]) {
  return names.flatMap((name, i) => [
    // Only a new note gets a family. One that exists keeps its own, or none.
    db.prepare("INSERT INTO tags (user_id, kind, name, family) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, kind, name) DO NOTHING").bind(userId, kind, name, kind === "tasting_note" ? noteFamily(name) : null),
    db
      .prepare(`INSERT OR IGNORE INTO bag_tags (user_id, bag_id, tag_id, position) SELECT ?, ${bagIdSql}, id, ? FROM tags WHERE user_id = ? AND kind = ? AND name = ?`)
      .bind(userId, ...bagIdParams, kind === "tasting_note" ? i : null, userId, kind, name),
  ]);
}

export async function createBag(db: D1Database, userId: number, input: Omit<BagCreate, "today">, today: string): Promise<Bag> {
  if (input.frozen && input.state === "empty") throw badRequest("Empty bags can't be frozen.");
  if (input.roast_date && input.roast_date > today) throw badRequest(FUTURE_ROAST);
  const newestBag = "(SELECT max(id) FROM bags)";
  const lookups = upsertLookups(db, userId, input);
  const decafMethod = input.caffeine === "regular" ? null : input.decaf_method;
  const lowCafReason = input.caffeine === "low_caf" ? input.low_caf_reason : null;
  const order = (await prepareOrder(db, userId, input.order)) ?? { statements: [], idSql: "?", params: [null] };
  const before = [...lookups, ...order.statements];
  const statements = [
    ...before,
    db
      .prepare(
        `INSERT INTO bags (user_id, name, state, caffeine, decaf_method, low_caf_reason, product_url, roaster_id, origin_id, region, producer, farm, amount_g, roast_date, roast_level, agtron, rest_days, opened_on, item_cents, order_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ${lookupId("roaster")}, ${lookupId("origin")}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${order.idSql})`,
      )
      .bind(
        userId,
        input.name,
        input.frozen ? "frozen" : input.state,
        input.caffeine,
        decafMethod,
        lowCafReason,
        input.product_url,
        userId,
        input.roaster,
        userId,
        input.origin,
        input.region,
        input.producer,
        input.farm,
        input.amount_g,
        input.roast_date,
        input.roast_level,
        input.agtron,
        input.rest_days,
        // A bag added as Open was opened today. One added as Empty is a record of the past, so its dates are unknown.
        input.state === "open" ? today : null,
        input.item_cents ?? null,
        ...order.params,
      ),
    ...(input.frozen
      ? [db.prepare(`INSERT INTO freezes (user_id, bag_id, started_on, state_before) VALUES (?, ${newestBag}, ?, ?)`).bind(userId, today, input.state)]
      : []),
    ...(Object.keys(TAG_FIELDS) as TagKind[]).flatMap((kind) =>
      linkTags(db, userId, newestBag, [], kind, input[TAG_FIELDS[kind]]),
    ),
  ];
  const results = await db.batch(statements);
  const id = results[before.length].meta.last_row_id;
  return getBag(db, userId, id, today);
}

export interface LifecycleDates {
  opened_on: string | null;
  emptied_on: string | null;
}

export interface LifecycleRow extends LifecycleDates {
  state: BagState;
  roast_date: string | null;
  doses_since?: string | null;
  first_freeze?: string | null;
  open_freeze_started_on?: string | null;
  /** The state a frozen bag returns to on thaw; null unless frozen. */
  frozen_from: "sealed" | "open" | null;
}

function currentRowStatement(db: D1Database, userId: number, id: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT state, roast_date, opened_on, emptied_on,
              (SELECT state_before FROM freezes WHERE bag_id = bags.id AND ended_on IS NULL) AS frozen_from,
              (SELECT started_on FROM freezes WHERE bag_id = bags.id AND ended_on IS NULL) AS open_freeze_started_on,
              (SELECT started_on FROM freezes WHERE bag_id = bags.id AND ended_on IS NULL AND mode = 'doses') AS doses_since,
              (SELECT min(started_on) FROM freezes WHERE bag_id = bags.id) AS first_freeze
         FROM bags WHERE user_id = ? AND id = ?`,
    )
    .bind(userId, id);
}

async function currentRow(db: D1Database, userId: number, id: number): Promise<LifecycleRow> {
  const row = await currentRowStatement(db, userId, id).first<LifecycleRow>();
  if (!row) throw notFound("Bag");
  return row;
}

/**
 * Works out opened_on and emptied_on after a patch. A state change stamps or clears the dates
 * (opening stamps opened_on, emptying stamps emptied_on, going back to Sealed clears both,
 * reopening clears emptied_on), and dates given in the patch win over the stamps.
 */
export function lifecycleDates(
  before: LifecycleRow,
  patch: Pick<BagPatch, "state" | "roast_date" | "opened_on" | "emptied_on">,
  today: string,
): LifecycleDates {
  let { opened_on, emptied_on } = before;
  const target = patch.state ?? before.state;
  const effective = target !== "frozen" ? target : before.state === "frozen" ? (before.frozen_from ?? "sealed") : before.state;
  if (target !== before.state) {
    if (target === "sealed") {
      opened_on = null;
      emptied_on = null;
    } else if (target === "open") {
      if (before.state === "sealed" || !opened_on) opened_on = today;
      emptied_on = null;
    } else if (target === "empty") {
      emptied_on = today;
    }
  }
  if (patch.opened_on !== undefined) opened_on = patch.opened_on;
  if (patch.emptied_on !== undefined) emptied_on = patch.emptied_on;

  if (patch.roast_date && patch.roast_date !== before.roast_date && patch.roast_date > today) throw badRequest(FUTURE_ROAST);
  const roast = patch.roast_date !== undefined ? patch.roast_date : before.roast_date;
  if ((opened_on && opened_on > today) || (emptied_on && emptied_on > today)) throw badRequest("Dates can't be in the future.");
  if (opened_on && effective === "sealed") throw badRequest("A sealed bag hasn't been opened yet.");
  if (emptied_on && effective !== "empty") throw badRequest("Only empty bags have an emptied date.");
  if (opened_on && roast && opened_on < roast) throw badRequest("The opened date is before the roast date.");
  if (opened_on && emptied_on && emptied_on < opened_on) throw badRequest("The emptied date is before the opened date.");
  return { opened_on, emptied_on };
}

export type BagPatch = Partial<Omit<BagUpdate, "id" | "today">> & { id: number };

/** The bag after the update, with its state and dates from before so the change can be undone. */
export type UpdatedBag = Bag & { previous: LifecycleDates & { state: BagState; doses?: boolean } };

interface UpdatePreReadRow extends LifecycleRow {
  product_url: string | null;
  image_key: string | null;
  name?: string;
  region?: string | null;
  producer?: string | null;
  farm?: string | null;
  roaster_name?: string | null;
  origin_name?: string | null;
}

export interface UpdatedBagWithMeta {
  bag: UpdatedBag;
  before: { product_url: string | null; image_key: string | null };
}

const IDENTITY_FIELDS = ["name", "origin", "roaster", "region", "producer", "farm", "processing", "varietals"] as const;

async function updateBagCore(
  db: D1Database,
  userId: number,
  input: BagPatch,
  today: string,
  options?: { enforceCoffeeName?: boolean },
): Promise<UpdatedBagWithMeta> {
  const needsCoffeeNameCheck = Boolean(options?.enforceCoffeeName && input.name !== undefined && !input.name.trim());
  const needsIdentityCheck = IDENTITY_FIELDS.some((field) => input[field] !== undefined) && !hasBagIdentity(input);
  const needsIdentityTags = needsIdentityCheck && (input.processing === undefined || input.varietals === undefined);
  const orderCheck = prepareOrderCheck(db, userId, input.order);

  const bagPreReadStmt = needsIdentityCheck
    ? db
        .prepare(
          `SELECT b.state, b.roast_date, b.opened_on, b.emptied_on, b.product_url, b.image_key,
                  b.name, b.region, b.producer, b.farm, r.name AS roaster_name, o.name AS origin_name,
                  (SELECT state_before FROM freezes WHERE bag_id = b.id AND ended_on IS NULL) AS frozen_from,
                  (SELECT started_on FROM freezes WHERE bag_id = b.id AND ended_on IS NULL AND mode = 'doses') AS doses_since,
                  (SELECT min(started_on) FROM freezes WHERE bag_id = b.id) AS first_freeze
             FROM bags b
             LEFT JOIN roasters r ON r.id = b.roaster_id
             LEFT JOIN origins o ON o.id = b.origin_id
            WHERE b.user_id = ? AND b.id = ?`,
        )
        .bind(userId, input.id)
    : db
        .prepare(
          `SELECT state, roast_date, opened_on, emptied_on, product_url, image_key,
                  (SELECT state_before FROM freezes WHERE bag_id = bags.id AND ended_on IS NULL) AS frozen_from,
                  (SELECT started_on FROM freezes WHERE bag_id = bags.id AND ended_on IS NULL AND mode = 'doses') AS doses_since,
                  (SELECT min(started_on) FROM freezes WHERE bag_id = bags.id) AS first_freeze
             FROM bags WHERE user_id = ? AND id = ?`,
        )
        .bind(userId, input.id);

  const preReadStatements: D1PreparedStatement[] = [bagPreReadStmt];
  const coffeeNameIdx = needsCoffeeNameCheck ? preReadStatements.push(
    db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'coffee_name_enabled'").bind(userId),
  ) - 1 : -1;
  const identityTagsIdx = needsIdentityTags ? preReadStatements.push(
    db
      .prepare(
        `SELECT t.kind, t.name
           FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id
          WHERE bt.user_id = ? AND bt.bag_id = ? AND t.kind IN ('processing', 'varietal')`,
      )
      .bind(userId, input.id),
  ) - 1 : -1;
  const orderCheckIdx = orderCheck ? preReadStatements.push(orderCheck.statement) - 1 : -1;

  const preReadResults = await db.batch(preReadStatements);

  if (coffeeNameIdx !== -1) {
    const settingRow = preReadResults[coffeeNameIdx].results[0] as { value?: string } | undefined;
    if ((settingRow?.value ?? "1") === "1") throw badRequest("Give the bag a name.");
  }

  const before = preReadResults[0].results[0] as unknown as UpdatePreReadRow | undefined;
  if (!before) throw notFound("Bag");
  const state = before.state;
  if (input.state && input.state !== state && state === "frozen") {
    throw conflict("Thaw this bag before changing its state.");
  }
  const dates = lifecycleDates(before, input, today);
  if (input.roast_date && input.roast_date !== before.roast_date && before.first_freeze && input.roast_date > before.first_freeze) {
    throw badRequest("The roast date is after this bag was first frozen.");
  }

  if (needsIdentityCheck) {
    const existingTags = (identityTagsIdx !== -1 ? preReadResults[identityTagsIdx].results : []) as unknown as {
      kind: TagKind;
      name: string;
    }[];
    const merged: BagTitleFields = {
      name: input.name !== undefined ? input.name : before.name,
      origin: input.origin !== undefined ? input.origin : before.origin_name,
      roaster: input.roaster !== undefined ? input.roaster : before.roaster_name,
      region: input.region !== undefined ? input.region : before.region,
      producer: input.producer !== undefined ? input.producer : before.producer,
      farm: input.farm !== undefined ? input.farm : before.farm,
      processing:
        input.processing !== undefined
          ? input.processing
          : existingTags.filter((t) => t.kind === "processing").map((t) => t.name),
      varietals:
        input.varietals !== undefined
          ? input.varietals
          : existingTags.filter((t) => t.kind === "varietal").map((t) => t.name),
    };
    if (!hasBagIdentity(merged)) {
      throw badRequest("Add a name, origin, process, variety, or roaster to identify this bag.");
    }
  }

  if (orderCheck && orderCheckIdx !== -1 && !preReadResults[orderCheckIdx].results[0]) {
    throw notFound(orderCheck.missingLabel);
  }

  const sets: string[] = ["updated_at = datetime('now')"];
  const params: unknown[] = [];
  const set = (column: string, value: unknown) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };
  if (input.name !== undefined) set("name", input.name);
  if (input.state !== undefined) set("state", input.state);
  if (input.caffeine !== undefined) set("caffeine", input.caffeine);
  if (input.caffeine === "regular") {
    set("decaf_method", null);
    set("low_caf_reason", null);
  } else {
    if (input.decaf_method !== undefined) set("decaf_method", input.decaf_method);
    if (input.caffeine === "decaf") set("low_caf_reason", null);
    else if (input.low_caf_reason !== undefined) set("low_caf_reason", input.low_caf_reason);
  }
  if (input.product_url !== undefined) set("product_url", input.product_url);
  if (input.region !== undefined) set("region", input.region);
  if (input.producer !== undefined) set("producer", input.producer);
  if (input.farm !== undefined) set("farm", input.farm);
  if (input.amount_g !== undefined) set("amount_g", input.amount_g);
  if (input.roast_date !== undefined) set("roast_date", input.roast_date);
  if (input.roast_level !== undefined) set("roast_level", input.roast_level);
  if (input.agtron !== undefined) set("agtron", input.agtron);
  if (input.rest_days !== undefined) set("rest_days", input.rest_days);
  if (input.item_cents !== undefined) set("item_cents", input.item_cents);
  const order = buildOrderStatements(db, userId, input.order);
  if (order) {
    sets.push(`order_id = ${order.idSql}`);
    params.push(...order.params);
  }
  if (dates.opened_on !== before.opened_on) set("opened_on", dates.opened_on);
  if (dates.emptied_on !== before.emptied_on) set("emptied_on", dates.emptied_on);
  for (const field of Object.keys(LOOKUPS) as LookupField[]) {
    if (input[field] === undefined) continue;
    sets.push(`${field}_id = ${lookupId(field)}`);
    params.push(userId, input[field]);
  }

  const statements = [
    ...upsertLookups(db, userId, input),
    ...(order?.statements ?? []),
    db.prepare(`UPDATE bags SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`).bind(...params, userId, input.id),
  ];
  if (before.doses_since) {
    if (dates.opened_on && dates.opened_on > before.doses_since) throw badRequest("The doses were frozen before that opening date.");
    if (input.state && input.state !== "open") {
      statements.push(endFreeze(db, userId, input.id, before.doses_since, dates.emptied_on ?? today));
    }
  }
  for (const kind of Object.keys(TAG_FIELDS) as TagKind[]) {
    const names = input[TAG_FIELDS[kind]];
    if (names === undefined) continue;
    statements.push(
      db
        .prepare("DELETE FROM bag_tags WHERE user_id = ? AND bag_id = ? AND tag_id IN (SELECT id FROM tags WHERE kind = ?)")
        .bind(userId, input.id, kind),
      ...linkTags(db, userId, "?", [input.id], kind, names),
    );
  }
  const readStmts = bagReadStatements(db, userId, bagWhere(userId, { id: input.id }), true);
  const results = await db.batch([...statements, ...readStmts]);
  const bag = hydrateSingleBag(results.slice(statements.length), today);
  const previous = { ...(before.doses_since && { doses: true }), state: before.state, opened_on: before.opened_on, emptied_on: before.emptied_on };
  return {
    bag: { ...bag, previous },
    before: { product_url: before.product_url, image_key: before.image_key },
  };
}

export async function updateBag(db: D1Database, userId: number, input: BagPatch, today: string): Promise<UpdatedBag> {
  return (await updateBagCore(db, userId, input, today)).bag;
}

export async function updateBagForAction(db: D1Database, userId: number, input: BagPatch, today: string): Promise<UpdatedBagWithMeta> {
  return updateBagCore(db, userId, input, today, { enforceCoffeeName: true });
}

export async function freezeBag(db: D1Database, userId: number, id: number, today: string, mode: FreezeMode = "bag"): Promise<Bag> {
  const [currentRes, lastRes] = await db.batch([
    currentRowStatement(db, userId, id),
    db
      .prepare("SELECT id, ended_on, state_before, mode FROM freezes WHERE user_id = ? AND bag_id = ? ORDER BY ended_on DESC LIMIT 1")
      .bind(userId, id),
  ]);
  const row = currentRes.results[0] as unknown as LifecycleRow | undefined;
  if (!row) throw notFound("Bag");
  const { state, doses_since, opened_on, roast_date } = row;
  if (doses_since) throw conflict("Thaw the frozen doses first.");
  if (state === "frozen") throw conflict("This bag is already frozen.");
  if (state === "empty") throw conflict("Empty bags can't be frozen.");
  if (mode === "doses") {
    if (state !== "open") throw conflict("Open this bag before freezing doses.");
    if ((opened_on && today < opened_on) || (roast_date && today < roast_date)) {
      throw badRequest("Freeze doses on or after the bag was roasted and opened.");
    }
  }

  const last = lastRes.results[0] as unknown as Freeze | undefined;
  if (last?.ended_on && today < last.ended_on) throw badRequest("That date is before the last thaw.");

  const resume = last && last.ended_on === today && last.state_before === state && last.mode === mode;
  const readStmts = bagReadStatements(db, userId, bagWhere(userId, { id }), true);
  const [, updated, ...bagResults] = await db.batch([
    resume
      ? db.prepare("UPDATE freezes SET ended_on = NULL WHERE user_id = ? AND id = ? AND EXISTS (SELECT 1 FROM bags WHERE id = ? AND state = ?)")
          .bind(userId, last.id, id, state)
      : db.prepare("INSERT INTO freezes (user_id, bag_id, started_on, state_before, mode) SELECT user_id, id, ?, state, ? FROM bags WHERE user_id = ? AND id = ? AND state = ?")
          .bind(today, mode, userId, id, state),
    db.prepare("UPDATE bags SET state = ?, updated_at = datetime('now') WHERE user_id = ? AND id = ? AND state = ?")
      .bind(mode === "doses" ? "open" : "frozen", userId, id, state),
    ...readStmts,
  ]);
  // Sync triggers add to the change count (migrations/0016_sync.sql), so only zero means no match.
  if (updated.meta.changes === 0) throw conflict("This bag changed while freezing. Reload and try again.");
  return hydrateSingleBag(bagResults, today);
}

function endFreeze(db: D1Database, userId: number, id: number, start: string, end: string) {
  if (end < start) throw badRequest("That date is before the freeze started.");
  return start === end
    ? db.prepare("DELETE FROM freezes WHERE user_id = ? AND bag_id = ? AND ended_on IS NULL").bind(userId, id)
    : db.prepare("UPDATE freezes SET ended_on = ? WHERE user_id = ? AND bag_id = ? AND ended_on IS NULL").bind(end, userId, id);
}

export async function thawBag(db: D1Database, userId: number, id: number, today: string): Promise<Bag> {
  const { state, doses_since, frozen_from, open_freeze_started_on } = await currentRow(db, userId, id);
  if (state !== "frozen" && !doses_since) throw conflict("This bag isn't frozen.");
  if (!open_freeze_started_on || !frozen_from) throw conflict("This bag has no open freeze to end.");

  const readStmts = bagReadStatements(db, userId, bagWhere(userId, { id }), true);
  const [updated, , ...bagResults] = await db.batch([
    db.prepare("UPDATE bags SET state = ?, updated_at = datetime('now') WHERE user_id = ? AND id = ? AND state = ?")
      .bind(frozen_from, userId, id, state),
    endFreeze(db, userId, id, open_freeze_started_on, today),
    ...readStmts,
  ]);
  if (updated.meta.changes === 0) throw conflict("This bag changed while thawing. Reload and try again.");
  return hydrateSingleBag(bagResults, today);
}

interface FreezeRecord extends Freeze {
  bag_id: number;
}

interface EditFreezePreReadRow extends FreezeRecord {
  parent_bag_id: number | null;
  roast_date: string | null;
  opened_on: string | null;
  emptied_on: string | null;
}

async function findFreeze(db: D1Database, userId: number, id: number): Promise<FreezeRecord> {
  const row = await db
    .prepare("SELECT id, bag_id, started_on, ended_on, state_before, mode FROM freezes WHERE user_id = ? AND id = ?")
    .bind(userId, id)
    .first<FreezeRecord>();
  if (!row) throw notFound("Freeze");
  return row;
}

export async function editFreeze(
  db: D1Database,
  userId: number,
  input: { id: number; started_on: string; ended_on?: string | null },
  today: string,
): Promise<Bag> {
  const [freezeRes, othersRes] = await db.batch([
    db
      .prepare(
        `SELECT f.id, f.bag_id, f.started_on, f.ended_on, f.state_before, f.mode,
                b.id AS parent_bag_id, b.roast_date, b.opened_on, b.emptied_on
           FROM freezes f
           LEFT JOIN bags b ON b.user_id = f.user_id AND b.id = f.bag_id
          WHERE f.user_id = ? AND f.id = ?`,
      )
      .bind(userId, input.id),
    db
      .prepare(
        `SELECT o.started_on, o.ended_on
           FROM freezes f
           JOIN freezes o ON o.user_id = f.user_id AND o.bag_id = f.bag_id AND o.id != f.id
          WHERE f.user_id = ? AND f.id = ?`,
      )
      .bind(userId, input.id),
  ]);
  const freeze = freezeRes.results[0] as unknown as EditFreezePreReadRow | undefined;
  if (!freeze) throw notFound("Freeze");
  const open = freeze.ended_on === null;
  const ended = input.ended_on ?? null;
  if (open && ended !== null) throw badRequest("Use Thaw to end the current freeze.");
  if (!open && ended === null) throw badRequest("A past freeze needs an end date.");
  if (input.started_on > today || (ended !== null && ended > today)) throw badRequest("Dates can't be in the future.");
  if (ended !== null && ended < input.started_on) throw badRequest("The end date is before the start date.");

  if (freeze.parent_bag_id === null) throw notFound("Bag");
  if (freeze.roast_date && input.started_on < freeze.roast_date && input.started_on !== freeze.started_on) throw badRequest("A freeze can't start before the roast date.");
  if (freeze.mode === "doses") {
    if ((freeze.roast_date && input.started_on < freeze.roast_date) || (freeze.opened_on && input.started_on < freeze.opened_on)) {
      throw badRequest("Freeze doses on or after the bag was roasted and opened.");
    }
    if (ended && freeze.emptied_on && ended > freeze.emptied_on) throw badRequest("The doses must end by the date the bag was emptied.");
  }

  const others = othersRes.results as unknown as { started_on: string; ended_on: string | null }[];
  const end = ended ?? "9999-12-31";
  if (others.some((o) => input.started_on < (o.ended_on ?? "9999-12-31") && o.started_on < end)) {
    throw conflict("Those dates overlap another freeze.");
  }

  const readStmts = bagReadStatements(db, userId, bagWhere(userId, { id: freeze.bag_id }), true);
  const [, ...bagResults] = await db.batch([
    db
      .prepare("UPDATE freezes SET started_on = ?, ended_on = ? WHERE user_id = ? AND id = ?")
      .bind(input.started_on, ended, userId, freeze.id),
    ...readStmts,
  ]);
  return hydrateSingleBag(bagResults, today);
}

export async function deleteFreeze(db: D1Database, userId: number, id: number, today: string): Promise<Bag> {
  const freeze = await findFreeze(db, userId, id);
  if (freeze.ended_on === null) throw conflict("Thaw this bag before removing its current freeze.");
  await db.prepare("DELETE FROM freezes WHERE user_id = ? AND id = ?").bind(userId, id).run();
  return getBag(db, userId, freeze.bag_id, today);
}
