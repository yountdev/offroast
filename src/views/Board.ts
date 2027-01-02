import { loadCollection } from "../lib/db/bags";

export async function loadBoard(db: D1Database, userId: number, day: string) {
  const { bags, settings } = await loadCollection(db, userId, day, "onHand");
  const isNew =
    !bags.length && !(await db.prepare("SELECT 1 FROM bags WHERE user_id = ? LIMIT 1").bind(userId).first());

  return { bags, settings, ...(isNew && { isNew }) };
}
