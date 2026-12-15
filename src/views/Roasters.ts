import { listBags } from "../lib/db/bags";
import { getStats } from "../lib/db/stats";

export async function loadRoasters(db: D1Database, day: string) {
  const [bags, stats] = await Promise.all([listBags(db, {}, day), getStats(db)]);

  return { bags, stats };
}
