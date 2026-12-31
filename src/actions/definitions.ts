// The data actions, written once against a plain database and image store. The server wraps them in
// Astro actions (src/actions/data.ts); the demo runs the same handlers in the browser (src/demo/actions.ts).
import { z } from "astro/zod";
import { deferLogged } from "../lib/defer";
import { errorFields, log } from "../lib/log";
import {
  type Bag,
  createBag,
  deleteFreeze,
  editFreeze,
  freezeBag,
  getBag,
  listBags,
  thawBag,
  updateBagForAction,
  weightPresets,
} from "../lib/db/bags";
import { addNote, deleteNote, listNotes, updateNote } from "../lib/db/notes";
import { deleteBag, listDeletedBags, restoreBag } from "../lib/db/trash";
import { badRequest, notFound, serviceUnavailable } from "../lib/db/errors";
import { deleteOption, listOptions, mergeOption, undoMerge, updateOption } from "../lib/db/options";
import { getRestSettings, resetRestConfig, saveRestConfig, setRestEnabled, setRoasterRest } from "../lib/db/rest";
import { getSettings, getStats, updateSettings } from "../lib/db/stats";
import {
  createOrder,
  createSubscription,
  deleteOrder,
  deleteSubscription,
  getOrder,
  listOrders,
  listOrdersPage,
  listSubscriptions,
  loadSpendYear,
  orderChoices,
  updateOrder,
  updateSubscription,
} from "../lib/db/pricing";
import {
  bagCreate,
  bagFilters,
  bagUpdate,
  family,
  freezeEdit,
  id,
  isoDate,
  mergeUndo,
  noteBody,
  optionTable,
  orderCreate,
  ordersPageInput,
  orderUpdate,
  subscriptionFields,
  subscriptionUpdate,
  restSettingsUpdate,
  roasterRestUpdate,
  settingsUpdate,
} from "../shared/schemas";

export type ImageResult =
  | { ok: true; key: string }
  | { ok: false; reason: string; kind?: "invalid" | "unsupported_media_type" | "storage_unavailable" };

export interface ScrapeGuard {
  productUrl: string | null;
  imageKey: string | null;
}

/** Where bag photos live: R2 on the server, IndexedDB in the demo. */
export interface ImageStore {
  scrape(
    db: D1Database,
    userId: number,
    bagId: number,
    productUrl: string,
    oldKey?: string | null,
    guard?: ScrapeGuard,
  ): Promise<ImageResult>;
  listUrls(productUrl: string): Promise<{ ok: true; urls: string[] } | { ok: false; reason: string }>;
  storeFromUrl(
    db: D1Database,
    userId: number,
    bagId: number,
    imageUrl: string,
    oldKey: string | null,
  ): Promise<ImageResult>;
  remove(db: D1Database, userId: number, bagId: number, oldKey: string | null): Promise<void>;
}

export interface DataContext {
  db: D1Database;
  userId: number;
  images: ImageStore;
  /** Today for requests that don't send one. */
  today: () => string;
  /** Runs work after the response is sent (the Worker's waitUntil). */
  defer?: (work: Promise<unknown>) => void;
}

export interface ActionDef<S extends z.ZodType, R> {
  /** Counts toward the hourly limit and stops in read-only mode. */
  writes: boolean;
  input: S;
  handler: (input: z.output<S>, ctx: DataContext) => Promise<R>;
}
export interface QueryDef<R> {
  writes: boolean;
  input: undefined;
  handler: (input: undefined, ctx: DataContext) => Promise<R>;
}

const action = <S extends z.ZodType, R>(input: S, handler: ActionDef<S, R>["handler"]): ActionDef<S, R> => ({
  writes: true,
  input,
  handler,
});
const read = <S extends z.ZodType, R>(input: S, handler: ActionDef<S, R>["handler"]): ActionDef<S, R> => ({
  writes: false,
  input,
  handler,
});
const query = <R>(handler: (ctx: DataContext) => Promise<R>, writes = false): QueryDef<R> => ({
  writes,
  input: undefined,
  handler: (_, ctx) => handler(ctx),
});

const byId = z.object({ id });
const byIdOnDay = z.object({ id, today: isoDate.optional() });
const optionName = z.string().trim().min(1).max(120);

async function imageRow(db: D1Database, userId: number, bagId: number) {
  const row = await db
    .prepare("SELECT product_url, image_key, image_scrape_error FROM bags WHERE user_id = ? AND id = ?")
    .bind(userId, bagId)
    .first<{ product_url: string | null; image_key: string | null; image_scrape_error: string | null }>();
  if (!row) throw notFound("Bag");
  return row;
}

