import { notFound } from "./errors";
import { familySql } from "./family";

const KEEP_DAYS = 30;
const COLUMNS = [
  "name",
  "state",
  "caffeine",
  "decaf_method",
  "low_caf_reason",
  "product_url",
  "region",
  "producer",
  "farm",
  "amount_g",
  "roast_date",
  "roast_level",
  "agtron",
  "rest_days",
  "opened_on",
  "emptied_on",
  "item_cents",
  "created_at",
];

export interface DeletedBag {
  id: number;
  name: string;
  roaster: string | null;
  origin: string | null;
  deleted_at: string;
}

/** Moves a bag, its tags, freezes and notes to Recently deleted. */
export async function deleteBag(db: D1Database, userId: number, id: number, now = Date.now()): Promise<number> {
  const [moved] = await db.batch([
    db
      .prepare(
        `INSERT INTO deleted_bags (bag_id, user_id, image_key, image_bytes, deleted_at, bag)
         SELECT b.id, b.user_id, b.image_key, b.image_bytes, ?, json_object(
           ${COLUMNS.map((c) => `'${c}', b.${c}`).join(", ")}, 'order_id', b.order_id,
           'roaster', (SELECT name FROM roasters WHERE id = b.roaster_id), 'roaster_rest', (SELECT rest_min_days FROM roasters WHERE id = b.roaster_id), 'origin', (SELECT name FROM origins WHERE id = b.origin_id),
           'tags', json((SELECT json_group_array(json_object('kind', t.kind, 'name', t.name, 'family', t.family, 'position', bt.position)) FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.bag_id = b.id)),
           'freezes', json((SELECT json_group_array(json_object('started_on', f.started_on, 'ended_on', f.ended_on, 'state_before', f.state_before, 'mode', f.mode)) FROM freezes f WHERE f.bag_id = b.id)))
         FROM bags b WHERE b.user_id = ? AND b.id = ?`,
      )
      .bind(new Date(now).toISOString(), userId, id),
    // The newest row is the one just added. An older one can have the same bag_id.
    db
      .prepare(
        `INSERT INTO deleted_notes (user_id, deleted_bag_id, body, created_at)
         SELECT n.user_id, (SELECT max(id) FROM deleted_bags WHERE user_id = ?1 AND bag_id = ?2), n.body, n.created_at
           FROM bag_notes n WHERE n.user_id = ?1 AND n.bag_id = ?2 ORDER BY n.id`,
      )
      .bind(userId, id),
    db.prepare("DELETE FROM bag_tags WHERE user_id = ? AND bag_id = ?").bind(userId, id),
    db.prepare("DELETE FROM freezes WHERE user_id = ? AND bag_id = ?").bind(userId, id),
    db.prepare("DELETE FROM bag_notes WHERE user_id = ? AND bag_id = ?").bind(userId, id),
    db.prepare("DELETE FROM bags WHERE user_id = ? AND id = ?").bind(userId, id),
  ]);
  if (moved.meta.changes === 0) throw notFound("Bag");
  return moved.meta.last_row_id;
}

export async function listDeletedBags(db: D1Database, userId: number): Promise<DeletedBag[]> {
  const { results } = await db
    .prepare(
      `SELECT id, bag ->> 'name' AS name, bag ->> 'roaster' AS roaster, bag ->> 'origin' AS origin, deleted_at
         FROM deleted_bags WHERE user_id = ? ORDER BY deleted_at DESC, id DESC`,
    )
    .bind(userId)
    .all<DeletedBag>();
  return results;
}

/**
 * Puts a deleted bag back, under its old id unless a newer bag has it. `id` is the deleted row's own.
 * Every step reads from that row, which the last one removes, so running it twice can't make two.
 */
