import type { DataContext } from "../actions/definitions";
import { listProductImageUrls, removeBagImage, scrapeAndStoreBagImage, storeBagImageFromUrl } from "./scrape-image";
import { todayIn } from "../shared/dates";

export function dataContext(env: Pick<Env, "DB" | "BACKUPS">, userId: number): DataContext {
  if (!userId) throw new Error("A data context needs a user.");
  return {
    userId,
    get db() {
      return env.DB;
    },
    today: todayIn,
    images: {
      scrape: (...args) => scrapeAndStoreBagImage(env.BACKUPS, ...args),
      listUrls: listProductImageUrls,
      storeFromUrl: (...args) => storeBagImageFromUrl(env.BACKUPS, ...args),
      remove: (...args) => removeBagImage(env.BACKUPS, ...args),
      delete: (key) => env.BACKUPS.delete(key),
    },
  };
}
