import { listBags } from "../lib/db/bags";
import { buildRewind, rewindYearFor } from "../lib/rewind";

export async function loadRewind(db: D1Database, today: string, yearParam: string | null, weeklyGrams: number) {
  const currentYear = Number(today.slice(0, 4));
  const defaultYear = rewindYearFor(today);
  const parsed = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : defaultYear;
  const year = parsed >= 1970 && parsed <= currentYear + 1 ? parsed : defaultYear;
  return buildRewind(await listBags(db, {}, today), year, weeklyGrams, currentYear);
}
