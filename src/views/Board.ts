import { listBags } from "../lib/db/bags";
import { getSettings } from "../lib/db/stats";

export async function loadBoard(db: D1Database, day: string) {
  const [bags, settings] = await Promise.all([listBags(db, {}, day), getSettings(db)]);

  return { bags, settings };
}