const SCRAPE_CHANGED_REASON = "Bag changed while fetching photo.";
const SCRAPE_FALLBACK_ERROR = "Couldn't fetch a photo from the product page.";

async function setImageScrapeError(db: D1Database, userId: number, bagId: number, productUrl: string, reason: string) {
  await db
    .prepare(
      "UPDATE bags SET image_scrape_error = ? WHERE user_id = ? AND id = ? AND product_url IS ? AND image_key IS NULL",
    )
    .bind(reason, userId, bagId, productUrl)
    .run()
    .catch((err) => {
      log.error("bag.image_scrape_error_update_failed", { bagId, ...errorFields(err) });
    });
}

async function clearImageScrapeError(db: D1Database, userId: number, bagId: number) {
  await db
    .prepare("UPDATE bags SET image_scrape_error = NULL WHERE user_id = ? AND id = ?")
    .bind(userId, bagId)
    .run()
    .catch((err) => {
      log.error("bag.image_scrape_error_clear_failed", { bagId, ...errorFields(err) });
    });
}

async function scrapeBagImage<T extends Bag>(
  ctx: DataContext,
  bag: T,
  productUrl: string,
  oldKey: string | null,
): Promise<T> {
  const runScrape = async (): Promise<ImageResult> => {
    try {
      const res = await ctx.images.scrape(ctx.db, ctx.userId, bag.id, productUrl, oldKey, {
        productUrl: bag.product_url,
        imageKey: bag.image_key,
      });
      if (res.ok) {
        if (bag.image_scrape_error) {
          await clearImageScrapeError(ctx.db, ctx.userId, bag.id);
        }
      } else {
        log.warn("bag.image_scrape_failed", {
          bagId: bag.id,
          kind: res.kind ?? (res.reason === SCRAPE_CHANGED_REASON ? "bag_changed" : "scrape_failed"),
          reason: res.reason,
        });
        if (!bag.image_key && res.reason !== SCRAPE_CHANGED_REASON) {
          await setImageScrapeError(ctx.db, ctx.userId, bag.id, productUrl, res.reason);
        }
      }
      return res;
    } catch (err) {
      if (!bag.image_key) {
        await setImageScrapeError(ctx.db, ctx.userId, bag.id, productUrl, SCRAPE_FALLBACK_ERROR);
      }
      throw err;
    }
  };
  if (ctx.defer) {
    deferLogged(ctx.defer, "bag.image_scrape_error", runScrape, { bagId: bag.id });
    return bag;
  }
  let res: ImageResult | null;
  try {
    res = await runScrape();
  } catch (err) {
    log.error("bag.image_scrape_error", { bagId: bag.id, ...errorFields(err) });
    res = null;
  }
  if (res?.ok) return { ...bag, image_key: res.key, image_scrape_error: null };
  if (res && !res.ok && !bag.image_key && res.reason !== SCRAPE_CHANGED_REASON) {
    return { ...bag, image_scrape_error: res.reason };
  }
  return res === null && !bag.image_key ? { ...bag, image_scrape_error: SCRAPE_FALLBACK_ERROR } : bag;
}

function unwrapImageResult(res: ImageResult): { image_key: string } {
  if (!res.ok) {
    if (res.kind === "storage_unavailable") throw serviceUnavailable(res.reason);
    throw badRequest(res.reason);
  }
  return { image_key: res.key };
}

async function requireNameWhenEnabled(db: D1Database, userId: number, name: string) {
  if (name.trim()) return;
  const row = await db
    .prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'coffee_name_enabled'")
    .bind(userId)
    .first<{ value: string }>();
  if ((row?.value ?? "1") === "1") throw badRequest("Give the bag a name.");
}

