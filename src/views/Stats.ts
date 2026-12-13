import { listBags } from "../lib/db/bags";
import { getSettings, getTagStats } from "../lib/db/stats";
import { isRewindSeason, rewindYearFor } from "../lib/rewind";

export async function loadStats(db: D1Database, today: string) {
  const rewindOn = (await getSettings(db)).rewind_enabled;
  const showRewind = rewindOn && isRewindSeason(today);
  const rewindYear = rewindYearFor(today);
  const [stats, allBags, dateRows] = await Promise.all([
    getTagStats(db),
    listBags(db, {}, today),
    !rewindOn || showRewind
      ? Promise.resolve(null)
      : db.prepare("SELECT roast_date, created_at FROM bags").all<{ roast_date: string | null; created_at: string }>(),
  ]);

  return { today, showRewind, rewindYear, stats, allBags, dateRows };
}
