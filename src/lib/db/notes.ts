import { notFound } from "./errors";

export interface BagNote {
  id: number;
  bag_id: number;
  body: string;
  /** When it was added, as an ISO time in UTC. Editing keeps it. */
  created_at: string;
}

const FIELDS = "id, bag_id, body, created_at";

/** A bag's notes, newest first. */
export async function listNotes(db: D1Database, userId: number, bagId: number): Promise<BagNote[]> {
  const [bag, notes] = await db.batch([
    db.prepare("SELECT id FROM bags WHERE user_id = ? AND id = ?").bind(userId, bagId),
    db
      .prepare(`SELECT ${FIELDS} FROM bag_notes WHERE user_id = ? AND bag_id = ? ORDER BY created_at DESC, id DESC`)
      .bind(userId, bagId),
  ]);
  if (!bag.results.length) throw notFound("Bag");
  return notes.results as unknown as BagNote[];
}

export async function addNote(db: D1Database, userId: number, bagId: number, body: string): Promise<BagNote> {
  const note = await db
    .prepare(
      `INSERT INTO bag_notes (user_id, bag_id, body) SELECT user_id, id, ? FROM bags WHERE user_id = ? AND id = ? RETURNING ${FIELDS}`,
    )
    .bind(body, userId, bagId)
    .first<BagNote>();
  if (!note) throw notFound("Bag");
  return note;
}

export async function updateNote(db: D1Database, userId: number, id: number, body: string): Promise<BagNote> {
  const note = await db
    .prepare(`UPDATE bag_notes SET body = ? WHERE user_id = ? AND id = ? RETURNING ${FIELDS}`)
    .bind(body, userId, id)
    .first<BagNote>();
  if (!note) throw notFound("Note");
  return note;
}

export async function deleteNote(db: D1Database, userId: number, id: number): Promise<void> {
  const deleted = await db
    .prepare("DELETE FROM bag_notes WHERE user_id = ? AND id = ? RETURNING id")
    .bind(userId, id)
    .first();
  if (!deleted) throw notFound("Note");
}

const ASCII_ONLY = /^\p{ASCII}*$/u;

/**
 * Case-insensitive substring match in SQLite. SQLite's `lower()` only folds ASCII A-Z,
 * so non-ASCII queries are matched as typed and in both locale cases to cover accented letters.
 */
export function textContainsSql(column: string, text: string): { sql: string; params: string[] } {
  if (ASCII_ONLY.test(text)) {
    return { sql: `instr(lower(${column}), ?) > 0`, params: [text.toLocaleLowerCase()] };
  }
  return {
    sql: `(instr(${column}, ?) > 0 OR instr(lower(${column}), lower(?)) > 0 OR instr(lower(${column}), lower(?)) > 0)`,
    params: [text, text.toLocaleLowerCase(), text.toLocaleUpperCase()],
  };
}

/**
 * @internal
 * The bags with a note that contains the text, whatever its case. SQLite only lowercases A to Z,
 * so the text is tried as typed and in both cases to match accented letters too.
 */
export async function bagsWithNote(
  db: D1Database,
  userId: number,
  text: string,
  bagIds?: readonly number[],
): Promise<Set<number>> {
  if (bagIds && bagIds.length === 0) return new Set();
  const match = textContainsSql("body", text);
  const scope = bagIds ? ` AND bag_id IN (${bagIds.map(() => "?").join(", ")})` : "";
  const { results } = await db
    .prepare(`SELECT DISTINCT bag_id FROM bag_notes WHERE user_id = ?${scope} AND ${match.sql}`)
    .bind(userId, ...(bagIds ?? []), ...match.params)
    .all<{ bag_id: number }>();
  return new Set(results.map((r) => r.bag_id));
}