export const bags = {
  list: read(bagFilters, ({ today, ...filters }, ctx) => listBags(ctx.db, ctx.userId, filters, today ?? ctx.today())),
  get: read(byIdOnDay, ({ id, today }, ctx) => getBag(ctx.db, ctx.userId, id, today ?? ctx.today())),
  create: action(bagCreate, async ({ today, skip_image_scrape, ...bag }, ctx) => {
    await requireNameWhenEnabled(ctx.db, ctx.userId, bag.name);
    const created = await createBag(ctx.db, ctx.userId, bag, today ?? ctx.today());
    if (created.product_url && !skip_image_scrape) return scrapeBagImage(ctx, created, created.product_url, null);
    return created;
  }),
  update: action(bagUpdate, async ({ today, ...patch }, ctx) => {
    const { bag: updated, before } = await updateBagForAction(ctx.db, ctx.userId, patch, today ?? ctx.today());
    if (patch.product_url !== undefined && patch.product_url && patch.product_url !== before.product_url) {
      return scrapeBagImage(ctx, updated, patch.product_url, before.image_key);
    }
    return updated;
  }),
  listImages: read(byId, async ({ id }, ctx) => {
    const row = await imageRow(ctx.db, ctx.userId, id);
    if (!row.product_url) throw badRequest("Add a product URL first.");
    const res = await ctx.images.listUrls(row.product_url);
    if (!res.ok) throw badRequest(res.reason);
    return { urls: res.urls };
  }),
  setImageFromUrl: action(
    z.object({ id, imageUrl: z.string().trim().min(1).max(1000) }),
    async ({ id, imageUrl }, ctx) => {
      const row = await imageRow(ctx.db, ctx.userId, id);
      const res = await ctx.images.storeFromUrl(ctx.db, ctx.userId, id, imageUrl, row.image_key);
      if (res.ok && row.image_scrape_error) await clearImageScrapeError(ctx.db, ctx.userId, id);
      return unwrapImageResult(res);
    },
  ),
  refreshImage: action(byId, async ({ id }, ctx) => {
    const row = await imageRow(ctx.db, ctx.userId, id);
    if (!row.product_url) throw badRequest("Add a product URL first.");
    const res = await ctx.images.scrape(ctx.db, ctx.userId, id, row.product_url, row.image_key);
    if (res.ok) {
      if (row.image_scrape_error) await clearImageScrapeError(ctx.db, ctx.userId, id);
    } else {
      await setImageScrapeError(ctx.db, ctx.userId, id, row.product_url, res.reason);
    }
    return unwrapImageResult(res);
  }),
  removeImage: action(byId, async ({ id }, ctx) => {
    const row = await imageRow(ctx.db, ctx.userId, id);
    await ctx.images.remove(ctx.db, ctx.userId, id, row.image_key);
    if (row.image_scrape_error) await clearImageScrapeError(ctx.db, ctx.userId, id);
    return { ok: true };
  }),
  dismissImageError: action(byId, async ({ id }, ctx) => {
    const row = await imageRow(ctx.db, ctx.userId, id);
    if (row.image_scrape_error) {
      await ctx.db
        .prepare("UPDATE bags SET image_scrape_error = NULL WHERE user_id = ? AND id = ?")
        .bind(ctx.userId, id)
        .run();
    }
    return { ok: true };
  }),
  delete: action(byId, async ({ id }, ctx) => {
    const deletedId = await deleteBag(ctx.db, ctx.userId, id);
    return { ok: true, deletedId };
  }),
  deleted: query((ctx) => listDeletedBags(ctx.db, ctx.userId)),
  restore: action(byId, async ({ id }, ctx) => {
    await restoreBag(ctx.db, ctx.userId, id);
    return { ok: true };
  }),
  freeze: action(byIdOnDay.extend({ mode: z.enum(["bag", "doses"]).optional() }), ({ id, today, mode }, ctx) =>
    freezeBag(ctx.db, ctx.userId, id, today ?? ctx.today(), mode),
  ),
  thaw: action(
    byIdOnDay.extend({ state: z.enum(["sealed", "open", "empty"]).optional() }),
    ({ id, today, state }, ctx) => thawBag(ctx.db, ctx.userId, id, today ?? ctx.today(), state),
  ),
  editFreeze: action(freezeEdit, ({ today, ...freeze }, ctx) =>
    editFreeze(ctx.db, ctx.userId, freeze, today ?? ctx.today()),
  ),
  deleteFreeze: action(byIdOnDay, ({ id, today }, ctx) => deleteFreeze(ctx.db, ctx.userId, id, today ?? ctx.today())),
};

export const notes = {
  list: read(z.object({ bag_id: id }), ({ bag_id }, ctx) => listNotes(ctx.db, ctx.userId, bag_id)),
  add: action(z.object({ bag_id: id, body: noteBody }), ({ bag_id, body }, ctx) =>
    addNote(ctx.db, ctx.userId, bag_id, body),
  ),
  update: action(z.object({ id, body: noteBody }), ({ id, body }, ctx) => updateNote(ctx.db, ctx.userId, id, body)),
  delete: action(byId, async ({ id }, ctx) => {
    await deleteNote(ctx.db, ctx.userId, id);
    return { ok: true };
  }),
};

