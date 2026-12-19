import { listBags } from "../lib/db/bags";
import { getSettings, getStats, getTagStats, rewindReady } from "../lib/db/stats";
import { loadSpend } from "../lib/db/pricing";
import { isRewindSeason, rewindYearFor } from "../lib/rewind";

export async function loadStats(db: D1Database, today: string) {
  const settingsPromise = getSettings(db);
  const inSeason = isRewindSeason(today);
  const rewindPromise = settingsPromise.then((s) => s.rewind_enabled && rewindReady(db, today));
  const [settings, rewindOn, stats, { roasters }, allBags, dateRows, spend] = await Promise.all([
    settingsPromise,
    rewindPromise,
    getTagStats(db),
    getStats(db, settingsPromise),
    listBags(db, {}, today),
    rewindPromise.then((on) =>
      !on || inSeason
        ? null
        : db.prepare("SELECT roast_date, created_at FROM bags").all<{ roast_date: string | null; created_at: string }>(),
    ),
    settingsPromise.then((s) => (s.price_tracking ? loadSpend(db, today) : null)),
  ]);
  const showRewind = rewindOn && inSeason;
  const rewindYear = rewindYearFor(today);
  const rewindInNav = showRewind && settings.rewind_dismissed !== rewindYear;

  return { settings, today, showRewind, rewindYear, rewindInNav, stats, roasters, roasterCutoff: settings.other_threshold, showRoastLevel: settings.show_roast_level, allBags, dateRows, spend };
}
