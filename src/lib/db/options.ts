import type { Family, OptionTable, TagKind } from "../../shared/schemas";
import { badRequest, conflict, notFound } from "./errors";

export interface OptionCount {
  id: number;
  name: string;
  bags: number;
}

export interface TagOption extends OptionCount {
  kind: TagKind;
  family: Family | null;
}

export interface Options {
  roasters: OptionCount[];
  origins: OptionCount[];
  sources: OptionCount[];
  tags: TagOption[];
}

const BAG_COLUMN = { roasters: "roaster_id", origins: "origin_id", sources: "source_id" } as const;
type LookupTable = keyof typeof BAG_COLUMN;

const LABEL: Record<OptionTable, string> = { roasters: "Roaster", origins: "Origin", sources: "Source", tags: "Tag" };

const lookupCounts = (db: D1Database, table: LookupTable) =>
  db.prepare(
    `SELECT o.id, o.name, count(b.id) AS bags FROM ${table} o
       LEFT JOIN bags b ON b.${BAG_COLUMN[table]} = o.id
      GROUP BY o.id ORDER BY o.name COLLATE NOCASE`,
  );

export async function listOptions(db: D1Database): Promise<Options> {
  const [roasters, origins, sources, tags] = await db.batch([
    lookupCounts(db, "roasters"),
    lookupCounts(db, "origins"),
    lookupCounts(db, "sources"),
    db.prepare(
      `SELECT t.id, t.kind, t.name, t.family, count(bt.bag_id) AS bags FROM tags t
         LEFT JOIN bag_tags bt ON bt.tag_id = t.id
        GROUP BY t.id ORDER BY t.kind, t.name COLLATE NOCASE`,
    ),
  ]);
  return {
    roasters: roasters.results as unknown as OptionCount[],
    origins: origins.results as unknown as OptionCount[],
    sources: sources.results as unknown as OptionCount[],
    tags: tags.results as unknown as TagOption[],
  };
}

async function findOption(db: D1Database, table: OptionTable, id: number) {
  const columns = table === "tags" ? "id, name, kind" : "id, name";
  const row = await db
    .prepare(`SELECT ${columns} FROM ${table} WHERE id = ?`)
    .bind(id)
    .first<{ id: number; name: string; kind?: TagKind }>();
  if (!row) throw notFound(LABEL[table]);
  return row;
}

async function usage(db: D1Database, table: OptionTable, id: number): Promise<number> {
  const sql =
    table === "tags"
      ? "SELECT count(*) AS n FROM bag_tags WHERE tag_id = ?"
      : `SELECT count(*) AS n FROM bags WHERE ${BAG_COLUMN[table]} = ?`;
  const row = await db.prepare(sql).bind(id).first<{ n: number }>();
  return row?.n ?? 0;
}

const bags = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;

export async function updateOption(
  db: D1Database,
  input: { table: OptionTable; id: number; name?: string; family?: Family | null },
): Promise<void> {
  const option = await findOption(db, input.table, input.id);
  if (input.family !== undefined && (input.table !== "tags" || option.kind !== "tasting_note")) {
    throw badRequest("Only tasting notes have a flavor family.");
  }

  const statements: D1PreparedStatement[] = [];
  if (input.name !== undefined && input.name !== option.name) {
    const sameKind = input.table === "tags" ? " AND kind = ?" : "";
    const params = input.table === "tags" ? [input.name, input.id, option.kind] : [input.name, input.id];
    const clash = await db
      .prepare(`SELECT id FROM ${input.table} WHERE name = ? AND id != ?${sameKind}`)
      .bind(...params)
      .first();
    if (clash) throw conflict(`"${input.name}" already exists. Merge them instead.`);
    statements.push(db.prepare(`UPDATE ${input.table} SET name = ? WHERE id = ?`).bind(input.name, input.id));
  }
  if (input.family !== undefined) {
    statements.push(db.prepare("UPDATE tags SET family = ? WHERE id = ?").bind(input.family, input.id));
  }
  if (statements.length) await db.batch(statements);
}

export async function mergeOption(
  db: D1Database,
  input: { table: OptionTable; id: number; into: number },
): Promise<{ moved: number }> {
  if (input.id === input.into) throw badRequest("Pick a different option to merge into.");
  const [from, into] = await Promise.all([
    findOption(db, input.table, input.id),
    findOption(db, input.table, input.into),
  ]);
  if (from.kind !== into.kind) throw badRequest("Tags can only merge into a tag of the same kind.");

  const moved = await usage(db, input.table, input.id);
  if (input.table === "tags") {
    await db.batch([
      db
        .prepare("INSERT OR IGNORE INTO bag_tags (bag_id, tag_id) SELECT bag_id, ? FROM bag_tags WHERE tag_id = ?")
        .bind(input.into, input.id),
      db.prepare("DELETE FROM bag_tags WHERE tag_id = ?").bind(input.id),
      db.prepare("DELETE FROM tags WHERE id = ?").bind(input.id),
    ]);
  } else {
    const column = BAG_COLUMN[input.table];
    await db.batch([
      db
        .prepare(`UPDATE bags SET ${column} = ?, updated_at = datetime('now') WHERE ${column} = ?`)
        .bind(input.into, input.id),
      db.prepare(`DELETE FROM ${input.table} WHERE id = ?`).bind(input.id),
    ]);
  }
  return { moved };
}

export async function deleteOption(db: D1Database, input: { table: OptionTable; id: number }): Promise<void> {
  await findOption(db, input.table, input.id);
  const used = await usage(db, input.table, input.id);
  if (used) throw conflict(`Used by ${bags(used)}. Merge it or remove it from those bags first.`);
  await db.prepare(`DELETE FROM ${input.table} WHERE id = ?`).bind(input.id).run();
}
