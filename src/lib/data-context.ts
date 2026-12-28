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
  const imageOptions = defer ? { defer } : undefined;
  return {
    userId,
    get db() {
      return env.DB;
    },
    today: () => todayIn(timeZone),
    ...(defer ? { defer } : {}),
    images: {
      scrape: (db, uid, bagId, productUrl, oldKey, guard) =>
        fetching(() => scrapeAndStoreBagImage(env.BACKUPS, db, uid, bagId, productUrl, oldKey, guard, imageOptions)),
      listUrls: (url) => fetching(() => listProductImageUrls(url)),
      storeFromUrl: (db, uid, bagId, imageUrl, oldKey) =>
        fetching(() => storeBagImageFromUrl(env.BACKUPS, db, uid, bagId, imageUrl, oldKey, undefined, imageOptions)),
      remove: (...args) => removeBagImage(env.BACKUPS, ...args),
    },
  };
}
