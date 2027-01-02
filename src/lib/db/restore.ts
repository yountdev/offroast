import type { ValidatedBackup } from "../../shared/backup";
import { conflict } from "./errors";
import { formatMoney } from "../../shared/cost";
import { type LevelWindow, ROAST_LEVEL_LABEL, ROAST_LEVELS, type RoastLevel } from "../../shared/rest-window";
import type { PlanDifference, PlanItem, RestoreChoices, RestorePlan } from "../../shared/restore-plan";
import { parseSettingsAndRest, REST_KEYS } from "./rest";

// Roaster, origin, seller, and tag names are NOCASE in D1, which folds ASCII only.
const foldAscii = (s: string | null | undefined) => (s ?? "").replace(/[A-Z]/g, (c) => c.toLowerCase());

/** Only keep an image_key if it belongs to the target user and has no traversal segments. */
export function sanitizeImageKey(key: string | null | undefined, userId: number): string | null {
  if (!key) return null;
  const prefix = `users/${userId}/`;
  if (!key.startsWith(prefix)) return null;
  if (key.includes("..") || key.includes("\\")) return null;
  return key;
}

interface BagIdentity {
  name: string | null;
  roast_date: string | null;
  roaster: string | null;
  origin: string | null;
  amount_g: number;
  tags: { kind: string; name: string }[];
}

const bagKey = (bag: BagIdentity) =>
  JSON.stringify([
    bag.name || "",
    bag.roast_date || "",
    bag.amount_g,
    ...[bag.roaster, bag.origin].map(foldAscii),
    [
      ...new Set(
        bag.tags.filter((t) => t.kind !== "tasting_note").map((t) => JSON.stringify([t.kind, foldAscii(t.name)])),
      ),
    ].sort(),
  ]);

const subscriptionKey = (s: {
  seller_id: number;
  name: string | null;
  bags_per_box: number;
  price_cents: number;
  shipping_cents: number;
  tax_cents: number;
  active: number;
  ended: number;
}) =>
  JSON.stringify([
    s.seller_id,
    foldAscii(s.name),
    s.bags_per_box,
    s.price_cents,
    s.shipping_cents,
    s.tax_cents,
    s.active,
    s.ended,
  ]);

const orderKey = (o: {
  seller_id: number | null;
  subscription_id: number | null;
  ordered_on: string;
  items_cents: number | null;
  shipping_cents: number;
  tax_cents: number;
  discount_cents: number;
  total_cents: number;
  note: string | null;
}) =>
  JSON.stringify([
    o.seller_id,
    o.subscription_id,
    o.ordered_on,
    o.items_cents,
    o.shipping_cents,
    o.tax_cents,
    o.discount_cents,
    o.total_cents,
    foldAscii(o.note),
  ]);

const freezeKey = (f: {
  bag_id: number;
  started_on: string;
  ended_on: string | null;
  state_before: string;
  mode: string;
}) => JSON.stringify([f.bag_id, f.started_on, f.ended_on, f.state_before, f.mode]);

const noteKey = (n: { bag_id: number; body: string; created_at: string | null }) =>
  JSON.stringify([n.bag_id, n.body, n.created_at ?? ""]);

export interface RestoreCounts {
  bags: number;
  roasters: number;
  origins: number;
  tags: number;
  freezes: number;
  notes: number;
  orders: number;
  subscriptions: number;
  sellers: number;
  settings: number;
}

export interface RestoreSummary {
  /** Bags overwritten with the backup's version. */
  updated: number;
  added: RestoreCounts;
  skipped: Omit<RestoreCounts, "settings">;
}

/** Kept under D1's 2 MB limit on a bound value. */
const CHUNK_CHARS = 400_000;

/** Stable fallback for notes in a backup that omit `created_at`, so re-importing the same file doesn't duplicate them. */
const FALLBACK_NOTE_TIME = "1970-01-01T00:00:00.000Z";

const SYNCED_TABLES = [
  "roasters",
  "origins",
  "tags",
  "sellers",
  "subscriptions",
  "orders",
  "bags",
  "bag_tags",
  "freezes",
  "bag_notes",
  "settings",
] as const;

/**
 * Compact SQL expression capturing the account's current state inside a single query/transaction.
 * Combines row counts, latest `changed_at`, max `rowid`, tombstones, trashed bags, and key mutable
 * fields so any concurrent insert, update (even within the same millisecond), or delete changes it.
 */
const ACCOUNT_STAMP_SQL = `json_array(
  ${SYNCED_TABLES.map(
    (t) =>
      `(SELECT json_array(count(*), COALESCE(max(changed_at), ''), COALESCE(max(rowid), 0)) FROM ${t} WHERE user_id = ?1)`,
  ).join(",\n  ")},
  (SELECT json_array(count(*), COALESCE(max(deleted_at), '')) FROM tombstones WHERE user_id = ?1),
  (SELECT json_array(count(*), COALESCE(max(id), 0), COALESCE(max(deleted_at), '')) FROM deleted_bags WHERE user_id = ?1),
  (SELECT COALESCE(group_concat(row_sig, '|'), '') FROM (
    SELECT id || ':' || state || ':' || COALESCE(opened_on, '') || ':' || COALESCE(emptied_on, '') || ':' ||
           COALESCE(caffeine, '') || ':' || COALESCE(decaf_method, '') || ':' || COALESCE(low_caf_reason, '') || ':' ||
           COALESCE(roast_level, '') || ':' || COALESCE(agtron, '') || ':' || COALESCE(rest_days, '') || ':' ||
           COALESCE(item_cents, '') || ':' || COALESCE(product_url, '') || ':' || COALESCE(image_key, '') || ':' ||
           COALESCE(region, '') || ':' || COALESCE(producer, '') || ':' || COALESCE(farm, '') || ':' ||
           COALESCE(order_id, '') || ':' || amount_g || ':' || name || ':' || COALESCE(roast_date, '') AS row_sig
      FROM bags WHERE user_id = ?1 ORDER BY id
  )),
  (SELECT COALESCE(group_concat(row_sig, '|'), '') FROM (
    SELECT id || ':' || bag_id || ':' || started_on || ':' || COALESCE(ended_on, '') || ':' || state_before || ':' || mode AS row_sig
      FROM freezes WHERE user_id = ?1 ORDER BY id
  )),
  (SELECT COALESCE(group_concat(row_sig, '|'), '') FROM (
    SELECT key || '=' || value AS row_sig FROM settings WHERE user_id = ?1 ORDER BY key
  ))
)`;

