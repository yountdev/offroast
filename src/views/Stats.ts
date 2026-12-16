import { listBags } from "../lib/db/bags";
import { getSettings, getStats, getTagStats } from "../lib/db/stats";
import { loadSpend } from "../lib/db/pricing";
import { isRewindSeason, rewindYearFor } from "../lib/rewind";

export async function loadStats(db: D1Database, today: string) {
  const settings = await getSettings(db);
  const rewindOn = settings.rewind_enabled;
  const showRewind = rewindOn && isRewindSeason(today);
  const rewindYear = rewindYearFor(today);
  const rewindInNav = showRewind && settings.rewind_dismissed !== rewindYear;
  const [stats, { roasters }, allBags, dateRows, spend] = await Promise.all([
    getTagStats(db),
    getStats(db),
    listBags(db, {}, today),
    !rewindOn || showRewind
      ? Promise.resolve(null)
      : db.prepare("SELECT roast_date, created_at FROM bags").all<{ roast_date: string | null; created_at: string }>(),
    settings.price_tracking ? loadSpend(db, today) : Promise.resolve(null),
  ]);

  return { settings, today, showRewind, rewindYear, rewindInNav, stats, roasters, roasterCutoff: settings.other_threshold, showRoastLevel: settings.show_roast_level, allBags, dateRows, spend };
}
