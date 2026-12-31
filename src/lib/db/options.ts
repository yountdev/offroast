import { byName } from "../../shared/text-values";
import { readFamily } from "../../shared/enums";
import type { Family, MergeUndo, OptionTable, TagKind } from "../../shared/schemas";
import { formatWeightPresets, weightPresetsStatement } from "./bags";
import { badRequest, conflict, notFound } from "./errors";
import { familySql } from "./family";
import { aggregateRegions, aggregateTextValues } from "./provenance";

export interface OptionCount {
  id: number;
  name: string;
  bags: number;
}

export interface TagOption extends OptionCount {
  kind: TagKind;
  family: Family | null;
}

export interface RoasterOption extends OptionCount {
  rest_min_days: number | null;
}

export interface TextOption {
  name: string;
  bags: number;
}

export interface RegionOption extends TextOption {
  origin: string | null;
}

export interface Options {
  roasters: RoasterOption[];
  origins: OptionCount[];
  tags: TagOption[];
  producers: TextOption[];
  farms: TextOption[];
  regions: RegionOption[];
}

export interface PickerOptions {
  roasters: { name: string; rest_min_days: number | null }[];
  origins: { name: string }[];
  tags: { kind: TagKind; name: string; family: Family | null }[];
  producers: { name: string }[];
  farms: { name: string }[];
  regions: { name: string; origin: string | null }[];
}

export type OptionListScope = "roasters" | "origins" | TagKind;

interface BagTextRow {
  producer: string | null;
  farm: string | null;
  region: string | null;
  origin_id: number | null;
}

const BAG_COLUMN = { roasters: "roaster_id", origins: "origin_id" } as const;
type LookupTable = keyof typeof BAG_COLUMN;

const LABEL: Record<OptionTable, string> = { roasters: "Roaster", origins: "Origin", tags: "Tag" };

const lookupCounts = (db: D1Database, userId: number, table: LookupTable) =>
  db
    .prepare(
      `SELECT o.id, o.name,${table === "roasters" ? " o.rest_min_days," : ""}
              (SELECT count(*) FROM bags b WHERE b.user_id = o.user_id AND b.${BAG_COLUMN[table]} = o.id) AS bags
         FROM ${table} o
        WHERE o.user_id = ?
        ORDER BY o.name COLLATE NOCASE`,
    )
    .bind(userId);

const tagCounts = (db: D1Database, userId: number, kind?: TagKind) =>
  kind
    ? db
        .prepare(
          `SELECT t.id, t.kind, t.name, ${familySql("t.family", "t.name")} AS family,
                  (SELECT count(*) FROM bag_tags bt WHERE bt.tag_id = t.id) AS bags
             FROM tags t
            WHERE t.user_id = ? AND t.kind = ?
            ORDER BY t.name COLLATE NOCASE`,
        )
        .bind(userId, kind)
    : db
        .prepare(
          `SELECT t.id, t.kind, t.name, ${familySql("t.family", "t.name")} AS family,
                  (SELECT count(*) FROM bag_tags bt WHERE bt.tag_id = t.id) AS bags
             FROM tags t
            WHERE t.user_id = ?
            ORDER BY t.kind, t.name COLLATE NOCASE`,
        )
        .bind(userId);

const bagTextValues = (db: D1Database, userId: number) =>
  db
    .prepare(
      `SELECT producer, farm, region, origin_id FROM bags
        WHERE user_id = ? AND (producer IS NOT NULL OR farm IS NOT NULL OR region IS NOT NULL)`,
    )
    .bind(userId);

export async function listOptions(db: D1Database, userId: number): Promise<Options & { weight_presets: number[] }> {
  const [roastersRes, originsRes, tagsRes, textRes, presetsRes] = await db.batch([
    lookupCounts(db, userId, "roasters"),
    lookupCounts(db, userId, "origins"),
    tagCounts(db, userId),
    bagTextValues(db, userId),
    weightPresetsStatement(db, userId),
  ]);

  const origins = originsRes.results as unknown as OptionCount[];
  const originById = new Map(origins.map((o) => [o.id, o.name]));
  const textRows = textRes.results as unknown as BagTextRow[];

  return {
    roasters: roastersRes.results as unknown as RoasterOption[],
    origins,
    tags: tagsRes.results as unknown as TagOption[],
    producers: aggregateTextValues(textRows, (row) => row.producer).sort(byName),
    farms: aggregateTextValues(textRows, (row) => row.farm).sort(byName),
    regions: aggregateRegions(textRows, originById, (r) => r.origin ?? "")
      .map(({ name, origin, bags }) => ({ name, origin, bags }))
      .sort(byName),
    weight_presets: formatWeightPresets(presetsRes.results as unknown as { amount_g: number }[]),
  };
}

