import { loadCollection } from "../lib/db/bags";
import { getStats, getTagStats, rewindAvailable } from "../lib/db/stats";
import { loadSpend } from "../lib/db/pricing";
import { isRewindSeason, pastRewindYears, rewindYearFor } from "../lib/rewind";

export async function loadStats(db: D1Database, userId: number, today: string) {
  const collection = loadCollection(db, userId, today, "all");
  const settingsPromise = collection.then(({ settings }) => settings);
  const [{ settings, bags: allBags }, stats, { roasters }, spend] = await Promise.all([
    collection,
    getTagStats(db, userId),
    getStats(db, userId, settingsPromise),
    settingsPromise.then((s) => (s.price_tracking ? loadSpend(db, userId, today) : null)),
  ]);
  const inSeason = isRewindSeason(today);
  const rewindOn = await rewindAvailable(db, userId, settings, today, allBags);
  const pastYears = rewindOn && !inSeason ? pastRewindYears(allBags, today) : [];
  const showRewind = rewindOn && inSeason;
  const rewindYear = rewindYearFor(today);
  const rewindInNav = showRewind && settings.rewind_dismissed !== rewindYear;

  return { settings, today, showRewind, rewindYear, rewindInNav, stats, roasters, roasterCutoff: settings.other_threshold, showRoastLevel: settings.show_roast_level, allBags, pastYears, spend };
}