/** True if changing a bag to `state` would leave its existing open freeze invalid when freeze history isn't in the backup. */
function freezeStateConflict(state: string, activeFreeze: ExistingFreeze | undefined): boolean {
  if (state === "frozen") return activeFreeze?.mode !== "bag";
  if (state === "open") return activeFreeze !== undefined && activeFreeze.mode !== "doses";
  return activeFreeze !== undefined;
}

function buildSettingsEntries(backup: ValidatedBackup): { key: string; value: string }[] {
  const entries: { key: string; value: string }[] = [];
  if (backup.settings) {
    for (const [key, value] of Object.entries(backup.settings)) {
      if (value === undefined) continue;
      entries.push({ key, value: typeof value === "boolean" ? (value ? "1" : "0") : String(value) });
    }
  }
  if (backup.rest) {
    if (backup.rest.enabled !== undefined) {
      entries.push({ key: REST_KEYS.enabled, value: backup.rest.enabled ? "1" : "0" });
    }
    if (backup.rest.windows !== undefined) {
      entries.push({ key: REST_KEYS.windows, value: JSON.stringify(backup.rest.windows) });
    }
    if (backup.rest.decaf !== undefined) {
      entries.push({ key: REST_KEYS.decaf, value: JSON.stringify(backup.rest.decaf) });
    }
  }
  return entries;
}

type Row = Record<string, string | number | null>;
type Named = { id: number; name: string; kind?: string };

/** One INSERT per chunk of rows, each column read from the row's JSON. */
function chunkJson(rows: Row[]): string[] {
  const chunks: string[][] = [[]];
  let size = 0;
  for (const row of rows) {
    const json = JSON.stringify(row);
    if (size + json.length > CHUNK_CHARS && size > 0) {
      chunks.push([]);
      size = 0;
    }
    chunks[chunks.length - 1].push(json);
    size += json.length;
  }
  return chunks.map((chunk) => `[${chunk.join(",")}]`);
}

function inserts(db: D1Database, userId: number, table: string, rows: Row[], suffix = ""): D1PreparedStatement[] {
  if (!rows.length) return [];
  const columns = Object.keys(rows[0]);
  const sql = `INSERT INTO ${table} (user_id, ${columns.join(", ")})
    SELECT ?2, ${columns.map((c) => `j.value ->> '$.${c}'`).join(", ")} FROM json_each(?1) j WHERE true ORDER BY j.key ${suffix}`;
  return chunkJson(rows).map((chunk) => db.prepare(sql).bind(chunk, userId));
}

function updateBags(db: D1Database, userId: number, rows: Row[]): D1PreparedStatement[] {
  if (!rows.length) return [];
  const set = BAG_FIELDS.map(([field]) => `${field} = j.value ->> '$.${field}'`).join(", ");
  // Unary + suppresses bags_user_order so SQLite scans json_each(?1) first and looks up bags by INTEGER PRIMARY KEY.
  const sql = `UPDATE bags
    SET ${set}, order_id = COALESCE(bags.order_id, j.value ->> '$.order_id'), updated_at = j.value ->> '$.updated_at'
    FROM json_each(?1) j
    WHERE +bags.user_id = ?2 AND bags.id = j.value ->> '$.id'`;
  return chunkJson(rows).map((chunk) => db.prepare(sql).bind(chunk, userId));
}

/** Ids by key, handing out the next free one for names that aren't there yet. */
function idsByKey<T>(existing: (T & { id: number })[], keyOf: (row: T) => string, firstFree: number) {
  const ids = new Map(existing.map((row) => [keyOf(row), row.id]));
  let next = firstFree;
  return {
    existing(row: T): number | undefined {
      return ids.get(keyOf(row));
    },
    claim(row: T): { id: number; isNew: boolean } {
      const key = keyOf(row);
      const found = ids.get(key);
      if (found !== undefined) return { id: found, isNew: false };
      ids.set(key, next);
      return { id: next++, isNew: true };
    },
  };
}

/** Rows that match an existing one are paired off, one each. */
function matcher<T>(existing: (T & { id: number })[], keyOf: (row: T) => string) {
  const ids = new Map<string, number[]>();
  for (const row of existing) {
    const key = keyOf(row);
    const list = ids.get(key);
    if (list) list.push(row.id);
    else ids.set(key, [row.id]);
  }
  return (row: T) => ids.get(keyOf(row))?.shift();
}

/** What a matched bag can differ in: everything that isn't part of recognizing it. */
const BAG_FIELDS = [
  ["state", "State"],
  ["opened_on", "Opened"],
  ["emptied_on", "Finished"],
  ["caffeine", "Caffeine"],
  ["decaf_method", "Decaf method"],
  ["low_caf_reason", "Low-caffeine reason"],
  ["region", "Region"],
  ["producer", "Producer"],
  ["farm", "Farm"],
  ["roast_level", "Roast level"],
  ["agtron", "Agtron"],
  ["rest_days", "Rest days"],
  ["item_cents", "Price"],
  ["product_url", "Product link"],
] as const;

type BagValues = Record<(typeof BAG_FIELDS)[number][0], string | number | null>;

