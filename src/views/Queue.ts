import { loadCollection } from "../lib/db/bags";
import { runwayWeeks } from "../lib/db/stats";

export async function loadQueue(db: D1Database, userId: number, day: string) {
  const { bags: onHand, settings } = await loadCollection(db, userId, day, "onHand");
  const grams = onHand.reduce((sum, bag) => sum + bag.amount_g, 0);
  return { onHand, settings, grams, weeks: runwayWeeks(grams, settings.weekly_grams) };
}
