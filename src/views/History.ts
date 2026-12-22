import { loadCollection } from "../lib/db/bags";
import { listOptions } from "../lib/db/options";

export async function loadHistory(db: D1Database, userId: number, day: string) {
  const [{ bags: all, settings }, options] = await Promise.all([loadCollection(db, userId, day, "all"), listOptions(db, userId)]);

  return { all, options, settings };
}