export async function listPickerOptions(
  db: D1Database,
  userId: number,
): Promise<PickerOptions & { weight_presets: number[] }> {
  const [roastersRes, originsRes, tagsRes, textRes, presetsRes] = await db.batch([
    db.prepare("SELECT name, rest_min_days FROM roasters WHERE user_id = ? ORDER BY name COLLATE NOCASE").bind(userId),
    db.prepare("SELECT id, name FROM origins WHERE user_id = ? ORDER BY name COLLATE NOCASE").bind(userId),
    db
      .prepare(
        `SELECT kind, name, ${familySql("family", "name")} AS family FROM tags WHERE user_id = ? ORDER BY kind, name COLLATE NOCASE`,
      )
      .bind(userId),
    bagTextValues(db, userId),
    weightPresetsStatement(db, userId),
  ]);

  const origins = originsRes.results as unknown as { id: number; name: string }[];
  const originById = new Map(origins.map((o) => [o.id, o.name]));
  const textRows = textRes.results as unknown as BagTextRow[];

  return {
    roasters: roastersRes.results as unknown as PickerOptions["roasters"],
    origins: origins.map(({ name }) => ({ name })),
    tags: tagsRes.results as unknown as PickerOptions["tags"],
    producers: aggregateTextValues(textRows, (row) => row.producer)
      .map(({ name }) => ({ name }))
      .sort(byName),
    farms: aggregateTextValues(textRows, (row) => row.farm)
      .map(({ name }) => ({ name }))
      .sort(byName),
    regions: aggregateRegions(textRows, originById, (r) => r.origin ?? "")
      .map(({ name, origin }) => ({ name, origin }))
      .sort(byName),
    weight_presets: formatWeightPresets(presetsRes.results as unknown as { amount_g: number }[]),
  };
}

export async function listOptionsForList(db: D1Database, userId: number, list: OptionListScope): Promise<Options> {
  const empty: Options = { roasters: [], origins: [], tags: [], producers: [], farms: [], regions: [] };
  if (list === "roasters") {
    const { results } = await lookupCounts(db, userId, "roasters").all<RoasterOption>();
    return { ...empty, roasters: results };
  }
  if (list === "origins") {
    const { results } = await lookupCounts(db, userId, "origins").all<OptionCount>();
    return { ...empty, origins: results };
  }
  const { results } = await tagCounts(db, userId, list).all<TagOption>();
  return { ...empty, tags: results };
}

async function findOption(db: D1Database, userId: number, table: OptionTable, id: number) {
  const columns = table === "tags" ? "id, name, kind" : "id, name";
  const row = await db
    .prepare(`SELECT ${columns} FROM ${table} WHERE user_id = ? AND id = ?`)
    .bind(userId, id)
    .first<{ id: number; name: string; kind?: TagKind }>();
  if (!row) throw notFound(LABEL[table]);
  return row;
}

async function usage(db: D1Database, userId: number, table: OptionTable, id: number): Promise<number> {
  const sql =
    table === "tags"
      ? "SELECT count(*) AS n FROM bag_tags WHERE user_id = ? AND tag_id = ?"
      : `SELECT count(*) AS n FROM bags WHERE user_id = ? AND ${BAG_COLUMN[table]} = ?`;
  const row = await db.prepare(sql).bind(userId, id).first<{ n: number }>();
  return row?.n ?? 0;
}

const bags = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;

export async function updateOption(
  db: D1Database,
  userId: number,
  input: { table: OptionTable; id: number; name?: string; family?: Family | "orange" | null },
): Promise<void> {
  const option = await findOption(db, userId, input.table, input.id);
  if (input.family !== undefined && (input.table !== "tags" || option.kind !== "tasting_note")) {
    throw badRequest("Only tasting notes have a flavor family.");
  }

  const statements: D1PreparedStatement[] = [];
  if (input.name !== undefined && input.name !== option.name) {
    const sameKind = input.table === "tags" ? " AND kind = ?" : "";
    const params =
      input.table === "tags" ? [userId, input.name, input.id, option.kind] : [userId, input.name, input.id];
    const clash = await db
      .prepare(`SELECT id FROM ${input.table} WHERE user_id = ? AND name = ? AND id != ?${sameKind}`)
      .bind(...params)
      .first();
    if (clash) throw conflict(`"${input.name}" already exists. Merge them instead.`);
    statements.push(
      db.prepare(`UPDATE ${input.table} SET name = ? WHERE user_id = ? AND id = ?`).bind(input.name, userId, input.id),
    );
  }
  if (input.family !== undefined) {
    statements.push(
      db
        .prepare("UPDATE tags SET family = ? WHERE user_id = ? AND id = ?")
        .bind(readFamily(input.family, input.name ?? option.name), userId, input.id),
    );
  }
  if (statements.length) await db.batch(statements);
}

