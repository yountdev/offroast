import type { ActionAPIContext } from "astro:actions";
import type { z } from "astro/zod";
import { env, waitUntil } from "cloudflare:workers";
import { dataContext } from "../lib/data-context";
import { beforeWrite } from "../lib/limits";
import { defineSafeAction } from "./boundary";
import { definitions, type ActionDef, type DataContext, type QueryDef } from "./definitions";

const context = (ctx: ActionAPIContext) =>
  dataContext(env, ctx.locals.session?.userId ?? 0, ctx.locals.session?.timeZone, waitUntil);

async function run<T>(ctx: ActionAPIContext, writes: boolean, work: (data: DataContext) => Promise<T>) {
  const data = context(ctx);
  if (writes) await beforeWrite(data.db, data.userId);
  return await work(data);
}

function action<S extends z.ZodType, R>({ input, handler, writes }: ActionDef<S, R>) {
  return {
    input,
    handler: (value: z.output<S>, ctx: ActionAPIContext) => run(ctx, writes, (data) => handler(value, data)),
  };
}
function query<R>({ handler, writes }: QueryDef<R>) {
  return defineSafeAction({ handler: (_input, ctx) => run(ctx, writes, (data) => handler(undefined, data)) });
}
export const bags = {
  list: defineSafeAction(action(definitions.bags.list)),
  get: defineSafeAction(action(definitions.bags.get)),
  create: defineSafeAction(action(definitions.bags.create)),
  update: defineSafeAction(action(definitions.bags.update)),
  listImages: defineSafeAction(action(definitions.bags.listImages)),
  setImageFromUrl: defineSafeAction(action(definitions.bags.setImageFromUrl)),
  refreshImage: defineSafeAction(action(definitions.bags.refreshImage)),
  removeImage: defineSafeAction(action(definitions.bags.removeImage)),
  dismissImageError: defineSafeAction(action(definitions.bags.dismissImageError)),
  delete: defineSafeAction(action(definitions.bags.delete)),
  deleted: query(definitions.bags.deleted),
  restore: defineSafeAction(action(definitions.bags.restore)),
  freeze: defineSafeAction(action(definitions.bags.freeze)),
  thaw: defineSafeAction(action(definitions.bags.thaw)),
  editFreeze: defineSafeAction(action(definitions.bags.editFreeze)),
  deleteFreeze: defineSafeAction(action(definitions.bags.deleteFreeze)),
};
export const notes = {
  list: defineSafeAction(action(definitions.notes.list)),
  add: defineSafeAction(action(definitions.notes.add)),
  update: defineSafeAction(action(definitions.notes.update)),
  delete: defineSafeAction(action(definitions.notes.delete)),
};
export const options = {
  list: query(definitions.options.list),
  update: defineSafeAction(action(definitions.options.update)),
  merge: defineSafeAction(action(definitions.options.merge)),
  undoMerge: defineSafeAction(action(definitions.options.undoMerge)),
  delete: defineSafeAction(action(definitions.options.delete)),
};
export const stats = {
  get: query(definitions.stats.get),
};
export const settings = {
  get: query(definitions.settings.get),
  update: defineSafeAction(action(definitions.settings.update)),
  rest: query(definitions.settings.rest),
  updateRest: defineSafeAction(action(definitions.settings.updateRest)),
  resetRest: query(definitions.settings.resetRest),
  setRestEnabled: defineSafeAction(action(definitions.settings.setRestEnabled)),
  setRoasterRest: defineSafeAction(action(definitions.settings.setRoasterRest)),
};
export const pricing = {
  orders: query(definitions.pricing.orders),
  ordersPage: defineSafeAction(action(definitions.pricing.ordersPage)),
  orderChoices: defineSafeAction(action(definitions.pricing.orderChoices)),
  getOrder: defineSafeAction(action(definitions.pricing.getOrder)),
  createOrder: defineSafeAction(action(definitions.pricing.createOrder)),
  updateOrder: defineSafeAction(action(definitions.pricing.updateOrder)),
  deleteOrder: defineSafeAction(action(definitions.pricing.deleteOrder)),
  subscriptions: query(definitions.pricing.subscriptions),
  createSubscription: defineSafeAction(action(definitions.pricing.createSubscription)),
  updateSubscription: defineSafeAction(action(definitions.pricing.updateSubscription)),
  deleteSubscription: defineSafeAction(action(definitions.pricing.deleteSubscription)),
};
