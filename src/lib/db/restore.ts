import type { RestoreMode, ValidatedBackup } from "../../shared/backup";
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

/**
 * Restores a validated Off Roast JSON backup into `userId`'s account.
 * Uses single-statement-per-table `json_each` writes inside `db.batch()` to stay within D1 limits,
 * remaps all foreign keys safely, and strips any `image_key` that does not belong to `userId`.
 */
export async function restoreBackup(
  db: D1Database,
  userId: number,
  backup: ValidatedBackup,
  mode: RestoreMode,
  now = new Date(),
): Promise<RestoreSummary> {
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

  const roasters = backup.roasters ?? [];
  const origins = backup.origins ?? [];
  const tags = backup.tags ?? [];
  const sellers = backup.sellers ?? [];
  const subscriptions = backup.subscriptions ?? [];
  const orders = backup.orders ?? [];
  const bags = backup.bags ?? [];
  const bagTags = backup.bag_tags ?? [];
  const freezes = backup.freezes ?? [];
  const bagNotes = backup.bag_notes ?? [];

  // Phase 1: In replace mode, clear user's structured data; in merge mode, read existing state for idempotency.
  let existingSubRows: {
    id: number;
    seller_id: number;
    name: string | null;
    bags_per_box: number;
    price_cents: number;
    shipping_cents: number;
    tax_cents: number;
    active: number;
    ended: number;
  }[] = [];
  let existingOrderRows: {
    id: number;
    seller_id: number | null;
    subscription_id: number | null;
    ordered_on: string;
    items_cents: number | null;
    shipping_cents: number;
    tax_cents: number;
    discount_cents: number;
    total_cents: number;
    note: string | null;
  }[] = [];
  let existingBagRows: (BagIdentity & { id: number })[] = [];
  let existingFreezeKeys = new Set<string>();
  let existingNoteKeys = new Set<string>();
  let existingRoasterNames = new Set<string>();
  let existingOriginNames = new Set<string>();
  let existingTagKeys = new Set<string>();

  if (mode === "replace") {
    await db.batch(
      REPLACE_CLEAR_TABLES.map((table) => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId)),
    );
  } else {
    const [rRes, oRes, tRes, sRes, ordRes, bRes, fRes, nRes] = await db.batch([
      db.prepare("SELECT name FROM roasters WHERE user_id = ?").bind(userId),
      db.prepare("SELECT name FROM origins WHERE user_id = ?").bind(userId),
      db.prepare("SELECT kind, name FROM tags WHERE user_id = ?").bind(userId),
      db
        .prepare(
          "SELECT id, seller_id, name, bags_per_box, price_cents, shipping_cents, tax_cents, active, ended FROM subscriptions WHERE user_id = ? ORDER BY id",
        )
        .bind(userId),
      db
        .prepare(
          "SELECT id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note FROM orders WHERE user_id = ? ORDER BY id",
        )
        .bind(userId),
      db
        .prepare(
          `SELECT b.id, b.name, b.roast_date, b.region, b.producer, b.farm, b.amount_g,
                  r.name AS roaster, o.name AS origin,
                  (SELECT json_group_array(json_object('kind', t.kind, 'name', t.name))
                     FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id
                    WHERE bt.bag_id = b.id AND bt.user_id = b.user_id) AS tags
             FROM bags b
             LEFT JOIN roasters r ON r.id = b.roaster_id
             LEFT JOIN origins o ON o.id = b.origin_id
            WHERE b.user_id = ? ORDER BY b.id`,
        )
        .bind(userId),
      db.prepare("SELECT bag_id, started_on, ended_on, state_before, mode FROM freezes WHERE user_id = ?").bind(userId),
      db.prepare("SELECT bag_id, body, created_at FROM bag_notes WHERE user_id = ?").bind(userId),
    ]);

    existingRoasterNames = new Set((rRes.results as { name: string }[]).map((r) => foldAscii(r.name)));
    existingOriginNames = new Set((oRes.results as { name: string }[]).map((o) => foldAscii(o.name)));
    existingTagKeys = new Set(
      (tRes.results as { kind: string; name: string }[]).map((t) => `${t.kind}\0${foldAscii(t.name)}`),
    );
    existingSubRows = sRes.results as typeof existingSubRows;
    existingOrderRows = ordRes.results as typeof existingOrderRows;
    existingBagRows = (bRes.results as (Omit<BagIdentity, "tags"> & { id: number; tags: string })[]).map((row) => ({
      ...row,
      tags: JSON.parse(row.tags) as { kind: string; name: string }[],
    }));
    existingFreezeKeys = new Set(
      (
        fRes.results as {
          bag_id: number;
          started_on: string;
          ended_on: string | null;
          state_before: string;
          mode: string;
        }[]
      ).map(freezeKey),
    );
    existingNoteKeys = new Set(
      (nRes.results as { bag_id: number; body: string; created_at: string | null }[]).map(noteKey),
    );
  }

  // Phase 2: Insert lookup tables (roasters, origins, tags, sellers) and fetch resolved IDs in one batch.
  const lookupStmts: D1PreparedStatement[] = [];
  if (roasters.length) {
    const seen = new Set<string>();
    const uniqueRoasters = roasters.filter((r) => {
      const k = foldAscii(r.name);
      if (seen.has(k)) return false;
      seen.add(k);
      if (existingRoasterNames.has(k)) skipped.roasters += 1;
      else added.roasters += 1;
      return true;
    });
    lookupStmts.push(
      db
        .prepare(
          `INSERT INTO roasters (user_id, name, rest_min_days)
           SELECT ?2, j.value ->> '$.name', j.value ->> '$.rest_min_days'
             FROM json_each(?1) j
            WHERE true
           ON CONFLICT (user_id, name) DO NOTHING`,
        )
        .bind(JSON.stringify(uniqueRoasters), userId),
    );
  }
  if (origins.length) {
    const seen = new Set<string>();
    const uniqueOrigins = origins.filter((o) => {
      const k = foldAscii(o.name);
      if (seen.has(k)) return false;
      seen.add(k);
      if (existingOriginNames.has(k)) skipped.origins += 1;
      else added.origins += 1;
      return true;
    });
    lookupStmts.push(
      db
        .prepare(
          `INSERT INTO origins (user_id, name)
           SELECT ?2, j.value ->> '$.name'
             FROM json_each(?1) j
            WHERE true
           ON CONFLICT (user_id, name) DO NOTHING`,
        )
        .bind(JSON.stringify(uniqueOrigins), userId),
    );
  }
  if (tags.length) {
    const seen = new Set<string>();
    const uniqueTags = tags.filter((t) => {
      const k = `${t.kind}\0${foldAscii(t.name)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      if (existingTagKeys.has(k)) skipped.tags += 1;
      else added.tags += 1;
      return true;
    });
    lookupStmts.push(
      db
        .prepare(
          `INSERT INTO tags (user_id, kind, name, family)
           SELECT ?2, j.value ->> '$.kind', j.value ->> '$.name', j.value ->> '$.family'
             FROM json_each(?1) j
            WHERE true
           ON CONFLICT (user_id, kind, name) DO NOTHING`,
        )
        .bind(JSON.stringify(uniqueTags), userId),
    );
  }
  if (sellers.length) {
    lookupStmts.push(
      db
        .prepare(
          `INSERT INTO sellers (user_id, name)
           SELECT ?2, j.value ->> '$.name'
             FROM json_each(?1) j
            WHERE true
           ON CONFLICT (user_id, name) DO NOTHING`,
        )
        .bind(JSON.stringify(sellers), userId),
    );
  }

  const roasterSelectIdx = lookupStmts.length;
  lookupStmts.push(db.prepare("SELECT id, name FROM roasters WHERE user_id = ?").bind(userId));
  lookupStmts.push(db.prepare("SELECT id, name FROM origins WHERE user_id = ?").bind(userId));
  lookupStmts.push(db.prepare("SELECT id, kind, name FROM tags WHERE user_id = ?").bind(userId));
  lookupStmts.push(db.prepare("SELECT id, name FROM sellers WHERE user_id = ?").bind(userId));

  const lookupResults = await db.batch(lookupStmts);
  const roasterByName = new Map(
    (lookupResults[roasterSelectIdx].results as { id: number; name: string }[]).map((r) => [foldAscii(r.name), r.id]),
  );
  const originByName = new Map(
    (lookupResults[roasterSelectIdx + 1].results as { id: number; name: string }[]).map((o) => [
      foldAscii(o.name),
      o.id,
    ]),
  );
  const tagByKey = new Map(
    (lookupResults[roasterSelectIdx + 2].results as { id: number; kind: string; name: string }[]).map((t) => [
      `${t.kind}\0${foldAscii(t.name)}`,
      t.id,
    ]),
  );
  const sellerByName = new Map(
    (lookupResults[roasterSelectIdx + 3].results as { id: number; name: string }[]).map((s) => [
      foldAscii(s.name),
      s.id,
    ]),
  );

  // Map backup IDs -> DB IDs for lookup tables.
  const roasterIdMap = new Map<number, number>();
  const backupRoasterName = new Map<number, string>();
  for (const r of roasters) {
    const dbId = roasterByName.get(foldAscii(r.name));
    if (dbId !== undefined) roasterIdMap.set(r.id, dbId);
    backupRoasterName.set(r.id, r.name);
  }

  const originIdMap = new Map<number, number>();
  const backupOriginName = new Map<number, string>();
  for (const o of origins) {
    const dbId = originByName.get(foldAscii(o.name));
    if (dbId !== undefined) originIdMap.set(o.id, dbId);
    backupOriginName.set(o.id, o.name);
  }

  const tagIdMap = new Map<number, number>();
  const backupTagById = new Map<number, { kind: string; name: string }>();
  for (const t of tags) {
    const dbId = tagByKey.get(`${t.kind}\0${foldAscii(t.name)}`);
    if (dbId !== undefined) tagIdMap.set(t.id, dbId);
    backupTagById.set(t.id, { kind: t.kind, name: t.name });
  }

  const sellerIdMap = new Map<number, number>();
  for (const s of sellers) {
    const dbId = sellerByName.get(foldAscii(s.name));
    if (dbId !== undefined) sellerIdMap.set(s.id, dbId);
  }

  // Phase 3: Subscriptions and Orders (remapping seller_id and subscription_id).
  const subIdMap = new Map<number, number>();
  if (subscriptions.length) {
    const existingSubsByKey = new Map<string, number[]>();
    for (const s of existingSubRows) {
      const k = subscriptionKey(s);
      const list = existingSubsByKey.get(k);
      if (list) list.push(s.id);
      else existingSubsByKey.set(k, [s.id]);
    }
    const toInsertSubs: {
      backupId: number;
      seller_id: number;
      name: string | null;
      bags_per_box: number;
      price_cents: number;
      shipping_cents: number;
      tax_cents: number;
      active: number;
      ended: number;
    }[] = [];

    for (const sub of subscriptions) {
      const sellerDbId = sellerIdMap.get(sub.seller_id);
      if (sellerDbId === undefined) continue;
      const mapped = {
        seller_id: sellerDbId,
        name: sub.name,
        bags_per_box: sub.bags_per_box,
        price_cents: sub.price_cents,
        shipping_cents: sub.shipping_cents,
        tax_cents: sub.tax_cents,
        active: sub.active,
        ended: sub.ended,
      };
      const existingId = existingSubsByKey.get(subscriptionKey(mapped))?.shift();
      if (existingId !== undefined) {
        subIdMap.set(sub.id, existingId);
      } else {
        toInsertSubs.push({ backupId: sub.id, ...mapped });
      }
    }

    if (toInsertSubs.length) {
      const { results } = await db
        .prepare(
          `INSERT INTO subscriptions (user_id, seller_id, name, bags_per_box, price_cents, shipping_cents, tax_cents, active, ended)
           SELECT ?2, CAST(j.value ->> '$.seller_id' AS INTEGER), j.value ->> '$.name',
                  CAST(j.value ->> '$.bags_per_box' AS INTEGER), CAST(j.value ->> '$.price_cents' AS INTEGER),
                  CAST(j.value ->> '$.shipping_cents' AS INTEGER), CAST(j.value ->> '$.tax_cents' AS INTEGER),
                  CAST(j.value ->> '$.active' AS INTEGER), CAST(j.value ->> '$.ended' AS INTEGER)
             FROM json_each(?1) j
            ORDER BY j.key
           RETURNING id`,
        )
        .bind(JSON.stringify(toInsertSubs), userId)
        .all<{ id: number }>();
      for (let i = 0; i < toInsertSubs.length && i < results.length; i++) {
        subIdMap.set(toInsertSubs[i].backupId, results[i].id);
      }
    }
  }

  const orderIdMap = new Map<number, number>();
  if (orders.length) {
    const existingOrdersByKey = new Map<string, number[]>();
    for (const o of existingOrderRows) {
      const k = orderKey(o);
      const list = existingOrdersByKey.get(k);
      if (list) list.push(o.id);
      else existingOrdersByKey.set(k, [o.id]);
    }
    const toInsertOrders: {
      backupId: number;
      seller_id: number | null;
      subscription_id: number | null;
      ordered_on: string;
      items_cents: number | null;
      shipping_cents: number;
      tax_cents: number;
      discount_cents: number;
      total_cents: number;
      note: string | null;
    }[] = [];

    for (const order of orders) {
      const mapped = {
        seller_id: order.seller_id !== null ? (sellerIdMap.get(order.seller_id) ?? null) : null,
        subscription_id: order.subscription_id !== null ? (subIdMap.get(order.subscription_id) ?? null) : null,
        ordered_on: order.ordered_on,
        items_cents: order.items_cents,
        shipping_cents: order.shipping_cents,
        tax_cents: order.tax_cents,
        discount_cents: order.discount_cents,
        total_cents: order.total_cents,
        note: order.note,
      };
      const existingId = existingOrdersByKey.get(orderKey(mapped))?.shift();
      if (existingId !== undefined) {
        orderIdMap.set(order.id, existingId);
        skipped.orders += 1;
      } else {
        toInsertOrders.push({ backupId: order.id, ...mapped });
      }
    }

    if (toInsertOrders.length) {
      const { results } = await db
        .prepare(
          `INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note)
           SELECT ?2, j.value ->> '$.seller_id', j.value ->> '$.subscription_id', j.value ->> '$.ordered_on',
                  j.value ->> '$.items_cents', CAST(j.value ->> '$.shipping_cents' AS INTEGER),
                  CAST(j.value ->> '$.tax_cents' AS INTEGER), CAST(j.value ->> '$.discount_cents' AS INTEGER),
                  CAST(j.value ->> '$.total_cents' AS INTEGER), j.value ->> '$.note'
             FROM json_each(?1) j
            ORDER BY j.key
           RETURNING id`,
        )
        .bind(JSON.stringify(toInsertOrders), userId)
        .all<{ id: number }>();
      for (let i = 0; i < toInsertOrders.length && i < results.length; i++) {
        orderIdMap.set(toInsertOrders[i].backupId, results[i].id);
      }
      added.orders += toInsertOrders.length;
    }
  }

  // Phase 4: Bags (idempotent match in merge mode, remapping roaster_id, origin_id, order_id, and sanitizing image_key).
  const bagIdMap = new Map<number, number>();
  if (bags.length) {
    const tagsByBackupBag = new Map<number, { kind: string; name: string }[]>();
    for (const bt of bagTags) {
      const tag = backupTagById.get(bt.tag_id);
      if (!tag) continue;
      const list = tagsByBackupBag.get(bt.bag_id);
      if (list) list.push(tag);
      else tagsByBackupBag.set(bt.bag_id, [tag]);
    }

    const existingBagsByKey = new Map<string, number[]>();
    for (const row of existingBagRows) {
      const k = bagKey(row);
      const list = existingBagsByKey.get(k);
      if (list) list.push(row.id);
      else existingBagsByKey.set(k, [row.id]);
    }

    const toInsertBags: {
      backupId: number;
      name: string;
      state: string;
      caffeine: string;
      decaf_method: string | null;
      low_caf_reason: string | null;
      product_url: string | null;
      image_key: string | null;
      roaster_id: number | null;
      origin_id: number | null;
      region: string | null;
      producer: string | null;
      farm: string | null;
      amount_g: number;
      roast_date: string | null;
      roast_level: string | null;
      agtron: number | null;
      rest_days: number | null;
      opened_on: string | null;
      emptied_on: string | null;
      order_id: number | null;
      item_cents: number | null;
      created_at: string;
      updated_at: string;
    }[] = [];

    for (const bag of bags) {
      const identity: BagIdentity = {
        name: bag.name,
        roast_date: bag.roast_date,
        roaster: bag.roaster_id !== null ? (backupRoasterName.get(bag.roaster_id) ?? null) : null,
        origin: bag.origin_id !== null ? (backupOriginName.get(bag.origin_id) ?? null) : null,
        region: bag.region,
        producer: bag.producer,
        farm: bag.farm,
        amount_g: bag.amount_g,
        tags: tagsByBackupBag.get(bag.id) ?? [],
      };
      const existingId = existingBagsByKey.get(bagKey(identity))?.shift();
      if (existingId !== undefined) {
        bagIdMap.set(bag.id, existingId);
        skipped.bags += 1;
      } else {
        toInsertBags.push({
          backupId: bag.id,
          name: bag.name,
          state: bag.state,
          caffeine: bag.caffeine,
          decaf_method: bag.decaf_method,
          low_caf_reason: bag.low_caf_reason,
          product_url: bag.product_url,
          image_key: sanitizeImageKey(bag.image_key, userId),
          roaster_id: bag.roaster_id !== null ? (roasterIdMap.get(bag.roaster_id) ?? null) : null,
          origin_id: bag.origin_id !== null ? (originIdMap.get(bag.origin_id) ?? null) : null,
          region: bag.region,
          producer: bag.producer,
          farm: bag.farm,
          amount_g: bag.amount_g,
          roast_date: bag.roast_date,
          roast_level: bag.roast_level,
          agtron: bag.agtron,
          rest_days: bag.rest_days,
          opened_on: bag.opened_on,
          emptied_on: bag.emptied_on,
          order_id: bag.order_id !== null ? (orderIdMap.get(bag.order_id) ?? null) : null,
          item_cents: bag.item_cents,
          created_at: bag.created_at ?? nowSql,
          updated_at: bag.updated_at ?? nowSql,
        });
      }
    }

    if (toInsertBags.length) {
      const { results } = await db
        .prepare(
          `INSERT INTO bags (
             user_id, name, state, caffeine, decaf_method, low_caf_reason, product_url, image_key,
             roaster_id, origin_id, region, producer, farm, amount_g, roast_date, roast_level,
             agtron, rest_days, opened_on, emptied_on, order_id, item_cents, created_at, updated_at
           )
           SELECT ?2, j.value ->> '$.name', j.value ->> '$.state', j.value ->> '$.caffeine',
                  j.value ->> '$.decaf_method', j.value ->> '$.low_caf_reason', j.value ->> '$.product_url',
                  j.value ->> '$.image_key', j.value ->> '$.roaster_id', j.value ->> '$.origin_id',
                  j.value ->> '$.region', j.value ->> '$.producer', j.value ->> '$.farm',
                  CAST(j.value ->> '$.amount_g' AS INTEGER), j.value ->> '$.roast_date', j.value ->> '$.roast_level',
                  j.value ->> '$.agtron', j.value ->> '$.rest_days', j.value ->> '$.opened_on',
                  j.value ->> '$.emptied_on', j.value ->> '$.order_id', j.value ->> '$.item_cents',
                  j.value ->> '$.created_at', j.value ->> '$.updated_at'
             FROM json_each(?1) j
            ORDER BY j.key
           RETURNING id`,
        )
        .bind(JSON.stringify(toInsertBags), userId)
        .all<{ id: number }>();
      for (let i = 0; i < toInsertBags.length && i < results.length; i++) {
        bagIdMap.set(toInsertBags[i].backupId, results[i].id);
      }
      added.bags += toInsertBags.length;
    }
  }

  // Phase 5: Child tables (bag_tags, freezes, bag_notes) and settings in one final batch.
  const finalStmts: D1PreparedStatement[] = [];

  const mappedBagTags: { bag_id: number; tag_id: number; position: number | null }[] = [];
  for (const bt of bagTags) {
    const bagDbId = bagIdMap.get(bt.bag_id);
    const tagDbId = tagIdMap.get(bt.tag_id);
    if (bagDbId === undefined || tagDbId === undefined) continue;
    mappedBagTags.push({ bag_id: bagDbId, tag_id: tagDbId, position: bt.position });
  }
  if (mappedBagTags.length) {
    finalStmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO bag_tags (user_id, bag_id, tag_id, position)
           SELECT ?2, CAST(j.value ->> '$.bag_id' AS INTEGER), CAST(j.value ->> '$.tag_id' AS INTEGER), j.value ->> '$.position'
             FROM json_each(?1) j`,
        )
        .bind(JSON.stringify(mappedBagTags), userId),
    );
  }

  const mappedFreezes: {
    bag_id: number;
    started_on: string;
    ended_on: string | null;
    state_before: string;
    mode: string;
  }[] = [];
  for (const f of freezes) {
    const bagDbId = bagIdMap.get(f.bag_id);
    if (bagDbId === undefined) continue;
    const row = {
      bag_id: bagDbId,
      started_on: f.started_on,
      ended_on: f.ended_on,
      state_before: f.state_before,
      mode: f.mode,
    };
    const k = freezeKey(row);
    if (existingFreezeKeys.has(k)) {
      skipped.freezes += 1;
    } else {
      existingFreezeKeys.add(k);
      mappedFreezes.push(row);
    }
  }
  if (mappedFreezes.length) {
    finalStmts.push(
      db
        .prepare(
          `INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before, mode)
           SELECT ?2, CAST(j.value ->> '$.bag_id' AS INTEGER), j.value ->> '$.started_on', j.value ->> '$.ended_on',
                  j.value ->> '$.state_before', j.value ->> '$.mode'
             FROM json_each(?1) j`,
        )
        .bind(JSON.stringify(mappedFreezes), userId),
    );
    added.freezes += mappedFreezes.length;
  }

  const mappedNotes: { bag_id: number; body: string; created_at: string }[] = [];
  for (const n of bagNotes) {
    const bagDbId = bagIdMap.get(n.bag_id);
    if (bagDbId === undefined) continue;
    const createdAt = n.created_at ?? nowIso;
    const k = noteKey({ bag_id: bagDbId, body: n.body, created_at: createdAt });
    if (existingNoteKeys.has(k)) {
      skipped.notes += 1;
    } else {
      existingNoteKeys.add(k);
      mappedNotes.push({ bag_id: bagDbId, body: n.body, created_at: createdAt });
    }
  }
  if (mappedNotes.length) {
    finalStmts.push(
      db
        .prepare(
          `INSERT INTO bag_notes (user_id, bag_id, body, created_at)
           SELECT ?2, CAST(j.value ->> '$.bag_id' AS INTEGER), j.value ->> '$.body', j.value ->> '$.created_at'
             FROM json_each(?1) j`,
        )
        .bind(JSON.stringify(mappedNotes), userId),
    );
    added.notes += mappedNotes.length;
  }

  const settingEntries = buildSettingsEntries(backup);
  if (settingEntries.length) {
    const onConflict =
      mode === "replace"
        ? "ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value"
        : "ON CONFLICT (user_id, key) DO NOTHING";
    finalStmts.push(
      db
        .prepare(
          `INSERT INTO settings (user_id, key, value)
           SELECT ?2, j.value ->> '$.key', j.value ->> '$.value'
             FROM json_each(?1) j
            WHERE true
           ${onConflict}`,
        )
        .bind(JSON.stringify(settingEntries), userId),
    );
    added.settings = settingEntries.length;
  }

  if (finalStmts.length) {
    await db.batch(finalStmts);
  }

  return { mode, added, skipped };
}
