import { listBagAnchorYears, listBagsByAnchorYear } from "../lib/db/bags";
import { loadSpend } from "../lib/db/pricing";
import { buildRewind, rewindYearFor } from "../lib/rewind";

export async function loadRewind(
  db: D1Database,
  userId: number,
  today: string,
  yearParam: string | null,
  weeklyGrams: number,
  prices = false,
  coffeeName = true,
) {
  const currentYear = Number(today.slice(0, 4));
  const defaultYear = rewindYearFor(today);
  const parsed = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : defaultYear;
  const year = parsed >= 1970 && parsed <= currentYear + 1 ? parsed : defaultYear;
  const [bags, availableYears, spend] = await Promise.all([
    listBagsByAnchorYear(db, userId, year, today),
    listBagAnchorYears(db, userId),
    prices ? loadSpend(db, userId, today, String(year)) : null,
  ]);
  const report = buildRewind(bags, year, weeklyGrams, currentYear, coffeeName, availableYears);
  return { report, spend: spend && spend.pricedBags > 0 ? spend : null };
}