type ExistingBag = Omit<BagIdentity, "tags"> & BagValues & { id: number; image_key: string | null; tags: string };
type ExistingFreeze = Parameters<typeof freezeKey>[0] & { id: number };
type ExistingNote = Parameters<typeof noteKey>[0];

async function readAccount(db: D1Database, userId: number) {
  const own = (sql: string) => db.prepare(sql).bind(userId);
  // Ids are shared by every account, so the next free one comes from the whole table.
  const tables = ["roasters", "origins", "tags", "sellers", "subscriptions", "orders", "bags"] as const;
  const results = await db.batch([
    own("SELECT id, name FROM roasters WHERE user_id = ?"),
    own("SELECT id, name FROM origins WHERE user_id = ?"),
    own("SELECT id, kind, name FROM tags WHERE user_id = ?"),
    own("SELECT id, name FROM sellers WHERE user_id = ?"),
    own(
      "SELECT id, seller_id, name, bags_per_box, price_cents, shipping_cents, tax_cents, active, ended FROM subscriptions WHERE user_id = ? ORDER BY id",
    ),
    own(
      "SELECT id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note FROM orders WHERE user_id = ? ORDER BY id",
    ),
    own(
      `SELECT b.id, b.name, b.roast_date, b.amount_g, b.image_key,
              ${BAG_FIELDS.map(([field]) => `b.${field}`).join(", ")},
              r.name AS roaster, o.name AS origin,
              (SELECT json_group_array(json_object('kind', t.kind, 'name', t.name))
                 FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id
                WHERE bt.bag_id = b.id AND bt.user_id = b.user_id) AS tags
         FROM bags b
         LEFT JOIN roasters r ON r.id = b.roaster_id
         LEFT JOIN origins o ON o.id = b.origin_id
        WHERE b.user_id = ? ORDER BY b.id`,
    ),
    own("SELECT id, bag_id, started_on, ended_on, state_before, mode FROM freezes WHERE user_id = ?"),
    own("SELECT bag_id, body, created_at FROM bag_notes WHERE user_id = ?"),
    own("SELECT image_key FROM deleted_bags WHERE user_id = ? AND image_key IS NOT NULL"),
    own("SELECT key, value FROM settings WHERE user_id = ?"),
    own(`SELECT ${ACCOUNT_STAMP_SQL} AS stamp`),
    ...tables.map((table) => db.prepare(`SELECT COALESCE(max(id), 0) + 1 AS id FROM ${table}`)),
  ]);
  const rows = <T>(i: number) => results[i].results as T[];
  const nextId = Object.fromEntries(tables.map((table, i) => [table, rows<{ id: number }>(12 + i)[0].id])) as Record<
    (typeof tables)[number],
    number
  >;
  return {
    roasters: rows<{ id: number; name: string }>(0),
    origins: rows<{ id: number; name: string }>(1),
    tags: rows<{ id: number; kind: string; name: string }>(2),
    sellers: rows<{ id: number; name: string }>(3),
    subscriptions: rows<Parameters<typeof subscriptionKey>[0] & { id: number }>(4),
    orders: rows<Parameters<typeof orderKey>[0] & { id: number }>(5),
    bags: rows<ExistingBag>(6),
    freezes: rows<ExistingFreeze>(7),
    notes: rows<ExistingNote>(8),
    trashedImages: rows<{ image_key: string }>(9).map((r) => r.image_key),
    settings: rows<{ key: string; value: string }>(10),
    stamp: rows<{ stamp: string }>(11)[0].stamp,
    nextId,
  };
}

const STATE_NAMES: Record<string, string> = { sealed: "Sealed", open: "Open", frozen: "Frozen", empty: "Finished" };

const SETTING_NAMES: Record<string, string> = {
  weekly_grams: "Coffee a week",
  other_threshold: "Roasters grouped as Other",
  show_roast_level: "Show roast level",
  rewind_enabled: "Rewind",
  up_next_enabled: "Up next",
  coffee_name_enabled: "Coffee names",
  price_tracking: "Price tracking",
  agtron_enabled: "Agtron",
  keyboard_shortcuts_enabled: "Keyboard shortcuts",
  currency: "Currency",
  [REST_KEYS.enabled]: "Rest windows",
  [REST_KEYS.windows]: "Rest window lengths",
  [REST_KEYS.decaf]: "Decaf rest",
};

const DAY_FORMATTER = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

const day = (iso: string) => DAY_FORMATTER.format(new Date(`${iso}T00:00:00Z`));

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

const excerpt = (body: string) => (body.length > 90 ? `${body.slice(0, 89).trimEnd()}…` : body);

