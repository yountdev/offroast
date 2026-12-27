import { listBags, loadCollection } from "../lib/db/bags";
import { buildSpend, loadSpend, spendStatements } from "../lib/db/pricing";
import { buildRewind, hasRewindHistory, isRewindSeason, rewindYearFor } from "../lib/rewind";

function resolveRewindYear(today: string, yearParam: string | null) {
  const currentYear = Number(today.slice(0, 4));
  const defaultYear = rewindYearFor(today);
  const parsed = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : defaultYear;
  const year = parsed >= 1970 && parsed <= currentYear + 1 ? parsed : defaultYear;
  return { currentYear, defaultYear, year };
}

export async function loadRewind(
  db: D1Database,
  userId: number,
  today: string,
  yearParam: string | null,
  weeklyGrams: number,
  prices = false,
  coffeeName = true,
) {
  const { currentYear, year } = resolveRewindYear(today, yearParam);
  const [bags, spend] = await Promise.all([listBags(db, userId, {}, today), prices ? loadSpend(db, userId, today, String(year)) : null]);
  const report = buildRewind(bags, year, weeklyGrams, currentYear, coffeeName);
  return { report, spend: spend && spend.pricedBags > 0 ? spend : null };
}

export async function loadRewindPage(db: D1Database, userId: number, today: string, yearParam: string | null) {
  const { currentYear, defaultYear, year } = resolveRewindYear(today, yearParam);
  const [{ bags, settings }, spendResults] = await Promise.all([
    loadCollection(db, userId, today, "all"),
    db.batch(spendStatements(db, userId, String(year))),
  ]);
  const ready = bags.some((bag) => hasRewindHistory(bag.roast_date, today));
  if (!settings.rewind_enabled || !ready) return null;
  const rewindInNav = isRewindSeason(today) && settings.rewind_dismissed !== defaultYear;
  const report = buildRewind(bags, year, settings.weekly_grams, currentYear, settings.coffee_name_enabled);
  const rawSpend = settings.price_tracking
    ? buildSpend(spendResults as [D1Result, D1Result, D1Result], today, String(year), settings.coffee_name_enabled)
    : null;
  const spend = rawSpend && rawSpend.pricedBags > 0 ? rawSpend : null;
  return { settings, rewindInNav, report, spend };
}
