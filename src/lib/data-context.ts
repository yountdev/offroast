import type { DataContext } from "../actions/definitions";
import { DbError } from "./db/errors";
import { beforeScrape } from "./limits";
import { listProductImageUrls, removeBagImage, scrapeAndStoreBagImage, storeBagImageFromUrl } from "./scrape-image";
import { todayIn } from "../shared/dates";

export function dataContext(
  env: Pick<Env, "DB" | "BACKUPS">,
  userId: number,
  timeZone?: string,
  defer?: (work: Promise<unknown>) => void,
): DataContext {
  if (!userId) throw new Error("A data context needs a user.");
  const fetching = async <T>(work: () => Promise<T>) => {
    // Anyone can open a preview, so it doesn't fetch pages for them.
    if (__DEMO_PREVIEW__) throw new DbError("BAD_REQUEST", "Previews can't look up photos.");
    await beforeScrape(env.DB, userId);
    return work();
  };
  return {
    userId,
    get db() {
      return env.DB;
    },
    today: () => todayIn(timeZone),
    ...(defer ? { defer } : {}),
    images: {
      scrape: (...args) => fetching(() => scrapeAndStoreBagImage(env.BACKUPS, ...args)),
      listUrls: (url) => fetching(() => listProductImageUrls(url)),
      storeFromUrl: (...args) => fetching(() => storeBagImageFromUrl(env.BACKUPS, ...args)),
      remove: (...args) => removeBagImage(env.BACKUPS, ...args),
    },
  };
}
