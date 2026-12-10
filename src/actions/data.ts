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
import { deleteOption, listOptions, mergeOption, updateOption } from "../lib/db/options";
import { getSettings, getStats, updateSettings } from "../lib/db/stats";
import { todayIn } from "../shared/dates";
import {
  bagCreate,
  bagFilters,
  bagUpdate,
  family,
  freezeEdit,
  id,
  isoDate,
  optionTable,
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
    handler: ({ today, ...bag }) => run(() => createBag(env.DB, bag, day(today))),
  }),
  update: defineAction({
    input: bagUpdate,
    handler: ({ today, ...patch }) => run(() => updateBag(env.DB, patch, day(today))),
  }),
  delete: defineAction({
    input: byId,
    handler: async ({ id }) => {
      await run(() => deleteBag(env.DB, id));
      return { ok: true };
    },
  }),
  freeze: defineAction({
    input: byIdOnDay,
    handler: ({ id, today }) => run(() => freezeBag(env.DB, id, day(today))),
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
};
