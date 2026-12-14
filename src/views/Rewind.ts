import { listBags } from "../lib/db/bags";
import { loadSpend } from "../lib/db/pricing";
import { buildRewind, rewindYearFor } from "../lib/rewind";

export async function loadRewind(db: D1Database, today: string, yearParam: string | null, weeklyGrams: number, prices = false) {
  const currentYear = Number(today.slice(0, 4));
  const defaultYear = rewindYearFor(today);
  const parsed = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : defaultYear;
  const year = parsed >= 1970 && parsed <= currentYear + 1 ? parsed : defaultYear;
  const report = buildRewind(await listBags(db, {}, today), year, weeklyGrams, currentYear);
  const spend = prices ? await loadSpend(db, today, String(year)) : null;
  return { report, spend: spend && spend.pricedBags > 0 ? spend : null };
}
