import { ActionError, defineAction } from "astro:actions";
import { z } from "astro/zod";
import { env } from "cloudflare:workers";
import {
  createBag,
  deleteBag,
  deleteFreeze,
  editFreeze,
  freezeBag,
  getBag,
  listBags,
  thawBag,
  updateBag,
} from "../lib/db/bags";
import { DbError } from "../lib/db/errors";
import { deleteOption, listOptions, mergeOption, undoMerge, updateOption } from "../lib/db/options";
import { getRestSettings, resetRestConfig, saveRestConfig, setRestEnabled, setRoasterRest } from "../lib/db/rest";
import { getSettings, getStats, updateSettings } from "../lib/db/stats";
import { listProductImageUrls, removeBagImage, scrapeAndStoreBagImage, storeBagImageFromUrl } from "../lib/scrape-image";
import { todayIn } from "../shared/dates";
import {
  bagCreate,
  bagFilters,
  bagUpdate,
  family,
  freezeEdit,
  id,
  isoDate,
  mergeUndo,
  optionTable,
  restSettingsUpdate,
  roasterRestUpdate,
  settingsUpdate,
} from "../shared/schemas";

async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof DbError) throw new ActionError({ code: err.code, message: err.message });
    throw err;
  }
}

const day = (today?: string) => today ?? todayIn();
const byId = z.object({ id });
const byIdOnDay = z.object({ id, today: isoDate.optional() });

export const bags = {
  list: defineAction({
    input: bagFilters,
    handler: ({ today, ...filters }) => run(() => listBags(env.DB, filters, day(today))),
  }),
  get: defineAction({
    input: byIdOnDay,
    handler: ({ id, today }) => run(() => getBag(env.DB, id, day(today))),
  }),
  create: defineAction({
    input: bagCreate,
    handler: async ({ today, ...bag }) => {
      const created = await run(() => createBag(env.DB, bag, day(today)));
      if (created.product_url) {
        const res = await scrapeAndStoreBagImage(env.BACKUPS, env.DB, created.id, created.product_url).catch(() => null);
        if (res?.ok) return { ...created, image_key: res.key };
      }
      return created;
    },
  }),
  update: defineAction({
    input: bagUpdate,
    handler: async ({ today, ...patch }) => {
      const before =
        patch.product_url !== undefined
          ? await env.DB
              .prepare("SELECT product_url, image_key FROM bags WHERE id = ?")
              .bind(patch.id)
              .first<{ product_url: string | null; image_key: string | null }>()
          : null;
      const updated = await run(() => updateBag(env.DB, patch, day(today)));
      if (patch.product_url !== undefined && patch.product_url && patch.product_url !== before?.product_url) {
        const res = await scrapeAndStoreBagImage(env.BACKUPS, env.DB, updated.id, patch.product_url, before?.image_key).catch(
          () => null,
        );
        if (res?.ok) return { ...updated, image_key: res.key };
      }
      return updated;
    },
  }),
  listImages: defineAction({
    input: byId,
    handler: async ({ id }) => {
      const row = await env.DB
        .prepare("SELECT product_url FROM bags WHERE id = ?")
        .bind(id)
        .first<{ product_url: string | null }>();
      if (!row) throw new ActionError({ code: "NOT_FOUND", message: "Bag not found." });
      if (!row.product_url) throw new ActionError({ code: "BAD_REQUEST", message: "Add a product URL first." });
      const res = await listProductImageUrls(row.product_url);
      if (!res.ok) throw new ActionError({ code: "BAD_REQUEST", message: res.reason });
      return { urls: res.urls };
    },
  }),
  setImageFromUrl: defineAction({
    input: z.object({ id, imageUrl: z.string().trim().min(1).max(1000) }),
    handler: async ({ id, imageUrl }) => {
      const row = await env.DB
        .prepare("SELECT image_key FROM bags WHERE id = ?")
        .bind(id)
        .first<{ image_key: string | null }>();
      if (!row) throw new ActionError({ code: "NOT_FOUND", message: "Bag not found." });
      const res = await storeBagImageFromUrl(env.BACKUPS, env.DB, id, imageUrl, row.image_key);
      if (!res.ok) throw new ActionError({ code: "BAD_REQUEST", message: res.reason });
      return { image_key: res.key };
    },
  }),
  refreshImage: defineAction({
    input: byId,
    handler: async ({ id }) => {
      const row = await env.DB
        .prepare("SELECT product_url, image_key FROM bags WHERE id = ?")
        .bind(id)
        .first<{ product_url: string | null; image_key: string | null }>();
      if (!row) throw new ActionError({ code: "NOT_FOUND", message: "Bag not found." });
      if (!row.product_url) throw new ActionError({ code: "BAD_REQUEST", message: "Add a product URL first." });
      const res = await scrapeAndStoreBagImage(env.BACKUPS, env.DB, id, row.product_url, row.image_key);
      if (!res.ok) throw new ActionError({ code: "BAD_REQUEST", message: res.reason });
      return { image_key: res.key };
    },
  }),
  removeImage: defineAction({
    input: byId,
    handler: async ({ id }) => {
      const row = await env.DB
        .prepare("SELECT image_key FROM bags WHERE id = ?")
        .bind(id)
        .first<{ image_key: string | null }>();
      if (!row) throw new ActionError({ code: "NOT_FOUND", message: "Bag not found." });
      await removeBagImage(env.BACKUPS, env.DB, id, row.image_key);
      return { ok: true };
    },
  }),
  delete: defineAction({
    input: byId,
    handler: async ({ id }) => {
      const row = await env.DB
        .prepare("SELECT image_key FROM bags WHERE id = ?")
        .bind(id)
        .first<{ image_key: string | null }>();
      await run(() => deleteBag(env.DB, id));
      if (row?.image_key) await env.BACKUPS.delete(row.image_key).catch(() => {});
      return { ok: true };
    },
  }),
  freeze: defineAction({
    input: byIdOnDay.extend({ mode: z.enum(["bag", "doses"]).optional() }),
    handler: ({ id, today, mode }) => run(() => freezeBag(env.DB, id, day(today), mode)),
  }),
  thaw: defineAction({
    input: byIdOnDay,
    handler: ({ id, today }) => run(() => thawBag(env.DB, id, day(today))),
  }),
  editFreeze: defineAction({
    input: freezeEdit,
    handler: ({ today, ...freeze }) => run(() => editFreeze(env.DB, freeze, day(today))),
  }),
  deleteFreeze: defineAction({
    input: byIdOnDay,
    handler: ({ id, today }) => run(() => deleteFreeze(env.DB, id, day(today))),
  }),
};

