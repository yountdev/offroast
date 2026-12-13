import { listBags } from "../lib/db/bags";
import { getStats } from "../lib/db/stats";

export async function loadQueue(db: D1Database, day: string) {
  const [all, stats] = await Promise.all([listBags(db, {}, day), getStats(db)]);

  return { all, stats };
}
