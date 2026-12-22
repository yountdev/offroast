import { loadCollection } from "../lib/db/bags";

export async function loadBoard(db: D1Database, userId: number, day: string) {
  const { bags, settings } = await loadCollection(db, userId, day, "onHand");

  return { bags, settings };
}
