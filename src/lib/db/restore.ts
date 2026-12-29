import type { RestoreMode, ValidatedBackup } from "../../shared/backup";
import { badRequest } from "./errors";
import { REST_KEYS } from "./rest";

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
  region: string | null;
  producer: string | null;
  farm: string | null;
  amount_g: number;
  tags: { kind: string; name: string }[];
}

const bagKey = (bag: BagIdentity) =>
  JSON.stringify([
    bag.name || "",
    bag.roast_date || "",
    bag.amount_g,
    ...[bag.roaster, bag.origin, bag.region, bag.producer, bag.farm].map(foldAscii),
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
  settings: number;
}

export interface RestoreSummary {
  mode: RestoreMode;
  added: RestoreCounts;
  skipped: Omit<RestoreCounts, "settings">;
}

/** Kept under D1's 2 MB limit on a bound value. */
const CHUNK_CHARS = 400_000;

/** Tables cleared on a Replace restore (children first; auth/users/sessions/passkeys are never touched). */
const REPLACE_CLEAR_TABLES = [
  "bag_tags",
  "freezes",
  "bag_notes",
  "bags",
  "orders",
  "subscriptions",
  "sellers",
  "tags",
  "roasters",
  "origins",
  "settings",
] as const;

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
function inserts(db: D1Database, userId: number, table: string, rows: Row[], suffix = ""): D1PreparedStatement[] {
  if (!rows.length) return [];
  const columns = Object.keys(rows[0]);
  const sql = `INSERT INTO ${table} (user_id, ${columns.join(", ")})
    SELECT ?2, ${columns.map((c) => `j.value ->> '$.${c}'`).join(", ")} FROM json_each(?1) j WHERE true ORDER BY j.key ${suffix}`;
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
  return chunks.map((chunk) => db.prepare(sql).bind(`[${chunk.join(",")}]`, userId));
}

/** Ids by key, handing out the next free one for names that aren't there yet. */
function idsByKey<T>(existing: (T & { id: number })[], keyOf: (row: T) => string, firstFree: number) {
  const ids = new Map(existing.map((row) => [keyOf(row), row.id]));
  let next = firstFree;
  return {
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

type ExistingBag = Omit<BagIdentity, "tags"> & { id: number; image_key: string | null; tags: string };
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
      `SELECT b.id, b.name, b.roast_date, b.region, b.producer, b.farm, b.amount_g, b.image_key,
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
    ...tables.map((table) => db.prepare(`SELECT COALESCE(max(id), 0) + 1 AS id FROM ${table}`)),
  ]);
  const rows = <T>(i: number) => results[i].results as T[];
  const nextId = Object.fromEntries(tables.map((table, i) => [table, rows<{ id: number }>(10 + i)[0].id])) as Record<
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
    nextId,
  };
}

/** A Replace clears everything, so the file has to hold everything. */
function requireWholeBackup(backup: ValidatedBackup) {
  const needed = [
    "settings",
    "rest",
    "roasters",
    "origins",
    "tags",
    "bags",
    "bag_tags",
    "freezes",
    "bag_notes",
    "sellers",
    "subscriptions",
    "orders",
  ] as const;
  if (backup.partial || needed.some((key) => backup[key] === undefined)) {
    throw badRequest("This backup holds only part of an account, so Replace would delete the rest. Use Merge instead.");
  }
}

/** Turns the backup into one transaction's worth of statements, without writing anything. */
async function planRestore(
  db: D1Database,
  userId: number,
  backup: ValidatedBackup,
  mode: RestoreMode,
  photos: ReadonlyMap<string, number>,
  now: Date,
) {
  const nowIso = now.toISOString();
  const nowSql = nowIso.slice(0, 19).replace("T", " ");
  const added: RestoreCounts = {
    bags: 0,
    roasters: 0,
    origins: 0,
    tags: 0,
    freezes: 0,
    notes: 0,
    orders: 0,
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
  };

  const account = await readAccount(db, userId);
  const replace = mode === "replace";
  const kept = <T>(rows: T[]): T[] => (replace ? [] : rows);
  const statements: D1PreparedStatement[] = replace
    ? REPLACE_CLEAR_TABLES.map((table) => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId))
    : [];

  /** Adds the rows whose names are new and returns backup id to database id. */
  function lookup<T extends Named>(
    table: "roasters" | "origins" | "tags" | "sellers",
    rows: T[],
    existing: Named[],
    keyOf: (row: Named) => string,
    columns: (row: T) => Row,
    count?: "roasters" | "origins" | "tags",
  ) {
    const ids = idsByKey(existing, keyOf, account.nextId[table]);
    const map = new Map<number, number>();
    const fresh: Row[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const { id, isNew } = ids.claim(row);
      map.set(row.id, id);
      if (isNew) fresh.push({ id, ...columns(row) });
      const key = keyOf(row);
      if (count && !seen.has(key)) (isNew ? added : skipped)[count] += 1;
      seen.add(key);
    }
    statements.push(...inserts(db, userId, table, fresh));
    return map;
  }

  const named = (row: Named) => foldAscii(row.name);
  const tagKey = (row: Named) => `${row.kind}\0${foldAscii(row.name)}`;
  const roasters = backup.roasters ?? [];
  const origins = backup.origins ?? [];
  const tags = backup.tags ?? [];
  const roasterIds = lookup(
    "roasters",
    roasters,
    kept(account.roasters),
    named,
    (r) => ({ name: r.name, rest_min_days: r.rest_min_days }),
    "roasters",
  );
  const originIds = lookup("origins", origins, kept(account.origins), named, (o) => ({ name: o.name }), "origins");
  const tagIds = lookup(
    "tags",
    tags,
    kept(account.tags),
    tagKey,
    (t) => ({ kind: t.kind, name: t.name, family: t.family }),
    "tags",
  );
  const sellerIds = lookup("sellers", backup.sellers ?? [], kept(account.sellers), named, (s) => ({ name: s.name }));

  const subscriptionIds = new Map<number, number>();
  const matchSubscription = matcher(kept(account.subscriptions), subscriptionKey);
  const newSubscriptions: Row[] = [];
  for (const sub of backup.subscriptions ?? []) {
    const seller_id = sellerIds.get(sub.seller_id);
    if (seller_id === undefined) continue;
    const { id: backupId, ...fields } = sub;
    const row = { ...fields, seller_id };
    let id = matchSubscription(row);
    if (id === undefined) {
      id = account.nextId.subscriptions + newSubscriptions.length;
      newSubscriptions.push({ id, ...row });
    }
    subscriptionIds.set(backupId, id);
  }
  statements.push(...inserts(db, userId, "subscriptions", newSubscriptions));

  const orderIds = new Map<number, number>();
  const matchOrder = matcher(kept(account.orders), orderKey);
  const newOrders: Row[] = [];
  for (const order of backup.orders ?? []) {
    const { id: backupId, ...fields } = order;
    const row = {
      ...fields,
      seller_id: order.seller_id === null ? null : (sellerIds.get(order.seller_id) ?? null),
      subscription_id: order.subscription_id === null ? null : (subscriptionIds.get(order.subscription_id) ?? null),
    };
    let id = matchOrder(row);
    if (id === undefined) {
      id = account.nextId.orders + newOrders.length;
      newOrders.push({ id, ...row });
    } else {
      skipped.orders += 1;
    }
    orderIds.set(backupId, id);
  }
  added.orders = newOrders.length;
  statements.push(...inserts(db, userId, "orders", newOrders));

  const names = <T extends { id: number; name: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r.name]));
  const roasterNames = names(roasters);
  const originNames = names(origins);
  const tagsById = new Map(tags.map((t) => [t.id, t]));
  const tagsByBag = new Map<number, { kind: string; name: string }[]>();
  for (const link of backup.bag_tags ?? []) {
    const tag = tagsById.get(link.tag_id);
    if (tag) tagsByBag.set(link.bag_id, [...(tagsByBag.get(link.bag_id) ?? []), tag]);
  }

  const matchBag = matcher(
    kept(account.bags).map((b) => ({ ...b, tags: JSON.parse(b.tags) as BagIdentity["tags"] })),
    bagKey,
  );
  // A photo belongs to one bag: purging or deleting that bag removes the file.
  const taken = new Set([...account.trashedImages, ...kept(account.bags).map((b) => b.image_key)]);
  const bagIds = new Map<number, number>();
  const newBags: Row[] = [];
  const newBagIds = new Set<number>();
  for (const bag of backup.bags ?? []) {
    const { id: backupId, image_key, ...fields } = bag;
    const existing = matchBag({
      ...fields,
      roaster: bag.roaster_id === null ? null : (roasterNames.get(bag.roaster_id) ?? null),
      origin: bag.origin_id === null ? null : (originNames.get(bag.origin_id) ?? null),
      tags: tagsByBag.get(backupId) ?? [],
    });
    if (existing !== undefined) {
      bagIds.set(backupId, existing);
      skipped.bags += 1;
      continue;
    }
    const id = account.nextId.bags + newBags.length;
    let photo = sanitizeImageKey(image_key, userId);
    if (photo !== null && (taken.has(photo) || !photos.has(photo))) photo = null;
    if (photo !== null) taken.add(photo);
    newBags.push({
      id,
      ...fields,
      image_key: photo,
      image_bytes: photo === null ? 0 : photos.get(photo)!,
      roaster_id: bag.roaster_id === null ? null : (roasterIds.get(bag.roaster_id) ?? null),
      origin_id: bag.origin_id === null ? null : (originIds.get(bag.origin_id) ?? null),
      order_id: bag.order_id === null ? null : (orderIds.get(bag.order_id) ?? null),
      created_at: bag.created_at ?? nowSql,
      updated_at: bag.updated_at ?? nowSql,
    });
    bagIds.set(backupId, id);
    newBagIds.add(id);
  }
  added.bags = newBags.length;
  statements.push(...inserts(db, userId, "bags", newBags));

  const links: Row[] = [];
  for (const link of backup.bag_tags ?? []) {
    const bag_id = bagIds.get(link.bag_id);
    const tag_id = tagIds.get(link.tag_id);
    if (bag_id !== undefined && tag_id !== undefined) links.push({ bag_id, tag_id, position: link.position });
  }
  statements.push(...inserts(db, userId, "bag_tags", links, "ON CONFLICT DO NOTHING"));

  const freezeKeys = new Set(kept(account.freezes).map(freezeKey));
  const openFreeze = new Set<number>();
  const newFreezes: Row[] = [];
  for (const freeze of backup.freezes ?? []) {
    const bag_id = bagIds.get(freeze.bag_id);
    if (bag_id === undefined) continue;
    const { id: _, ...fields } = freeze;
    const row = { ...fields, bag_id };
    // An open freeze would contradict the state of a bag that's already here, and a bag can have only one.
    const unusable = row.ended_on === null && (!newBagIds.has(bag_id) || openFreeze.has(bag_id));
    if (unusable || freezeKeys.has(freezeKey(row))) {
      skipped.freezes += 1;
      continue;
    }
    if (row.ended_on === null) openFreeze.add(bag_id);
    freezeKeys.add(freezeKey(row));
    newFreezes.push(row);
  }
  added.freezes = newFreezes.length;
  statements.push(...inserts(db, userId, "freezes", newFreezes));

  const noteKeys = new Set(kept(account.notes).map(noteKey));
  const newNotes: Row[] = [];
  for (const note of backup.bag_notes ?? []) {
    const bag_id = bagIds.get(note.bag_id);
    if (bag_id === undefined) continue;
    const row = { bag_id, body: note.body, created_at: note.created_at ?? nowIso };
    if (noteKeys.has(noteKey(row))) {
      skipped.notes += 1;
      continue;
    }
    noteKeys.add(noteKey(row));
    newNotes.push(row);
  }
  added.notes = newNotes.length;
  statements.push(...inserts(db, userId, "bag_notes", newNotes));

  const settings = buildSettingsEntries(backup);
  added.settings = settings.length;
  statements.push(...inserts(db, userId, "settings", settings, "ON CONFLICT (user_id, key) DO NOTHING"));

  return { statements, summary: { mode, added, skipped } satisfies RestoreSummary };
}

/**
 * Restores a validated Off Roast JSON backup into `userId`'s account, all of it or none of it: every write,
 * including the deletes of a Replace, goes in one transaction. `photos` maps the account's stored photo keys
 * to their sizes; a bag keeps its photo only if the file is still there.
 */
export async function restoreBackup(
  db: D1Database,
  userId: number,
  backup: ValidatedBackup,
  mode: RestoreMode,
  now = new Date(),
  photos: ReadonlyMap<string, number> = new Map(),
): Promise<RestoreSummary> {
  if (mode === "replace") requireWholeBackup(backup);
  for (let attempt = 1; ; attempt++) {
    const { statements, summary } = await planRestore(db, userId, backup, mode, photos, now);
    try {
      if (statements.length) await db.batch(statements);
      return summary;
    } catch (err) {
      // Another write took one of the planned ids. Nothing was saved, so plan again.
      const taken = err instanceof Error && /UNIQUE constraint failed: \w+\.id\b/.test(err.message);
      if (!taken || attempt === 3) throw err;
    }
  }
}
