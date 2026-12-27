import type { DemoBag } from "../../shared/demo-bags";

const pairKey = (name: string | null | undefined, roastDate: string | null | undefined) =>
  `${name || ""}\u0000${roastDate || ""}`;

interface ExistingBag {
  id: number;
  name: string | null;
  roast_date: string | null;
}

async function listExisting(db: D1Database, userId: number): Promise<ExistingBag[]> {
  const { results } = await db
    .prepare("SELECT id, name, roast_date FROM bags WHERE user_id = ? ORDER BY id")
    .bind(userId)
    .all<ExistingBag>();
  return results;
}

function partitionBags(existing: ExistingBag[], bags: DemoBag[]) {
  const byPair = new Map<string, number[]>();
  for (const row of existing) {
    const k = pairKey(row.name, row.roast_date);
    const list = byPair.get(k);
    if (list) list.push(row.id);
    else byPair.set(k, [row.id]);
  }
  const used = new Map<string, number>();
  const matched = new Map<number, number>();
  const toInsert: { index: number; bag: DemoBag }[] = [];
  for (let i = 0; i < bags.length; i++) {
    const k = pairKey(bags[i].name, bags[i].roast_date);
    const ids = byPair.get(k);
    if (ids?.length) {
      const offset = used.get(k) ?? 0;
      matched.set(i, ids[Math.min(offset, ids.length - 1)]);
      used.set(k, offset + 1);
    } else {
      toInsert.push({ index: i, bag: bags[i] });
    }
  }
  return { matched, toInsert };
}

/**
 * Copies the bags someone added in the demo into their account, skipping any
 * bag whose (name, roast_date) already exists for this user so repeated imports
 * stay idempotent.
 * One statement per table however many bags there are, since D1 limits queries per request.
 */
export async function importDemoBags(
  db: D1Database,
  userId: number,
  bags: DemoBag[],
  now = Date.now(),
): Promise<{ id: number; key: string }[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await listExisting(db, userId);
    const { matched, toInsert } = partitionBags(existing, bags);
    if (!toInsert.length) {
      return bags.map((b, i) => ({ id: matched.get(i)!, key: b.key }));
    }

    // Marks this import's rows, so a concurrent request that races past the check above inserts nothing.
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
            WHERE NOT EXISTS (
              SELECT 1 FROM json_each(?1) k
              JOIN bags b ON b.user_id = ?2
                AND COALESCE(b.name, '') = COALESCE(k.value ->> '$.name', '')
                AND COALESCE(b.roast_date, '') = COALESCE(k.value ->> '$.roast_date', '')
                AND b.created_at <> ?3
            )
            ORDER BY j.key
           RETURNING id`,
        )
        .bind(json, userId, stamp),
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
      for (let i = 0; i < toInsert.length; i++) matched.set(toInsert[i].index, ids[i]);
      return bags.map((b, i) => ({ id: matched.get(i)!, key: b.key }));
    }
  }

  // Final fallback after concurrent writes: resolve all bags against existing rows.
  const existing = await listExisting(db, userId);
  const { matched } = partitionBags(existing, bags);
  return bags.flatMap((b, i) => {
    const id = matched.get(i);
    return id !== undefined ? [{ id, key: b.key }] : [];
  });
}