function shown(field: keyof BagValues, value: string | number | null, currency: string): string {
  if (value === null || value === "") return "None";
  if (field === "state") return STATE_NAMES[value] ?? String(value);
  if (field === "opened_on" || field === "emptied_on") return day(String(value));
  if (field === "item_cents") return formatMoney(Number(value), { currency });
  if (field === "roast_level" || field === "caffeine") {
    const words = String(value).replaceAll("_", " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return String(value);
}

type FreezeFields = Omit<Parameters<typeof freezeKey>[0], "bag_id">;

const history = (freezes: FreezeFields[]) =>
  freezes.length
    ? freezes
        .toSorted((a, b) => a.started_on.localeCompare(b.started_on))
        .map(
          (f) =>
            `${day(f.started_on)} to ${f.ended_on ? day(f.ended_on) : "now"}${f.mode === "doses" ? " (doses)" : ""}`,
        )
        .join(", ")
    : "None";

function sameFreezes(a: FreezeFields[], b: FreezeFields[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  const left = a.length === 1 ? a : a.toSorted((x, y) => x.started_on.localeCompare(y.started_on));
  const right = b.length === 1 ? b : b.toSorted((x, y) => x.started_on.localeCompare(y.started_on));
  for (let i = 0; i < left.length; i++) {
    if (
      left[i].started_on !== right[i].started_on ||
      (left[i].ended_on || null) !== (right[i].ended_on || null) ||
      (left[i].mode === "doses") !== (right[i].mode === "doses")
    ) {
      return false;
    }
  }
  return true;
}

const sameNames = (a: string[], b: string[]) =>
  a.length === b.length &&
  (a.length === 0 || JSON.stringify(a.map(foldAscii).toSorted()) === JSON.stringify(b.map(foldAscii).toSorted()));

const tasting = (rows: BagIdentity["tags"]) => rows.filter((t) => t.kind === "tasting_note").map((t) => t.name);

type AccountSnapshot = Awaited<ReturnType<typeof readAccount>>;

function prepareRestoreContext(account: AccountSnapshot, backup: ValidatedBackup) {
  const currency = parseSettingsAndRest(account.settings).settings.currency;
  const hasRoasters = backup.roasters !== undefined;
  const hasOrigins = backup.origins !== undefined;
  const hasTags = backup.tags !== undefined && backup.bag_tags !== undefined;
  const hasFreezes = backup.freezes !== undefined;
  const roasters = backup.roasters ?? [];
  const origins = backup.origins ?? [];
  const tags = backup.tags ?? [];
  const names = <T extends { id: number; name: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r.name]));
  const roasterNames = names(roasters);
  const originNames = names(origins);
  const sellerNames = names(backup.sellers ?? []);
  const tagsById = new Map(tags.map((t) => [t.id, t]));
  const tagsByBag = new Map<number, { kind: string; name: string }[]>();
  for (const link of backup.bag_tags ?? []) {
    const tag = tagsById.get(link.tag_id);
    if (!tag) continue;
    const list = tagsByBag.get(link.bag_id);
    if (list) list.push(tag);
    else tagsByBag.set(link.bag_id, [tag]);
  }

  const existing = account.bags.map((b) => ({ ...b, tags: JSON.parse(b.tags) as BagIdentity["tags"] }));
  const freezesOf = <T extends { bag_id: number }>(rows: T[]) => Map.groupBy(rows, (f) => f.bag_id);
  const ourFreezes = freezesOf(account.freezes);
  const theirFreezes = freezesOf(backup.freezes ?? []);

  function hasDifferences(ours: (typeof existing)[number], theirs: NonNullable<ValidatedBackup["bags"]>[number]) {
    for (const [field] of BAG_FIELDS) {
      if ((ours[field] ?? null) !== (theirs[field] ?? null)) return true;
    }
    if (hasTags && !sameNames(tasting(ours.tags), tasting(tagsByBag.get(theirs.id) ?? []))) return true;
    if (hasFreezes && !sameFreezes(ourFreezes.get(ours.id) ?? [], theirFreezes.get(theirs.id) ?? [])) return true;
    return false;
  }

  // Partial exports omit roasters, origins, or tags; drop missing sections from both sides so bags still match.
  const matchKey = (bag: BagIdentity) =>
    bagKey({
      ...bag,
      roaster: hasRoasters ? bag.roaster : null,
      origin: hasOrigins ? bag.origin : null,
      tags: hasTags ? bag.tags : [],
    });
  const identity = (bag: NonNullable<ValidatedBackup["bags"]>[number]) =>
    matchKey({
      ...bag,
      roaster: bag.roaster_id === null ? null : (roasterNames.get(bag.roaster_id) ?? null),
      origin: bag.origin_id === null ? null : (originNames.get(bag.origin_id) ?? null),
      tags: tagsByBag.get(bag.id) ?? [],
    });
  const candidates = Map.groupBy(existing, matchKey);
  const matches = new Map<number, (typeof existing)[number]>();
  const exactMatches = new Set<number>();
  // Identical pairs first, so two bags of the same coffee don't swap places and look changed.
  for (const exact of [true, false]) {
    for (const bag of backup.bags ?? []) {
      if (matches.has(bag.id)) continue;
      const list = candidates.get(identity(bag)) ?? [];
      const at = list.findIndex((c) => !exact || !hasDifferences(c, bag));
      if (at >= 0) {
        matches.set(bag.id, list.splice(at, 1)[0]);
        if (exact) exactMatches.add(bag.id);
      }
    }
  }

  const allBags = backup.bags ?? [];
  const allBagIds = new Set(allBags.map((b) => b.id));
  const referenced = {
    roasters: new Set(allBags.map((b) => b.roaster_id)),
    origins: new Set(allBags.map((b) => b.origin_id)),
    tags: new Set((backup.bag_tags ?? []).filter((t) => allBagIds.has(t.bag_id)).map((t) => t.tag_id)),
    sellers: new Set([
      ...(backup.subscriptions ?? []).map((s) => s.seller_id),
      ...(backup.orders ?? []).map((o) => o.seller_id),
    ]),
  };

  return {
    currency,
    hasTags,
    hasFreezes,
    roasters,
    origins,
    tags,
    roasterNames,
    originNames,
    sellerNames,
    tagsByBag,
    ourFreezes,
    theirFreezes,
    matches,
    exactMatches,
    referenced,
    entries: buildSettingsEntries(backup),
  };
}

type RestoreContext = ReturnType<typeof prepareRestoreContext>;

function hasSkipOrUpdateChoices(choices: RestoreChoices): boolean {
  return Boolean(
    choices.update?.length ||
      choices.skip?.bags?.length ||
      choices.skip?.orders?.length ||
      choices.skip?.subscriptions?.length ||
      choices.skip?.notes?.length,
  );
}

/** Turns the backup into one transaction's worth of statements, without writing anything. */
function planRestore(
  db: D1Database,
  userId: number,
  account: AccountSnapshot,
  backup: ValidatedBackup,
  photos: ReadonlyMap<string, number>,
  now: Date,
  choices: RestoreChoices,
  context: RestoreContext,
  includeStatements = true,
) {
  const nowSql = now.toISOString().slice(0, 19).replace("T", " ");
  const noteFallbackTime =
    backup.exported_at && !Number.isNaN(Date.parse(backup.exported_at)) ? backup.exported_at : FALLBACK_NOTE_TIME;
  const added: RestoreCounts = {
    bags: 0,
    roasters: 0,
    origins: 0,
    tags: 0,
    freezes: 0,
    notes: 0,
    orders: 0,
    subscriptions: 0,
    sellers: 0,
    settings: 0,
  };
  const skipped: Omit<RestoreCounts, "settings"> = {
    bags: 0,
    roasters: 0,
    origins: 0,
    tags: 0,
    freezes: 0,
    notes: 0,
    orders: 0,
    subscriptions: 0,
    sellers: 0,
  };

  const statements: D1PreparedStatement[] = [];

  const skip = {
    bags: new Set(choices.skip?.bags),
    orders: new Set(choices.skip?.orders),
    subscriptions: new Set(choices.skip?.subscriptions),
    notes: new Set(choices.skip?.notes),
  };
  const update = new Set(choices.update);
  const {
    currency,
    hasTags,
    hasFreezes,
    roasters,
    origins,
    tags,
    roasterNames,
    originNames,
    sellerNames,
    tagsByBag,
    ourFreezes,
    theirFreezes,
    matches,
    exactMatches,
    referenced,
    entries,
  } = context;
  const plan: RestorePlan = {
    bags: { new: [], changed: [], notes: [], same: 0 },
    orders: { new: [], same: 0 },
    subscriptions: { new: [], same: 0 },
    settings: [],
    lists: [],
    problems: [],
  };

  function differences(
    ours: NonNullable<ReturnType<typeof matches.get>>,
    theirs: NonNullable<ValidatedBackup["bags"]>[number],
  ) {
    const found: PlanDifference[] = [];
    for (const [field, label] of BAG_FIELDS) {
      const mine = ours[field] ?? null;
      const other = theirs[field] ?? null;
      if (mine !== other) {
        found.push({ label, yours: shown(field, mine, currency), backup: shown(field, other, currency) });
      }
    }
    if (hasTags) {
      const mine = tasting(ours.tags);
      const other = tasting(tagsByBag.get(theirs.id) ?? []);
      if (!sameNames(mine, other)) {
        found.push({ label: "Tasting notes", yours: mine.join(", ") || "None", backup: other.join(", ") || "None" });
      }
    }
    if (hasFreezes) {
      const mine = ourFreezes.get(ours.id) ?? [];
      const other = theirFreezes.get(theirs.id) ?? [];
      if (!sameFreezes(mine, other)) {
        const myHistory = history(mine);
        const otherHistory = history(other);
        if (myHistory !== otherHistory) found.push({ label: "Freezes", yours: myHistory, backup: otherHistory });
      }
    }
    return found;
  }

  const describe = (bag: NonNullable<ValidatedBackup["bags"]>[number]): PlanItem => {
    const roaster = bag.roaster_id === null ? undefined : roasterNames.get(bag.roaster_id);
    const origin = bag.origin_id === null ? undefined : originNames.get(bag.origin_id);
    return {
      id: bag.id,
      title: bag.name || origin || "Unnamed bag",
      detail: [roaster, `${bag.amount_g}g`, bag.roast_date ? `roasted ${day(bag.roast_date)}` : undefined]
        .filter(Boolean)
        .join(", "),
    };
  };

  // A name used only by items that are left out, or kept as they are, isn't added.
  const unused = (id: number) => (matches.has(id) ? !update.has(id) : skip.bags.has(id));
  const leftOut = (backup.bags ?? []).filter((b) => unused(b.id));
  const included = (backup.bags ?? []).filter((b) => !unused(b.id));
  const onlyLeftOut = <T>(of: (bags: typeof included) => T[]) => {
    const used = new Set(of(included));
    return new Set(of(leftOut).filter((id) => !used.has(id)));
  };
  const leftOutSubs = (backup.subscriptions ?? []).filter((s) => skip.subscriptions.has(s.id));
  const includedSubs = (backup.subscriptions ?? []).filter((s) => !skip.subscriptions.has(s.id));
  const leftOutOrders = (backup.orders ?? []).filter((o) => skip.orders.has(o.id));
  const includedOrders = (backup.orders ?? []).filter((o) => !skip.orders.has(o.id));
  const usedSellers = new Set([...includedSubs.map((s) => s.seller_id), ...includedOrders.map((o) => o.seller_id)]);
  const unwanted = {
    roasters: onlyLeftOut((bags) => bags.map((b) => b.roaster_id)),
    origins: onlyLeftOut((bags) => bags.map((b) => b.origin_id)),
    tags: onlyLeftOut((bags) => {
      const ids = new Set(bags.map((b) => b.id));
      return (backup.bag_tags ?? []).filter((t) => ids.has(t.bag_id)).map((t) => t.tag_id);
    }),
    sellers: new Set(
      [...leftOutSubs.map((s) => s.seller_id), ...leftOutOrders.map((o) => o.seller_id)].filter(
        (id): id is number => id !== null && !usedSellers.has(id),
      ),
    ),
  };

  /** Adds the rows whose names are new and returns backup id to database id. */
  function lookup<T extends Named>(
    table: "roasters" | "origins" | "tags" | "sellers",
    rows: T[],
    existing: Named[],
    keyOf: (row: Named) => string,
    columns: (row: T) => Row,
    count?: "roasters" | "origins" | "tags" | "sellers",
  ) {
    const ids = idsByKey(existing, keyOf, account.nextId[table]);
    const map = new Map<number, number>();
    const fresh: Row[] = [];
    const seen = new Set<string>();
    const newNames: string[] = [];
    const standaloneKeys = new Set(rows.filter((r) => !referenced[table].has(r.id)).map(keyOf));
    const standaloneNames: string[] = [];
    for (const row of rows) {
      if (ids.existing(row) === undefined && unwanted[table].has(row.id)) continue;
      const { id, isNew } = ids.claim(row);
      map.set(row.id, id);
      const key = keyOf(row);
      if (isNew) {
        if (includeStatements) fresh.push({ id, ...columns(row) });
        newNames.push(row.name);
        if (standaloneKeys.has(key)) standaloneNames.push(row.name);
      }
      if (count && !seen.has(key)) (isNew ? added : skipped)[count] += 1;
      seen.add(key);
    }
    if (includeStatements) statements.push(...inserts(db, userId, table, fresh));
    const label = { roasters: "Roasters", origins: "Origins", tags: "Tags", sellers: "Sellers" }[table];
    if (newNames.length) plan.lists.push({ label, names: newNames, standalone: standaloneNames });
    return map;
  }

  const named = (row: Named) => foldAscii(row.name);
  const tagKey = (row: Named) => `${row.kind}\0${foldAscii(row.name)}`;
  const roasterIds = lookup(
    "roasters",
    roasters,
    account.roasters,
    named,
    (r) => ({ name: r.name, rest_min_days: r.rest_min_days }),
    "roasters",
  );
  const originIds = lookup("origins", origins, account.origins, named, (o) => ({ name: o.name }), "origins");
  const tagIds = lookup(
    "tags",
    tags,
    account.tags,
    tagKey,
    (t) => ({ kind: t.kind, name: t.name, family: t.family }),
    "tags",
  );
  const sellerIds = lookup(
    "sellers",
    backup.sellers ?? [],
    account.sellers,
    named,
    (s) => ({ name: s.name }),
    "sellers",
  );

  const subscriptionIds = new Map<number, number>();
  const matchSubscription = matcher(account.subscriptions, subscriptionKey);
  const newSubscriptions: Row[] = [];
  let newSubscriptionsCount = 0;
  for (const sub of backup.subscriptions ?? []) {
    const item: PlanItem = {
      id: sub.id,
      title: sub.name || sellerNames.get(sub.seller_id) || "Subscription",
      detail: `${count(sub.bags_per_box, "bag")} a box, ${formatMoney(sub.price_cents, { currency })}`,
    };
    const seller_id = sellerIds.get(sub.seller_id);
    if (seller_id === undefined) {
      plan.problems.push({ title: item.title, reason: "The file doesn’t say who this subscription is from." });
      continue;
    }
    const { id: backupId, ...fields } = sub;
    const row = { ...fields, seller_id };
    let id = matchSubscription(row);
    if (id === undefined) {
      plan.subscriptions.new.push(item);
      if (skip.subscriptions.has(backupId)) continue;
      id = account.nextId.subscriptions + newSubscriptionsCount;
      newSubscriptionsCount += 1;
      if (includeStatements) newSubscriptions.push({ id, ...row });
    } else {
      plan.subscriptions.same += 1;
      skipped.subscriptions += 1;
    }
    subscriptionIds.set(backupId, id);
  }
  added.subscriptions = newSubscriptionsCount;
  if (includeStatements) statements.push(...inserts(db, userId, "subscriptions", newSubscriptions));

  const orderIds = new Map<number, number>();
  const matchOrder = matcher(account.orders, orderKey);
  const newOrders: Row[] = [];
  let newOrdersCount = 0;
  for (const order of backup.orders ?? []) {
    const { id: backupId, ...fields } = order;
    const row = {
      ...fields,
      seller_id: order.seller_id === null ? null : (sellerIds.get(order.seller_id) ?? null),
      subscription_id: order.subscription_id === null ? null : (subscriptionIds.get(order.subscription_id) ?? null),
    };
    let id = matchOrder(row);
    if (id === undefined) {
      plan.orders.new.push({
        id: backupId,
        title: sellerNames.get(order.seller_id ?? -1) ?? "Order",
        detail: `${day(order.ordered_on)}, ${formatMoney(order.total_cents, { currency })}`,
      });
      if (skip.orders.has(backupId)) continue;
      id = account.nextId.orders + newOrdersCount;
      newOrdersCount += 1;
      if (includeStatements) newOrders.push({ id, ...row });
    } else {
      plan.orders.same += 1;
      skipped.orders += 1;
    }
    orderIds.set(backupId, id);
  }
  added.orders = newOrdersCount;
  if (includeStatements) statements.push(...inserts(db, userId, "orders", newOrders));

  // A photo belongs to one bag: purging or deleting that bag removes the file.
  const taken = new Set([...account.trashedImages, ...account.bags.map((b) => b.image_key)]);
  const bagIds = new Map<number, number>();
  const newBags: Row[] = [];
  let newBagsCount = 0;
  const updatedBagRows: Row[] = [];
  const newBagIds = new Set<number>();
  const updatedBagIds = new Set<number>();
  for (const bag of backup.bags ?? []) {
    const { id: backupId, image_key, ...fields } = bag;
    const order_id = bag.order_id === null ? null : (orderIds.get(bag.order_id) ?? null);
    const ours = matches.get(backupId);
    if (ours) {
      bagIds.set(backupId, ours.id);
      if (exactMatches.has(backupId)) {
        plan.bags.same += 1;
        skipped.bags += 1;
        continue;
      }
      const found = differences(ours, bag);
      if (!found.length) {
        plan.bags.same += 1;
        skipped.bags += 1;
        continue;
      }
      const activeFreeze = (ourFreezes.get(ours.id) ?? []).find((f) => f.ended_on === null);
      if (!hasFreezes && freezeStateConflict(bag.state, activeFreeze)) {
        if (update.has(backupId)) {
          throw conflict(
            "This backup doesn't include freeze history, so a bag with an active freeze can't change to that state.",
          );
        }
        plan.problems.push({
          title: describe(bag).title,
          reason:
            "This backup doesn’t include freeze history, so its state can’t be changed while it has an active freeze.",
        });
        skipped.bags += 1;
        continue;
      }
      plan.bags.changed.push({ ...describe(bag), differences: found });
      if (!update.has(backupId)) {
        skipped.bags += 1;
        continue;
      }
      updatedBagIds.add(ours.id);
      if (includeStatements) {
        updatedBagRows.push({
          id: ours.id,
          ...Object.fromEntries(BAG_FIELDS.map(([field]) => [field, bag[field] ?? null])),
          order_id,
          updated_at: nowSql,
        });
      }
      continue;
    }
    if (!hasFreezes && bag.state === "frozen") {
      plan.problems.push({
        title: describe(bag).title,
        reason: "This backup doesn’t include freeze history, so a new frozen bag can’t be added.",
      });
      skipped.bags += 1;
      continue;
    }
    plan.bags.new.push(describe(bag));
    let photo = sanitizeImageKey(image_key, userId);
    if (photo !== null && (taken.has(photo) || !photos.has(photo))) photo = null;
    if (image_key && photo === null) {
      plan.problems.push({
        title: describe(bag).title,
        reason: "Its photo is no longer stored, so it’s added without one.",
      });
    }
    if (skip.bags.has(backupId)) continue;
    const id = account.nextId.bags + newBagsCount;
    newBagsCount += 1;
    if (photo !== null) taken.add(photo);
    if (includeStatements) {
      newBags.push({
        id,
        ...fields,
        image_key: photo,
        image_bytes: photo === null ? 0 : photos.get(photo)!,
        roaster_id: bag.roaster_id === null ? null : (roasterIds.get(bag.roaster_id) ?? null),
        origin_id: bag.origin_id === null ? null : (originIds.get(bag.origin_id) ?? null),
        order_id,
        created_at: bag.created_at ?? nowSql,
        updated_at: bag.updated_at ?? nowSql,
      });
    }
    bagIds.set(backupId, id);
    newBagIds.add(id);
  }
  added.bags = newBagsCount;
  if (includeStatements) {
    statements.push(...inserts(db, userId, "bags", newBags), ...updateBags(db, userId, updatedBagRows));
    if (updatedBagIds.size) {
      const updatedList = JSON.stringify([...updatedBagIds]);
      if (hasFreezes) {
        statements.push(
          db
            .prepare("DELETE FROM freezes WHERE user_id = ?1 AND bag_id IN (SELECT value FROM json_each(?2))")
            .bind(userId, updatedList),
        );
      }
      if (hasTags) {
        statements.push(
          db
            .prepare(
              "DELETE FROM bag_tags WHERE user_id = ?1 AND bag_id IN (SELECT value FROM json_each(?2)) AND tag_id IN (SELECT id FROM tags WHERE user_id = ?1 AND kind = 'tasting_note')",
            )
            .bind(userId, updatedList),
        );
      }
    }

    const links: Row[] = [];
    for (const link of backup.bag_tags ?? []) {
      const bag_id = bagIds.get(link.bag_id);
      const tag_id = tagIds.get(link.tag_id);
      const tagged = bag_id !== undefined && (newBagIds.has(bag_id) || (hasTags && updatedBagIds.has(bag_id)));
      if (tagged && tag_id !== undefined) links.push({ bag_id, tag_id, position: link.position });
    }
    statements.push(...inserts(db, userId, "bag_tags", links, "ON CONFLICT DO NOTHING"));
  }

  // A bag already here keeps its own freeze history unless its backup version was chosen.
  const openFreeze = new Set<number>();
  const newFreezes: Row[] = [];
  let newFreezesCount = 0;
  for (const freeze of backup.freezes ?? []) {
    const bag_id = bagIds.get(freeze.bag_id);
    if (bag_id === undefined) continue;
    const { id: _, ...fields } = freeze;
    const row = { ...fields, bag_id };
    const open = row.ended_on === null;
    if ((!newBagIds.has(bag_id) && !(hasFreezes && updatedBagIds.has(bag_id))) || (open && openFreeze.has(bag_id))) {
      skipped.freezes += 1;
      continue;
    }
    if (open) openFreeze.add(bag_id);
    newFreezesCount += 1;
    if (includeStatements) newFreezes.push(row);
  }
  added.freezes = newFreezesCount;
  if (includeStatements) statements.push(...inserts(db, userId, "freezes", newFreezes));

  const noteKeys = new Set(account.notes.map(noteKey));
  const newNotes: Row[] = [];
  let newNotesCount = 0;
  const additions = new Map<number, string[]>();
  for (const note of backup.bag_notes ?? []) {
    const bag_id = bagIds.get(note.bag_id);
    if (bag_id === undefined) continue;
    const row = { bag_id, body: note.body, created_at: note.created_at ?? noteFallbackTime };
    if (noteKeys.has(noteKey(row))) {
      skipped.notes += 1;
      continue;
    }
    noteKeys.add(noteKey(row));
    if (matches.has(note.bag_id)) {
      additions.set(note.bag_id, [...(additions.get(note.bag_id) ?? []), excerpt(note.body)]);
      if (skip.notes.has(note.bag_id)) continue;
    }
    newNotesCount += 1;
    if (includeStatements) newNotes.push(row);
  }
  for (const bag of backup.bags ?? []) {
    const notes = additions.get(bag.id);
    if (notes) plan.bags.notes.push({ ...describe(bag), notes });
  }
  added.notes = newNotesCount;
  if (includeStatements) statements.push(...inserts(db, userId, "bag_notes", newNotes));

  // An account with nothing in it takes the backup's settings. Any other keeps its own unless chosen.
  const saved = new Set(account.settings.map((r) => r.key));
  const fresh = !account.bags.length;
  const flat = (rows: { key: string; value: string }[]) => {
    const { settings, rest } = parseSettingsAndRest(rows);
    return new Map<string, unknown>([
      ...Object.entries(settings),
      [REST_KEYS.enabled, rest.enabled],
      [REST_KEYS.windows, rest.windows],
      [REST_KEYS.decaf, rest.decaf],
    ]);
  };
  const mine = flat(account.settings);
  const theirs = flat([...account.settings, ...entries]);
  const formatWindows = (windows: Record<RoastLevel, LevelWindow>, levels: RoastLevel[]) =>
    levels
      .map((level) => {
        const w = windows[level];
        return `${ROAST_LEVEL_LABEL[level]}: ready ${w.ready}d, peak ${w.peak_start}–${w.peak_end}d`;
      })
      .join("; ");
  const value = (key: string, v: unknown) => {
    if (typeof v === "boolean") return v ? "On" : "Off";
    if (key === REST_KEYS.decaf) return `${(v as { start: number }).start}%`;
    return key === "weekly_grams" ? `${v}g` : String(v);
  };
  const chosenSettings: Row[] = [];
  for (const entry of entries) {
    const label = SETTING_NAMES[entry.key];
    if (!label) continue;
    const before = mine.get(entry.key);
    const after = theirs.get(entry.key);
    const differs = JSON.stringify(before) !== JSON.stringify(after);
    const byDefault = fresh && !saved.has(entry.key);
    const take = choices.settings?.[entry.key] ?? byDefault;
    if (differs) {
      let yours: string;
      let other: string;
      if (entry.key === REST_KEYS.windows) {
        const prev = before as Record<RoastLevel, LevelWindow>;
        const next = after as Record<RoastLevel, LevelWindow>;
        const changedLevels = ROAST_LEVELS.filter(
          (level) =>
            prev[level].ready !== next[level].ready ||
            prev[level].peak_start !== next[level].peak_start ||
            prev[level].peak_end !== next[level].peak_end,
        );
        yours = formatWindows(prev, changedLevels);
        other = formatWindows(next, changedLevels);
      } else {
        yours = value(entry.key, before);
        other = value(entry.key, after);
      }
      plan.settings.push({ key: entry.key, label, yours, backup: other, take: byDefault });
    }
    if (differs && take) chosenSettings.push(entry);
  }
  added.settings = chosenSettings.length;
  if (includeStatements) {
    statements.push(
      ...inserts(
        db,
        userId,
        "settings",
        chosenSettings,
        "ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
      ),
    );
  }

  return { statements, plan, summary: { updated: updatedBagIds.size, added, skipped } satisfies RestoreSummary };
}

export const REVIEW_STALE_MESSAGE =
  "Your account changed since this review, so your choices were reset. Check the list again.";

async function fingerprint(plan: RestorePlan, stamp: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([stamp, plan])));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What a merge would do, and a mark of the account it was worked out from. Writes nothing. */
export async function previewRestore(
  db: D1Database,
  userId: number,
  backup: ValidatedBackup,
  photos: ReadonlyMap<string, number> = new Map(),
  now = new Date(),
): Promise<{ plan: RestorePlan; reviewed: string }> {
  const account = await readAccount(db, userId);
  const context = prepareRestoreContext(account, backup);
  const { plan } = planRestore(db, userId, account, backup, photos, now, {}, context, false);
  return { plan, reviewed: await fingerprint(plan, account.stamp) };
}

