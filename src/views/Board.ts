import { loadCollection, hasAnyBag } from "../lib/db/bags";

export async function loadBoard(db: D1Database, userId: number, day: string) {
  const { bags, settings } = await loadCollection(db, userId, day, "onHand");
  const isNew = !bags.length && !(await hasAnyBag(db, userId));

  return { bags, settings, ...(isNew && { isNew }) };
}
