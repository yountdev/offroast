import { listBags } from "../lib/db/bags";
import { listOptions } from "../lib/db/options";
import { getSettings } from "../lib/db/stats";

export async function loadHistory(db: D1Database, day: string) {
  const [all, options, settings] = await Promise.all([listBags(db, {}, day), listOptions(db), getSettings(db)]);

  return { all, options, settings };
}
