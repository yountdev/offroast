import { z } from "astro/zod";
import { hasBagIdentity } from "./bag-title";
import { CURRENCY_CODES, MAX_MONEY_UNITS, orderPartsError } from "./cost";
import { isIsoDate } from "./dates";
import { BAG_STATES, CAFFEINE_LEVELS, FAMILIES, OPTION_TABLES, readFamily, TAG_KINDS } from "./enums";
import { MAX_NOTE } from "./note";
import { ROAST_LEVELS } from "./rest-window";
import { SETTING_BOUNDS } from "./settings";

export { BAG_STATES } from "./enums";
export type { CaffeineLevel, TagKind, Family, OptionTable } from "./enums";

export const isoDate = z.string().refine(isIsoDate, "Use a YYYY-MM-DD date");
export const bagState = z.enum(BAG_STATES);
export const caffeineLevel = z.enum(CAFFEINE_LEVELS);
export const settableState = z.enum(["sealed", "open", "empty"]);
/** A family someone picked. A tab from before Tea or Orchard fruit went away can still send `blue` or `orange`, and `orange` needs the note's name to read. */
export const family = z.enum([...FAMILIES, "blue", "orange"]).transform((v) => (v === "blue" ? "green" : v));
/** A family from an earlier copy of a note, which can be from another version of the app. */
export const storedFamily = z.string().max(40).nullable();
export const readNote = <T extends { name: string; family?: string | null }>(note: T) => ({
  ...note,
  family: readFamily(note.family, note.name),
});
export const optionTable = z.enum(OPTION_TABLES);
export const id = z.number().int().positive();
export const roastLevel = z.enum(ROAST_LEVELS);
export const agtron = z.number().int().min(0).max(150);
export const restDays = z.number().int().min(0).max(365);

const name = z.string().trim().min(1).max(120);
const bagName = z.string().trim().max(120);
export const optionalName = z
  .string()
  .trim()
  .max(120)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));
const patchName = z
  .string()
  .trim()
  .max(120)
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));
export const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https?:\/\/.+/i.test(v), "Use an http:// or https:// URL");
const patchUrl = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null))
  .refine((v) => v === undefined || v === null || /^https?:\/\/.+/i.test(v), "Use an http:// or https:// URL");
const tagList = z
  .array(name)
  .max(200)
  .transform((names) => names.filter((n, i) => names.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i));

export const cents = z.number().int().min(0).max(MAX_MONEY_UNITS);
const sellerName = z.string().trim().min(1).max(120);

/** Which order a bag belongs to: none, one that exists, or a new one created with the bag. */
export const orderChoice = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("existing"), id }),
  z.object({
    kind: z.literal("new"),
    seller: sellerName.nullable().default(null),
    subscription_id: id.nullable().default(null),
    ordered_on: isoDate,
    total_cents: cents,
    shipping_cents: cents.default(0),
    tax_cents: cents.default(0),
    discount_cents: cents.default(0),
  }),
]);
export type OrderChoice = z.output<typeof orderChoice>;

export const bagFields = z.object({
  name: bagName.default(""),
  state: settableState.default("sealed"),
  caffeine: caffeineLevel.default("regular"),
  decaf_method: optionalName,
  low_caf_reason: optionalName,
  product_url: optionalUrl,
  roaster: optionalName,
  origin: optionalName,
  region: optionalName,
  producer: optionalName,
  farm: optionalName,
  amount_g: z.number().int().positive().max(100_000).default(100),
  roast_date: isoDate.nullable().default(null),
  roast_level: roastLevel.nullable().default(null),
  agtron: agtron.nullable().default(null),
  rest_days: restDays.nullable().default(null),
  processing: tagList.default([]),
  varietals: tagList.default([]),
  tasting_notes: tagList.default([]),
  order: orderChoice.optional(),
  item_cents: cents.nullable().optional(),
});

export const bagCreate = bagFields
  .extend({ frozen: z.boolean().optional(), today: isoDate.optional(), skip_image_scrape: z.boolean().optional() })
  .refine(hasBagIdentity, {
    message: "Add a name, origin, process, variety, or roaster to identify this bag.",
    path: ["name"],
  });

export const bagUpdate = z.object({
  id,
  name: bagName.optional(),
  state: settableState.optional(),
  caffeine: caffeineLevel.optional(),
  decaf_method: patchName,
  low_caf_reason: patchName,
  product_url: patchUrl,
  roaster: patchName,
  origin: patchName,
  region: patchName,
  producer: patchName,
  farm: patchName,
  amount_g: z.number().int().positive().max(100_000).optional(),
  roast_date: isoDate.nullable().optional(),
  roast_level: roastLevel.nullable().optional(),
  agtron: agtron.nullable().optional(),
  rest_days: restDays.nullable().optional(),
  opened_on: isoDate.nullable().optional(),
  emptied_on: isoDate.nullable().optional(),
  processing: tagList.optional(),
  varietals: tagList.optional(),
  tasting_notes: tagList.optional(),
  order: orderChoice.optional(),
  item_cents: cents.nullable().optional(),
  today: isoDate.optional(),
});

export const bagFilters = z
  .object({
    state: bagState.optional(),
    caffeine: caffeineLevel.optional(),
    roaster: id.optional(),
    tag: id.optional(),
    today: isoDate.optional(),
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).max(100_000).optional(),
  })
  .default({});

