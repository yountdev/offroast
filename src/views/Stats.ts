import { getStatsPage } from "../lib/db/stats";
import { buildSpend, orderYearsStatement, parseOrderYears, spendStatements } from "../lib/db/pricing";
import { hasRewindHistory, isRewindSeason, rewindYearFor } from "../lib/rewind-dates";

const ISO_YEAR = /^(\d{4})-\d{2}-\d{2}/;
const YEAR_PARAM = /^\d{4}$/;

export async function loadStats(db: D1Database, userId: number, today: string, yearParam: string | null = null) {
  const currentYearStr = today.slice(0, 4);
  const yearMatch = ISO_YEAR.exec(today);
  const currentYear = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();
  const requestedYear = yearParam && YEAR_PARAM.test(yearParam) ? yearParam : null;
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
  let spend: ReturnType<typeof buildSpend> | null = null;
  let spendYears: string[] = [];
  if (settings.price_tracking) {
    const initialYear = requestedYear ?? currentYearStr;
    const [yearsRes, ordersRes, bagsRes, tagsRes] = await db.batch([
      orderYearsStatement(db, userId),
      ...spendStatements(db, userId, initialYear),
    ]);
    const recordedYears = parseOrderYears(yearsRes);
    spendYears =
      recordedYears.length > 0
        ? [...new Set([currentYearStr, ...recordedYears])].sort((a, b) => b.localeCompare(a))
        : [];
    const defaultYear = recordedYears.includes(currentYearStr) ? currentYearStr : (recordedYears[0] ?? currentYearStr);
    const inRange = Number(initialYear) >= 1970 && Number(initialYear) <= currentYear + 1;
    const selectedYear =
      requestedYear && (inRange || recordedYears.includes(requestedYear)) ? requestedYear : defaultYear;
    if (selectedYear !== initialYear) {
      const fallbackRows = (await db.batch(spendStatements(db, userId, selectedYear))) as [
        D1Result,
        D1Result,
        D1Result,
      ];
      spend = buildSpend(fallbackRows, today, selectedYear, settings.coffee_name_enabled);
    } else {
      spend = buildSpend([ordersRes, bagsRes, tagsRes], today, initialYear, settings.coffee_name_enabled);
    }
  }
  const inSeason = isRewindSeason(today);
  const rewindOn = settings.rewind_enabled && hasRewindHistory(firstRoast, today);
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
    spendYears,
  };
}
