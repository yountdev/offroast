import { loadCollection } from "../lib/db/bags";
import { listOptions } from "../lib/db/options";

export async function loadHistory(db: D1Database, day: string) {
  const [{ bags: all, settings }, options] = await Promise.all([loadCollection(db, day, "all"), listOptions(db)]);

  return { all, options, settings };
}
