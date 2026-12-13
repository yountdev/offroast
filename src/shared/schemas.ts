import { z } from "astro/zod";
import { isIsoDate } from "./dates";
import { ROAST_LEVELS } from "./rest-window";

export const BAG_STATES = ["sealed", "frozen", "open", "empty"] as const;
export const CAFFEINE_LEVELS = ["regular", "low_caf", "decaf"] as const;
export const TAG_KINDS = ["processing", "varietal", "tasting_note"] as const;
export const FAMILIES = ["pink", "red", "orange", "yellow", "blue", "green", "purple", "brown"] as const;
export const OPTION_TABLES = ["roasters", "origins", "tags"] as const;

export type CaffeineLevel = (typeof CAFFEINE_LEVELS)[number];
export type TagKind = (typeof TAG_KINDS)[number];
export type Family = (typeof FAMILIES)[number];
export type OptionTable = (typeof OPTION_TABLES)[number];

export const isoDate = z.string().refine(isIsoDate, "Use a YYYY-MM-DD date");
export const bagState = z.enum(BAG_STATES);
export const caffeineLevel = z.enum(CAFFEINE_LEVELS);
export const settableState = z.enum(["sealed", "open", "empty"]);
export const family = z.enum(FAMILIES);
export const optionTable = z.enum(OPTION_TABLES);
export const id = z.number().int().positive();
export const roastLevel = z.enum(ROAST_LEVELS);
const agtron = z.number().int().min(0).max(150);
const restDays = z.number().int().min(0).max(365);

const name = z.string().trim().min(1).max(120);
const optionalName = z.string().trim().max(120).nullable().optional().transform((v) => (v ? v : null));
const patchName = z
  .string()
  .trim()
  .max(120)
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v || null));
const optionalUrl = z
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

export const bagFields = z.object({
  name,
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
});

export const bagCreate = bagFields.extend({ today: isoDate.optional() });

export const bagUpdate = z.object({
  id,
  name: name.optional(),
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
  today: isoDate.optional(),
});

export const bagFilters = z
  .object({
    state: bagState.optional(),
    caffeine: caffeineLevel.optional(),
    roaster: id.optional(),
    tag: id.optional(),
    today: isoDate.optional(),
  })
  .default({});

export const freezeEdit = z.object({
  id,
  started_on: isoDate,
  ended_on: isoDate.nullable().optional(),
  today: isoDate.optional(),
});

export type BagCreate = z.output<typeof bagCreate>;
export type BagUpdate = z.output<typeof bagUpdate>;
export type BagFilters = z.output<typeof bagFilters>;

export const settingsUpdate = z.object({
  weekly_grams: z.number().int().min(1).max(10_000).optional(),
  other_threshold: z.number().int().min(0).max(100).optional(),
  show_roast_level: z.boolean().optional(),
  rewind_dismissed: z.number().int().min(0).max(9999).optional(),
  rewind_enabled: z.boolean().optional(),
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
export const mergeUndo = z.object({
  table: optionTable,
  into: id,
  from: z.object({
    id,
    name,
    kind: z.enum(TAG_KINDS).optional(),
    family: family.nullable().optional(),
    rest_min_days: restDays.nullable().optional(),
  }),
  bags: idList,
  added: idList,
});
export type MergeUndo = z.output<typeof mergeUndo>;
