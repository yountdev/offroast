import { ActionError, defineAction } from "astro:actions";
import type { z } from "astro/zod";
import { env } from "cloudflare:workers";
import { DbError } from "../lib/db/errors";
import { listProductImageUrls, removeBagImage, scrapeAndStoreBagImage, storeBagImageFromUrl } from "../lib/scrape-image";
import { todayIn } from "../shared/dates";
import { definitions, type ActionDef, type QueryDef, type DataContext } from "./definitions";

const context: DataContext = {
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

async function run<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (err) {
    if (err instanceof DbError) throw new ActionError({ code: err.code, message: err.message });
    throw err;
  }
}

function action<S extends z.ZodType, R>({ input, handler }: ActionDef<S, R>) {
  return { input, handler: (value: z.output<S>) => run(() => handler(value, context)) };
}
function query<R>({ handler }: QueryDef<R>) {
  return defineAction({ handler: () => run(() => handler(undefined, context)) });
}
export const bags = {
  list: defineAction(action(definitions.bags.list)),
  get: defineAction(action(definitions.bags.get)),
  create: defineAction(action(definitions.bags.create)),
  update: defineAction(action(definitions.bags.update)),
  listImages: defineAction(action(definitions.bags.listImages)),
  setImageFromUrl: defineAction(action(definitions.bags.setImageFromUrl)),
  refreshImage: defineAction(action(definitions.bags.refreshImage)),
  removeImage: defineAction(action(definitions.bags.removeImage)),
  delete: defineAction(action(definitions.bags.delete)),
  freeze: defineAction(action(definitions.bags.freeze)),
  thaw: defineAction(action(definitions.bags.thaw)),
  editFreeze: defineAction(action(definitions.bags.editFreeze)),
  deleteFreeze: defineAction(action(definitions.bags.deleteFreeze)),
};
export const options = {
  list: query(definitions.options.list),
  update: defineAction(action(definitions.options.update)),
  merge: defineAction(action(definitions.options.merge)),
  undoMerge: defineAction(action(definitions.options.undoMerge)),
  delete: defineAction(action(definitions.options.delete)),
};
export const stats = {
  get: query(definitions.stats.get),
};
export const settings = {
  get: query(definitions.settings.get),
  update: defineAction(action(definitions.settings.update)),
  rest: query(definitions.settings.rest),
  updateRest: defineAction(action(definitions.settings.updateRest)),
  resetRest: query(definitions.settings.resetRest),
  setRestEnabled: defineAction(action(definitions.settings.setRestEnabled)),
  setRoasterRest: defineAction(action(definitions.settings.setRoasterRest)),
};
export const pricing = {
  orders: query(definitions.pricing.orders),
  getOrder: defineAction(action(definitions.pricing.getOrder)),
  updateOrder: defineAction(action(definitions.pricing.updateOrder)),
  deleteOrder: defineAction(action(definitions.pricing.deleteOrder)),
  subscriptions: query(definitions.pricing.subscriptions),
  createSubscription: defineAction(action(definitions.pricing.createSubscription)),
  updateSubscription: defineAction(action(definitions.pricing.updateSubscription)),
  deleteSubscription: defineAction(action(definitions.pricing.deleteSubscription)),
};
