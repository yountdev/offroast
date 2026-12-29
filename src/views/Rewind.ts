import { getSettingsAndRest } from "../lib/db/rest";
import { rewindEligibility } from "../lib/db/stats";
import { listBagAnchorYears, listBagsByAnchorYear } from "../lib/db/bags";
import { buildSpend, spendStatements } from "../lib/db/pricing";
import { buildRewind } from "../lib/rewind";
import { isRewindSeason, rewindYearFor } from "../lib/rewind-dates";

export async function loadRewind(
  db: D1Database,
  userId: number,
  today: string,
  yearParam: string | null,
  weeklyGrams: number,
  prices = false,
  coffeeName = true,
  config?: Awaited<ReturnType<typeof getSettingsAndRest>>,
) {
  const currentYear = Number(today.slice(0, 4));
  const defaultYear = rewindYearFor(today);
  const parsed = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : defaultYear;
  const year = parsed >= 1970 && parsed <= currentYear + 1 ? parsed : defaultYear;
  const [bags, availableYears, spendRows] = await Promise.all([
    listBagsByAnchorYear(db, userId, year, today, config),
    listBagAnchorYears(db, userId),
    prices ? db.batch(spendStatements(db, userId, String(year))) : null,
  ]);
  const spend = spendRows
    ? buildSpend(spendRows as [D1Result, D1Result, D1Result], today, String(year), coffeeName)
    : null;
  const report = buildRewind(bags, year, weeklyGrams, currentYear, coffeeName, availableYears);
  return { report, spend: spend && spend.pricedBags > 0 ? spend : null };
}

export async function loadRewindPage(db: D1Database, userId: number, today: string, yearParam: string | null) {
  const [config, eligibility] = await Promise.all([
    getSettingsAndRest(db, userId),
    rewindEligibility(db, userId, today),
  ]);
  const { settings } = config;
  if (!settings.rewind_enabled) {
    return { status: "disabled", settings, rewindInNav: false } as const;
  }
  if (!eligibility.ready) {
    return {
      status: "insufficient_history",
      settings,
      rewindInNav: false,
      firstRoast: eligibility.firstRoast,
      daysRemaining: eligibility.daysRemaining,
    } as const;
  }
  const rewindInNav = isRewindSeason(today) && settings.rewind_dismissed !== rewindYearFor(today);
  const data = await loadRewind(
    db,
    userId,
    today,
    yearParam,
    settings.weekly_grams,
    settings.price_tracking,
    settings.coffee_name_enabled,
    config,
  );
  return { status: "ready", settings, rewindInNav, ...data } as const;
}
