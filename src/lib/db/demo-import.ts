import type { DemoBag } from "../../shared/demo-bags";

// Roaster and origin names are NOCASE in the database, which folds ASCII only.
const foldAscii = (s: string | null | undefined) => (s ?? "").replace(/[A-Z]/g, (c) => c.toLowerCase());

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

interface ExistingBag extends BagIdentity {
  id: number;
  has_photo: number;
}

/** `photo` says whether the demo's photo may be uploaded, so one already in the account is never replaced. */
export interface ImportedBag {
  id: number;
  key: string;
  photo: boolean;
}

async function listExisting(db: D1Database, userId: number): Promise<ExistingBag[]> {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.name, b.roast_date, b.region, b.producer, b.farm, b.amount_g, r.name AS roaster, o.name AS origin,
              b.image_key IS NOT NULL AS has_photo,
              (SELECT json_group_array(json_object('kind', t.kind, 'name', t.name))
                 FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.bag_id = b.id AND bt.user_id = b.user_id) AS tags
         FROM bags b LEFT JOIN roasters r ON r.id = b.roaster_id LEFT JOIN origins o ON o.id = b.origin_id
        WHERE b.user_id = ? ORDER BY b.id`,
    )
    .bind(userId)
    .all<Omit<ExistingBag, "tags"> & { tags: string }>();
  return results.map((row) => ({ ...row, tags: JSON.parse(row.tags) }));
}

function partitionBags(existing: ExistingBag[], bags: DemoBag[]) {
  const byKey = new Map<string, ExistingBag[]>();
  for (const row of existing) {
    const k = bagKey(row);
    const list = byKey.get(k);
    if (list) list.push(row);
    else byKey.set(k, [row]);
  }
  const matched = new Map<number, Omit<ImportedBag, "key">>();
  const toInsert: { index: number; bag: DemoBag }[] = [];
  for (let i = 0; i < bags.length; i++) {
    const row = byKey.get(bagKey(bags[i]))?.shift();
    if (row) matched.set(i, { id: row.id, photo: !row.has_photo });
    else toInsert.push({ index: i, bag: bags[i] });
  }
  return { matched, toInsert };
}

const answer = (matched: Map<number, Omit<ImportedBag, "key">>, bags: DemoBag[]): ImportedBag[] =>
  bags.flatMap((b, i) => {
    const bag = matched.get(i);
    return bag ? [{ ...bag, key: b.key }] : [];
  });

/**
 * Copies the bags someone added in the demo into their account, skipping those
 * already there (same name, roast date, weight, roaster, places, processes and
 * varieties) so repeated imports stay idempotent.
 * One statement per table however many bags there are, since D1 limits queries per request.
 */
export async function importDemoBags(
  db: D1Database,
  userId: number,
  bags: DemoBag[],
  now = Date.now(),
): Promise<ImportedBag[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await listExisting(db, userId);
    const { matched, toInsert } = partitionBags(existing, bags);
    if (!toInsert.length) return answer(matched, bags);

    // The stamp marks this import's rows, and with the count and newest id keeps a concurrent request from inserting them twice.
    const seen = `${existing.length}:${existing.at(-1)?.id ?? 0}`;
    const stamp = `${new Date(now).toISOString().slice(0, 23).replace("T", " ")}${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}`;
    const insertBags = toInsert.map((entry) => entry.bag);
    const json = JSON.stringify(insertBags);
    const each = "json_each(?1) j";
    const field = (name: string) => `j.value ->> '$.${name}'`;
    const first = "(SELECT min(id) FROM bags WHERE user_id = ?2 AND created_at = ?3)";
    const tags = `json_each(?1) j, json_each(j.value, '$.tags') t`;

    const results = await db.batch<{ id: number }>([
      db
        .prepare(
          `INSERT INTO roasters (user_id, name, rest_min_days) SELECT DISTINCT ?2, ${field("roaster")}, ${field("roaster_rest")} FROM ${each} WHERE ${field("roaster")} IS NOT NULL ON CONFLICT DO NOTHING`,
        )
        .bind(json, userId),
      db
        .prepare(
          `INSERT INTO origins (user_id, name) SELECT DISTINCT ?2, ${field("origin")} FROM ${each} WHERE ${field("origin")} IS NOT NULL ON CONFLICT DO NOTHING`,
        )
        .bind(json, userId),
      db
        .prepare(
          `INSERT INTO tags (user_id, kind, name, family) SELECT DISTINCT ?2, t.value ->> '$.kind', t.value ->> '$.name', t.value ->> '$.family' FROM ${tags} WHERE true ON CONFLICT DO NOTHING`,
        )
        .bind(json, userId),
      db
        .prepare(
          `INSERT INTO bags (id, user_id, name, state, caffeine, decaf_method, low_caf_reason, product_url, roaster_id, origin_id, region, producer, farm,
                             amount_g, roast_date, roast_level, agtron, rest_days, opened_on, emptied_on, created_at)
           SELECT (SELECT COALESCE(max(id), 0) FROM bags) + 1 + j.key, ?2, ${field("name")}, ${field("state")}, ${field("caffeine")}, ${field("decaf_method")}, ${field("low_caf_reason")},
                  ${field("product_url")}, (SELECT id FROM roasters WHERE user_id = ?2 AND name = ${field("roaster")}), (SELECT id FROM origins WHERE user_id = ?2 AND name = ${field("origin")}),
                  ${field("region")}, ${field("producer")}, ${field("farm")}, ${field("amount_g")}, ${field("roast_date")}, ${field("roast_level")}, ${field("agtron")}, ${field("rest_days")},
                  ${field("opened_on")}, ${field("emptied_on")}, ?3
             FROM ${each}
            WHERE (SELECT count(*) || ':' || COALESCE(max(id), 0) FROM bags WHERE user_id = ?2 AND created_at IS NOT ?3) = ?4
            ORDER BY j.key
           RETURNING id`,
        )
        .bind(json, userId, stamp, seen),
      db
        .prepare(
          `INSERT OR IGNORE INTO bag_tags (user_id, bag_id, tag_id, position)
           SELECT ?2, ${first} + j.key, (SELECT id FROM tags WHERE user_id = ?2 AND kind = t.value ->> '$.kind' AND name = t.value ->> '$.name'),
                  CASE WHEN t.value ->> '$.kind' = 'tasting_note' THEN t.key END FROM ${tags} WHERE ${first} IS NOT NULL`,
        )
        .bind(json, userId, stamp),
      db
        .prepare(
          `INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before, mode)
           SELECT ?2, ${first} + j.key, f.value ->> '$.started_on', f.value ->> '$.ended_on', f.value ->> '$.state_before', f.value ->> '$.mode'
             FROM json_each(?1) j, json_each(j.value, '$.freezes') f WHERE ${first} IS NOT NULL`,
        )
        .bind(json, userId, stamp),
      db
        .prepare(
          `INSERT INTO bag_notes (user_id, bag_id, body, created_at)
           SELECT ?2, ${first} + j.key, n.value ->> '$.body', min(n.value ->> '$.created_at', ?4)
             FROM json_each(?1) j, json_each(j.value, '$.notes') n WHERE ${first} IS NOT NULL`,
        )
        .bind(json, userId, stamp, new Date(now).toISOString()),
    ]);
    const ids = results[3].results.map((r) => r.id).sort((a, b) => a - b);
    if (ids.length === toInsert.length) {
      for (let i = 0; i < toInsert.length; i++) matched.set(toInsert[i].index, { id: ids[i], photo: true });
      return answer(matched, bags);
    }
  }

  // Final fallback after concurrent writes: resolve all bags against existing rows.
  return answer(partitionBags(await listExisting(db, userId), bags).matched, bags);
}