interface OptionSnapshot {
  id: number;
  name: string;
  kind?: TagKind;
  family?: Family | null;
  rest_min_days?: number | null;
}

export async function mergeOption(
  db: D1Database,
  userId: number,
  input: { table: OptionTable; id: number; into: number },
): Promise<{ moved: number; undo: MergeUndo }> {
  if (input.id === input.into) throw badRequest("Pick a different option to merge into.");
  const columns =
    input.table === "tags"
      ? "id, name, kind, family"
      : input.table === "roasters"
        ? "id, name, rest_min_days"
        : "id, name";
  const optionQuery = `SELECT ${columns} FROM ${input.table} WHERE user_id = ? AND id = ?`;
  const usageStatement =
    input.table === "tags"
      ? db
          .prepare(
            `SELECT f.bag_id AS bag, f.position AS was, i.bag_id AS has_into, i.position AS into_was
               FROM bag_tags f
               LEFT JOIN bag_tags i ON i.user_id = f.user_id AND i.bag_id = f.bag_id AND i.tag_id = ?
              WHERE f.user_id = ? AND f.tag_id = ?`,
          )
          .bind(input.into, userId, input.id)
      : db.prepare(`SELECT id FROM bags WHERE user_id = ? AND ${BAG_COLUMN[input.table]} = ?`).bind(userId, input.id);

  const [fromRes, intoRes, usageRes] = await db.batch([
    db.prepare(optionQuery).bind(userId, input.id),
    db.prepare(optionQuery).bind(userId, input.into),
    usageStatement,
  ]);
  const from = fromRes.results[0] as unknown as OptionSnapshot | undefined;
  if (!from) throw notFound(LABEL[input.table]);
  const into = intoRes.results[0] as unknown as OptionSnapshot | undefined;
  if (!into) throw notFound(LABEL[input.table]);
  if (from.kind !== into.kind) throw badRequest("Tags can only merge into a tag of the same kind.");

  let bagIds: number[];
  let added: number[] = [];
  let positions: MergeUndo["positions"];
  if (input.table === "tags") {
    const rows = usageRes.results as unknown as {
      bag: number;
      was: number | null;
      has_into: number | null;
      into_was: number | null;
    }[];
    bagIds = rows.map((r) => r.bag);
    added = rows.filter((r) => r.has_into === null).map((r) => r.bag);
    if (from.kind === "tasting_note") {
      positions = rows.map((r) => [r.bag, r.was, r.into_was]);
    }
    await db.batch([
      // A bag with both notes keeps one, in the earlier of the two places.
      db
        .prepare(
          `UPDATE bag_tags SET position = f.position FROM bag_tags f
            WHERE bag_tags.user_id = ? AND bag_tags.tag_id = ? AND f.bag_id = bag_tags.bag_id AND f.tag_id = ?
              AND f.position IS NOT NULL AND (bag_tags.position IS NULL OR f.position < bag_tags.position)`,
        )
        .bind(userId, input.into, input.id),
      db
        .prepare(
          "INSERT OR IGNORE INTO bag_tags (user_id, bag_id, tag_id, position) SELECT user_id, bag_id, ?, position FROM bag_tags WHERE user_id = ? AND tag_id = ?",
        )
        .bind(input.into, userId, input.id),
      db.prepare("DELETE FROM bag_tags WHERE user_id = ? AND tag_id = ?").bind(userId, input.id),
      db.prepare("DELETE FROM tags WHERE user_id = ? AND id = ?").bind(userId, input.id),
    ]);
  } else {
    const column = BAG_COLUMN[input.table];
    bagIds = (usageRes.results as unknown as { id: number }[]).map((r) => r.id);
    await db.batch([
      db
        .prepare(`UPDATE bags SET ${column} = ?, updated_at = datetime('now') WHERE user_id = ? AND ${column} = ?`)
        .bind(input.into, userId, input.id),
      db.prepare(`DELETE FROM ${input.table} WHERE user_id = ? AND id = ?`).bind(userId, input.id),
    ]);
  }

  const restored: MergeUndo["from"] = { id: from.id, name: from.name, family: null };
  if (input.table === "tags") Object.assign(restored, { kind: from.kind, family: readFamily(from.family, from.name) });
  if (input.table === "roasters") restored.rest_min_days = from.rest_min_days ?? null;
  return {
    moved: bagIds.length,
    undo: {
      table: input.table,
      into: input.into,
      from: restored,
      bags: bagIds,
      added,
      ...(positions && { positions }),
    },
  };
}

