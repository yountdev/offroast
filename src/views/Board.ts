import { loadCollection } from "../lib/db/bags";

export async function loadBoard(db: D1Database, day: string) {
  const { bags, settings } = await loadCollection(db, day, "onHand");

  return { bags, settings };
}
