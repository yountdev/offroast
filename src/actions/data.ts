import { ActionError, defineAction, type ActionAPIContext } from "astro:actions";
import type { z } from "astro/zod";
import { env, waitUntil } from "cloudflare:workers";
import { asDbError, DbError } from "../lib/db/errors";
import { dataContext } from "../lib/data-context";
import { beforeWrite } from "../lib/limits";
import { definitions, type ActionDef, type DataContext, type QueryDef } from "./definitions";

const context = (ctx: ActionAPIContext) =>
  dataContext(env, ctx.locals.session?.userId ?? 0, ctx.locals.session?.timeZone, waitUntil);

async function run<T>(ctx: ActionAPIContext, writes: boolean, work: (data: DataContext) => Promise<T>) {
  try {
    const data = context(ctx);
    if (writes) await beforeWrite(data.db, data.userId);
    return await work(data);
  } catch (thrown) {
    const err = asDbError(thrown);
    if (err instanceof DbError) throw new ActionError({ code: err.code, message: err.message });
    throw err;
  }
}

function action<S extends z.ZodType, R>({ input, handler, writes }: ActionDef<S, R>) {
  return {
    input,
    handler: (value: z.output<S>, ctx: ActionAPIContext) => run(ctx, writes, (data) => handler(value, data)),
  };
}
function query<R>({ handler, writes }: QueryDef<R>) {
  return defineAction({ handler: (_input, ctx) => run(ctx, writes, (data) => handler(undefined, data)) });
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
  dismissImageError: defineAction(action(definitions.bags.dismissImageError)),
  delete: defineAction(action(definitions.bags.delete)),
  deleted: query(definitions.bags.deleted),
  restore: defineAction(action(definitions.bags.restore)),
  freeze: defineAction(action(definitions.bags.freeze)),
  thaw: defineAction(action(definitions.bags.thaw)),
  editFreeze: defineAction(action(definitions.bags.editFreeze)),
  deleteFreeze: defineAction(action(definitions.bags.deleteFreeze)),
};
export const notes = {
  list: defineAction(action(definitions.notes.list)),
  add: defineAction(action(definitions.notes.add)),
  update: defineAction(action(definitions.notes.update)),
  delete: defineAction(action(definitions.notes.delete)),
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
  ordersPage: defineAction(action(definitions.pricing.ordersPage)),
  orderChoices: defineAction(action(definitions.pricing.orderChoices)),
  getOrder: defineAction(action(definitions.pricing.getOrder)),
  createOrder: defineAction(action(definitions.pricing.createOrder)),
  updateOrder: defineAction(action(definitions.pricing.updateOrder)),
  deleteOrder: defineAction(action(definitions.pricing.deleteOrder)),
  subscriptions: query(definitions.pricing.subscriptions),
  createSubscription: defineAction(action(definitions.pricing.createSubscription)),
  updateSubscription: defineAction(action(definitions.pricing.updateSubscription)),
  deleteSubscription: defineAction(action(definitions.pricing.deleteSubscription)),
};
