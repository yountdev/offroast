import { loadCollection } from "../lib/db/bags";
import { getStats, getTagStats } from "../lib/db/stats";
import { loadSpend } from "../lib/db/pricing";
import { hasRewindHistory, isRewindSeason, pastRewindYears, rewindYearFor } from "../lib/rewind";

export async function loadStats(db: D1Database, today: string) {
  const collection = loadCollection(db, today, "all");
  const settingsPromise = collection.then(({ settings }) => settings);
  const [{ settings, bags: allBags }, stats, { roasters }, spend] = await Promise.all([
    collection,
    getTagStats(db),
    getStats(db, settingsPromise),
    settingsPromise.then((s) => (s.price_tracking ? loadSpend(db, today) : null)),
  ]);
  const inSeason = isRewindSeason(today);
  const rewindOn = settings.rewind_enabled && allBags.some((bag) => hasRewindHistory(bag.roast_date, today));
  const pastYears = rewindOn && !inSeason ? pastRewindYears(allBags, today) : [];
  const showRewind = rewindOn && inSeason;
  const rewindYear = rewindYearFor(today);
  const rewindInNav = showRewind && settings.rewind_dismissed !== rewindYear;

  return { settings, today, showRewind, rewindYear, rewindInNav, stats, roasters, roasterCutoff: settings.other_threshold, showRoastLevel: settings.show_roast_level, allBags, pastYears, spend };
}