/** Puts back an option removed by a merge, and returns its bags to it. */
export async function undoMerge(db: D1Database, userId: number, undo: MergeUndo): Promise<void> {
  const { table, from, into } = undo;
  const sameKind = table === "tags" ? " AND kind = ?" : "";
  const params = table === "tags" ? [from.name, from.kind ?? null] : [from.name];
  const [clashRes, deletedRes, intoRes] = await db.batch([
    db
      .prepare(`SELECT id FROM ${table} WHERE user_id = ? AND (id = ? OR (name = ?${sameKind}))`)
      .bind(userId, from.id, ...params),
    // The id comes from the client, so it has to be one this user deleted.
    db
      .prepare("SELECT 1 FROM tombstones WHERE user_id = ? AND tbl = ? AND row_key = ?")
      .bind(userId, table, String(from.id)),
    db.prepare(`SELECT id FROM ${table} WHERE user_id = ? AND id = ?`).bind(userId, into),
  ]);
  if (clashRes.results[0]) throw conflict(`"${from.name}" exists again, so the merge can't be undone.`);
  if (!deletedRes.results[0]) throw notFound(LABEL[table]);
  if (!intoRes.results[0]) throw notFound(LABEL[table]);

  const list = JSON.stringify(undo.bags);
  const positions = JSON.stringify(undo.positions ?? []);
  // SQLite may have given the old id to someone else's row since. Null picks a new one.
  const freeId = `(SELECT CASE WHEN EXISTS (SELECT 1 FROM ${table} WHERE id = ?) THEN NULL ELSE ? END)`;
  const restoredId = `(SELECT id FROM ${table} WHERE user_id = ? AND name = ?${sameKind})`;
  const statements: D1PreparedStatement[] = [];
  if (table === "tags") {
    if (!from.kind) throw badRequest("Missing tag kind.");
    statements.push(
      db
        .prepare(`INSERT INTO tags (user_id, id, kind, name, family) VALUES (?, ${freeId}, ?, ?, ?)`)
        .bind(userId, from.id, from.id, from.kind, from.name, from.family ?? null),
      db
        .prepare(
          `INSERT OR IGNORE INTO bag_tags (user_id, bag_id, tag_id, position) SELECT b.user_id, b.id, ${restoredId}, (SELECT p.value ->> 1 FROM json_each(?) p WHERE p.value ->> 0 = b.id) FROM bags b WHERE b.user_id = ? AND b.id IN (SELECT value FROM json_each(?))`,
        )
        .bind(userId, ...params, positions, userId, list),
      // Only where the merge moved it, and nobody has moved it since.
      db
        .prepare(
          `UPDATE bag_tags SET position = p.value ->> 2 FROM json_each(?) p
            WHERE bag_tags.user_id = ? AND bag_tags.tag_id = ? AND bag_tags.bag_id = p.value ->> 0
              AND (p.value ->> 2 IS NULL OR p.value ->> 2 > p.value ->> 1) AND bag_tags.position = p.value ->> 1`,
        )
        .bind(positions, userId, into),
      db
        .prepare("DELETE FROM bag_tags WHERE user_id = ? AND tag_id = ? AND bag_id IN (SELECT value FROM json_each(?))")
        .bind(userId, into, JSON.stringify(undo.added)),
    );
  } else {
    statements.push(
      table === "roasters"
        ? db
            .prepare(`INSERT INTO roasters (user_id, id, name, rest_min_days) VALUES (?, ${freeId}, ?, ?)`)
            .bind(userId, from.id, from.id, from.name, from.rest_min_days ?? null)
        : db
            .prepare(`INSERT INTO origins (user_id, id, name) VALUES (?, ${freeId}, ?)`)
            .bind(userId, from.id, from.id, from.name),
      db
        .prepare(
          `UPDATE bags SET ${BAG_COLUMN[table]} = ${restoredId}, updated_at = datetime('now') WHERE user_id = ? AND ${BAG_COLUMN[table]} = ? AND id IN (SELECT value FROM json_each(?))`,
        )
        .bind(userId, ...params, userId, into, list),
    );
  }
  await db.batch(statements);
}

export async function deleteOption(
  db: D1Database,
  userId: number,
  input: { table: OptionTable; id: number },
): Promise<void> {
  await findOption(db, userId, input.table, input.id);
  const used = await usage(db, userId, input.table, input.id);
  if (used) throw conflict(`Used by ${bags(used)}. Merge it or remove it from those bags first.`);
  await db.prepare(`DELETE FROM ${input.table} WHERE user_id = ? AND id = ?`).bind(userId, input.id).run();
}