/**
 * Restores a validated Off Roast JSON backup into `userId`'s account, all of it or none of it: every write
 * goes in one transaction. `photos` maps the account's stored photo keys
 * to their sizes; a bag keeps its photo only if the file is still there. `reviewed` is what `previewRestore`
 * returned, so choices are never applied to an account that has changed since.
 */
export async function restoreBackup(
  db: D1Database,
  userId: number,
  backup: ValidatedBackup,
  now = new Date(),
  photos: ReadonlyMap<string, number> = new Map(),
  choices: RestoreChoices = {},
  reviewed?: string,
): Promise<RestoreSummary> {
  for (let attempt = 1; ; attempt++) {
    const account = await readAccount(db, userId);
    const context = prepareRestoreContext(account, backup);
    let result: ReturnType<typeof planRestore>;
    if (reviewed && hasSkipOrUpdateChoices(choices)) {
      const { plan } = planRestore(db, userId, account, backup, photos, now, {}, context, false);
      if ((await fingerprint(plan, account.stamp)) !== reviewed) throw conflict(REVIEW_STALE_MESSAGE);
      result = planRestore(db, userId, account, backup, photos, now, choices, context, true);
    } else {
      result = planRestore(db, userId, account, backup, photos, now, choices, context, true);
      if (reviewed && (await fingerprint(result.plan, account.stamp)) !== reviewed) {
        throw conflict(REVIEW_STALE_MESSAGE);
      }
    }
    const { statements, summary } = result;
    if (!statements.length) return summary;
    const guard = db
      .prepare(`SELECT json(CASE WHEN (${ACCOUNT_STAMP_SQL}) = ?2 THEN '{}' ELSE 'REVIEW_STALE' END)`)
      .bind(userId, account.stamp);
    try {
      await db.batch([guard, ...statements]);
      return summary;
    } catch (err) {
      if (err instanceof Error && /malformed JSON/i.test(err.message)) {
        throw conflict(REVIEW_STALE_MESSAGE);
      }
      // Another write took one of the planned ids. Nothing was saved, so plan again.
      const taken = err instanceof Error && /UNIQUE constraint failed: \w+\.id\b/.test(err.message);
      if (!taken || attempt === 3) throw err;
    }
  }
}