export const options = {
  list: query(async (ctx) => {
    const [options, presets] = await Promise.all([listOptions(ctx.db, ctx.userId), weightPresets(ctx.db, ctx.userId)]);
    return { ...options, weight_presets: presets };
  }),
  update: action(
    z.object({ table: optionTable, id, name: optionName.optional(), family: family.nullable().optional() }),
    async (input, ctx) => {
      await updateOption(ctx.db, ctx.userId, input);
      return { ok: true };
    },
  ),
  merge: action(z.object({ table: optionTable, id, into: id }), (input, ctx) => mergeOption(ctx.db, ctx.userId, input)),
  undoMerge: action(mergeUndo, async (input, ctx) => {
    await undoMerge(ctx.db, ctx.userId, input);
    return { ok: true };
  }),
  delete: action(z.object({ table: optionTable, id }), async (input, ctx) => {
    await deleteOption(ctx.db, ctx.userId, input);
    return { ok: true };
  }),
};

export const stats = {
  get: query((ctx) => getStats(ctx.db, ctx.userId)),
};

export const settings = {
  get: query((ctx) => getSettings(ctx.db, ctx.userId)),
  update: action(settingsUpdate, (patch, ctx) => updateSettings(ctx.db, ctx.userId, patch)),
  rest: query((ctx) => getRestSettings(ctx.db, ctx.userId)),
  updateRest: action(restSettingsUpdate, (patch, ctx) => saveRestConfig(ctx.db, ctx.userId, patch)),
  resetRest: query((ctx) => resetRestConfig(ctx.db, ctx.userId), true),
  setRestEnabled: action(z.object({ enabled: z.boolean() }), async ({ enabled }, ctx) => {
    await setRestEnabled(ctx.db, ctx.userId, enabled);
    return { ok: true };
  }),
  setRoasterRest: action(roasterRestUpdate, async ({ id, rest_min_days }, ctx) => {
    await setRoasterRest(ctx.db, ctx.userId, id, rest_min_days);
    return { ok: true };
  }),
};

export const pricing = {
  orders: query(async (ctx) => listOrders(ctx.db, ctx.userId, (await getSettings(ctx.db, ctx.userId)).currency)),
  ordersPage: read(ordersPageInput, async (input, ctx) =>
    listOrdersPage(ctx.db, ctx.userId, input, (await getSettings(ctx.db, ctx.userId)).currency),
  ),
  orderChoices: read(
    z.object({ today: isoDate.optional(), current: id.nullable().optional() }).default({}),
    async ({ today, current }, ctx) =>
      orderChoices(
        ctx.db,
        ctx.userId,
        today ?? ctx.today(),
        current ?? null,
        (await getSettings(ctx.db, ctx.userId)).currency,
      ),
  ),
  spend: read(
    z.object({ today: isoDate.optional(), year: z.number().int().min(1970).max(9999).optional() }).default({}),
    ({ today, year }, ctx) => loadSpendYear(ctx.db, ctx.userId, today ?? ctx.today(), year?.toString()),
  ),
  getOrder: read(byId, async ({ id }, ctx) => {
    const order = await getOrder(ctx.db, ctx.userId, id);
    if (!order) throw notFound("Order");
    return order;
  }),
  createOrder: action(orderCreate, (input, ctx) => createOrder(ctx.db, ctx.userId, input)),
  updateOrder: action(orderUpdate, async (patch, ctx) => {
    await updateOrder(ctx.db, ctx.userId, patch);
    return { ok: true };
  }),
  deleteOrder: action(byId, async ({ id }, ctx) => {
    await deleteOrder(ctx.db, ctx.userId, id);
    return { ok: true };
  }),
  subscriptions: query((ctx) => listSubscriptions(ctx.db, ctx.userId)),
  createSubscription: action(subscriptionFields, (input, ctx) => createSubscription(ctx.db, ctx.userId, input)),
  updateSubscription: action(subscriptionUpdate, async (patch, ctx) => {
    await updateSubscription(ctx.db, ctx.userId, patch);
    return { ok: true };
  }),
  deleteSubscription: action(byId, async ({ id }, ctx) => {
    await deleteSubscription(ctx.db, ctx.userId, id);
    return { ok: true };
  }),
};

export const definitions = { bags, notes, options, stats, settings, pricing };