const optionName = z.string().trim().min(1).max(120);

export const options = {
  list: defineAction({ handler: () => run(() => listOptions(env.DB)) }),
  update: defineAction({
    input: z.object({ table: optionTable, id, name: optionName.optional(), family: family.nullable().optional() }),
    handler: async (input) => {
      await run(() => updateOption(env.DB, input));
      return { ok: true };
    },
  }),
  merge: defineAction({
    input: z.object({ table: optionTable, id, into: id }),
    handler: (input) => run(() => mergeOption(env.DB, input)),
  }),
  undoMerge: defineAction({
    input: mergeUndo,
    handler: async (input) => {
      await run(() => undoMerge(env.DB, input));
      return { ok: true };
    },
  }),
  delete: defineAction({
    input: z.object({ table: optionTable, id }),
    handler: async (input) => {
      await run(() => deleteOption(env.DB, input));
      return { ok: true };
    },
  }),
};

export const stats = {
  get: defineAction({ handler: () => run(() => getStats(env.DB)) }),
};

export const settings = {
  get: defineAction({ handler: () => run(() => getSettings(env.DB)) }),
  update: defineAction({
    input: settingsUpdate,
    handler: (patch) => run(() => updateSettings(env.DB, patch)),
  }),
  rest: defineAction({ handler: () => run(() => getRestSettings(env.DB)) }),
  updateRest: defineAction({
    input: restSettingsUpdate,
    handler: (patch) => run(() => saveRestConfig(env.DB, patch)),
  }),
  resetRest: defineAction({ handler: () => run(() => resetRestConfig(env.DB)) }),
  setRestEnabled: defineAction({
    input: z.object({ enabled: z.boolean() }),
    handler: async ({ enabled }) => {
      await run(() => setRestEnabled(env.DB, enabled));
      return { ok: true };
    },
  }),
  setRoasterRest: defineAction({
    input: roasterRestUpdate,
    handler: async ({ id, rest_min_days }) => {
      await run(() => setRoasterRest(env.DB, id, rest_min_days));
      return { ok: true };
    },
  }),
};