export const freezeEdit = z.object({
  id,
  started_on: isoDate,
  ended_on: isoDate.nullable().optional(),
  today: isoDate.optional(),
});

const CONTROL = /[^\P{Cc}\n\t]/gu;
export const noteBody = z
  .string()
  .transform((v) => v.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim())
  .pipe(z.string().min(1, "Write something first.").max(MAX_NOTE, "A note can be at most 5,000 characters."));

export type BagCreate = z.output<typeof bagCreate>;
export type BagUpdate = z.output<typeof bagUpdate>;
export type BagFilters = z.output<typeof bagFilters>;

export const settingsUpdate = z.object({
  weekly_grams: z.number().int().min(SETTING_BOUNDS.weekly_grams.min).max(SETTING_BOUNDS.weekly_grams.max).optional(),
  other_threshold: z
    .number()
    .int()
    .min(SETTING_BOUNDS.other_threshold.min)
    .max(SETTING_BOUNDS.other_threshold.max)
    .optional(),
  show_roast_level: z.boolean().optional(),
  rewind_dismissed: z.number().int().min(0).max(9999).optional(),
  rewind_enabled: z.boolean().optional(),
  up_next_enabled: z.boolean().optional(),
  coffee_name_enabled: z.boolean().optional(),
  price_tracking: z.boolean().optional(),
  currency: z.enum(CURRENCY_CODES).optional(),
  agtron_enabled: z.boolean().optional(),
  keyboard_shortcuts_enabled: z.boolean().optional(),
});
export type SettingsUpdate = z.output<typeof settingsUpdate>;

const day = z.number().int().min(0).max(730);
const levelWindow = z
  .object({ ready: day, peak_start: day, peak_end: day })
  .refine((w) => w.ready <= w.peak_start && w.peak_start <= w.peak_end, {
    message: "Each level needs ready ≤ peak from ≤ peak to.",
  });

export const restSettingsUpdate = z.object({
  windows: z.record(roastLevel, levelWindow),
  decaf: z.object({ start: z.number().int().min(0).max(90) }),
});
export type RestSettingsUpdate = z.output<typeof restSettingsUpdate>;

export const roasterRestUpdate = z.object({ id, rest_min_days: restDays.nullable() });

const idList = z.array(id).max(10_000);
const position = z.number().int().min(0).max(10_000).nullable();
export const mergeUndo = z.object({
  table: optionTable,
  into: id,
  from: z
    .object({
      id,
      name,
      kind: z.enum(TAG_KINDS).optional(),
      family: storedFamily.optional(),
      rest_min_days: restDays.nullable().optional(),
    })
    .transform(readNote),
  bags: idList,
  added: idList,
  /** For tasting notes: each bag, where the merged note was on it, and where the one it became was. */
  positions: z
    .array(z.tuple([id, position, position]))
    .max(10_000)
    .optional(),
});
export type MergeUndo = z.output<typeof mergeUndo>;

const note = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));

export const orderCreate = z
  .object({
    seller: sellerName.nullable().default(null),
    ordered_on: isoDate,
    items_cents: cents.nullable().optional(),
    shipping_cents: cents.default(0),
    tax_cents: cents.default(0),
    discount_cents: cents.default(0),
    total_cents: cents,
    note,
  })
  .superRefine((o, ctx) => {
    const err = orderPartsError(o.total_cents, o.shipping_cents, o.tax_cents, o.discount_cents);
    if (err) ctx.addIssue({ code: "custom", message: err, path: ["shipping_cents"] });
  });
export type OrderCreate = z.output<typeof orderCreate>;

export const orderUpdate = z.object({
  id,
  seller: sellerName.nullable().optional(),
  ordered_on: isoDate.optional(),
  items_cents: cents.nullable().optional(),
  shipping_cents: cents.optional(),
  tax_cents: cents.optional(),
  discount_cents: cents.optional(),
  total_cents: cents.optional(),
  note,
});
export type OrderUpdate = z.output<typeof orderUpdate>;

const ordersCursor = z.object({
  ordered_on: isoDate,
  id,
});
const optionalOrdersFilter = z
  .string()
  .trim()
  .max(120)
  .nullable()
  .transform((v) => (v ? v : undefined))
  .optional();
export const ordersPageInput = z
  .object({
    limit: z.number().int().min(1).max(100).default(24),
    cursor: ordersCursor.nullable().optional(),
    seller: optionalOrdersFilter,
    query: optionalOrdersFilter,
  })
  .default({ limit: 24 });
export type OrdersCursor = z.output<typeof ordersCursor>;

const subscriptionBase = z.object({
  seller: sellerName,
  name: z
    .string()
    .trim()
    .max(40)
    .nullable()
    .transform((v) => v || null)
    .optional(),
  bags_per_box: z.number().int().min(1).max(50),
  price_cents: cents,
  shipping_cents: cents,
  tax_cents: cents,
  active: z.boolean(),
});
export const subscriptionFields = subscriptionBase.extend({
  shipping_cents: cents.default(0),
  tax_cents: cents.default(0),
  active: z.boolean().default(true),
});
// partial() keeps defaults, so updates build on the fields without them.
export const subscriptionUpdate = subscriptionBase.partial().extend({ id, ended: z.boolean().optional() });
export type SubscriptionFields = z.output<typeof subscriptionFields>;
export type SubscriptionUpdate = z.output<typeof subscriptionUpdate>;