export async function restoreBag(db: D1Database, userId: number, id: number): Promise<void> {
  const from = "FROM deleted_bags d WHERE d.user_id = ?1 AND d.id = ?2";
  const eachTag = "FROM deleted_bags d, json_each(d.bag, '$.tags') j";
  const step = (sql: string) => db.prepare(sql).bind(userId, id);
  const results = await db.batch([
    step(
      `INSERT INTO roasters (user_id, name, rest_min_days) SELECT d.user_id, d.bag ->> 'roaster', d.bag ->> 'roaster_rest' ${from} AND d.bag ->> 'roaster' IS NOT NULL ON CONFLICT (user_id, name) DO NOTHING`,
    ),
    step(
      `INSERT INTO origins (user_id, name) SELECT d.user_id, d.bag ->> 'origin' ${from} AND d.bag ->> 'origin' IS NOT NULL ON CONFLICT (user_id, name) DO NOTHING`,
    ),
    step(
      `INSERT INTO tags (user_id, kind, name, family) SELECT d.user_id, j.value ->> 'kind', j.value ->> 'name', ${familySql("j.value ->> 'family'", "j.value ->> 'name'")} ${eachTag} WHERE d.user_id = ?1 AND d.id = ?2 ON CONFLICT (user_id, kind, name) DO NOTHING`,
    ),
    step(
      `INSERT INTO bags (id, user_id, image_key, image_bytes, roaster_id, origin_id, order_id, ${COLUMNS.join(", ")})
       SELECT CASE WHEN EXISTS (SELECT 1 FROM bags WHERE id = d.bag_id) THEN NULL ELSE d.bag_id END, d.user_id, d.image_key, d.image_bytes,
              (SELECT id FROM roasters WHERE user_id = d.user_id AND name = d.bag ->> 'roaster'),
              (SELECT id FROM origins WHERE user_id = d.user_id AND name = d.bag ->> 'origin'),
              (SELECT id FROM orders WHERE user_id = d.user_id AND id = d.bag ->> 'order_id'),
              ${COLUMNS.map((c) => `d.bag ->> '${c}'`).join(", ")} ${from}`,
    ),
    step("UPDATE deleted_bags SET bag_id = last_insert_rowid() WHERE user_id = ?1 AND id = ?2"),
    // Bags deleted before notes had a position get them back in alphabetical order.
    step(
      `INSERT INTO bag_tags (user_id, bag_id, tag_id, position) SELECT d.user_id, d.bag_id, t.id, CASE WHEN t.kind = 'tasting_note' THEN row_number() OVER (ORDER BY j.value ->> 'position' IS NULL, j.value ->> 'position', t.name COLLATE NOCASE) - 1 END ${eachTag} JOIN tags t ON t.user_id = d.user_id AND t.kind = j.value ->> 'kind' AND t.name = j.value ->> 'name' WHERE d.user_id = ?1 AND d.id = ?2`,
    ),
    step(
      `INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before, mode) SELECT d.user_id, d.bag_id, j.value ->> 'started_on', j.value ->> 'ended_on', j.value ->> 'state_before', j.value ->> 'mode' FROM deleted_bags d, json_each(d.bag, '$.freezes') j WHERE d.user_id = ?1 AND d.id = ?2`,
    ),
    step(
      "INSERT INTO bag_notes (user_id, bag_id, body, created_at) SELECT d.user_id, d.bag_id, n.body, n.created_at FROM deleted_bags d JOIN deleted_notes n ON n.deleted_bag_id = d.id WHERE d.user_id = ?1 AND d.id = ?2 ORDER BY n.id",
    ),
    step("DELETE FROM deleted_notes WHERE user_id = ?1 AND deleted_bag_id = ?2"),
    step("DELETE FROM deleted_bags WHERE user_id = ?1 AND id = ?2"),
  ]);
  if (results.at(-1)!.meta.changes === 0) throw notFound("Deleted bag");
}

/** Clears bags deleted more than 30 days ago, along with their photos. */
export async function purgeDeletedBags(db: D1Database, bucket: R2Bucket, now = Date.now()) {
  const before = new Date(now - KEEP_DAYS * 86_400_000).toISOString();
  const { results } = await db
    .prepare("SELECT id, image_key FROM deleted_bags WHERE deleted_at < ? LIMIT 500")
    .bind(before)
    .all<{ id: number; image_key: string | null }>();
  if (!results.length) return;
  const keys = results.flatMap((r) => r.image_key ?? []);
  if (keys.length) await bucket.delete(keys);
  await db
    .prepare("DELETE FROM deleted_bags WHERE id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(results.map((r) => r.id)))
    .run();
}
