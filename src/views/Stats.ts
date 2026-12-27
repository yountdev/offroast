import { getStatsPage } from "../lib/db/stats";
import { buildSpend, spendStatements } from "../lib/db/pricing";
import { hasRewindHistory, isRewindSeason, rewindYearFor } from "../lib/rewind";

const ISO_YEAR = /^(\d{4})-\d{2}-\d{2}/;

export async function loadStats(db: D1Database, userId: number, today: string) {
  const year = today.slice(0, 4);
  const {
    settings,
    stats,
    roasters,
    totalBags,
    stateCounts,
    roastLevelCounts,
    unleveledCount,
    processingBagCount,
    opening,
    firstRoast,
    anchorYears,
  } = await getStatsPage(db, userId, today);
  const spend = settings.price_tracking
    ? buildSpend(
        (await db.batch(spendStatements(db, userId, year))) as [D1Result, D1Result, D1Result],
        today,
        year,
        settings.coffee_name_enabled,
      )
    : null;
  const inSeason = isRewindSeason(today);
  const rewindOn = settings.rewind_enabled && hasRewindHistory(firstRoast, today);
  const yearMatch = ISO_YEAR.exec(today);
  const currentYear = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();
  const pastYears = rewindOn && !inSeason ? anchorYears.filter((y) => y < currentYear) : [];
  const showRewind = rewindOn && inSeason;
  const rewindYear = rewindYearFor(today);
  const rewindInNav = showRewind && settings.rewind_dismissed !== rewindYear;

  return {
    settings,
    today,
    showRewind,
    rewindYear,
    rewindInNav,
    stats,
    roasters,
    roasterCutoff: settings.other_threshold,
    showRoastLevel: settings.show_roast_level,
    totalBags,
    stateCounts,
    roastLevelCounts,
    unleveledCount,
    processingBagCount,
    opening,
    pastYears,
    spend,
  };
}
