import { listOnHand } from "../lib/db/bags";
import { getSettings, runwayWeeks } from "../lib/db/stats";

export async function loadQueue(db: D1Database, day: string) {
  const [onHand, settings] = await Promise.all([listOnHand(db, day), getSettings(db)]);
  const grams = onHand.reduce((sum, bag) => sum + bag.amount_g, 0);
  return { onHand, settings, grams, weeks: runwayWeeks(grams, settings.weekly_grams) };
}
