import { z } from "astro/zod";
import { MAX_BACKUP_BYTES, RESTORABLE_KEYS } from "./backup-preview";
import { readFamily, TAG_KINDS } from "./enums";
import {
  bagState,
  caffeineLevel,
  id,
  isoDate,
  noteBody,
  restSettingsUpdate,
  roastLevel,
  settingsUpdate,
  storedFamily,
} from "./schemas";

export { MAX_BACKUP_BYTES };

const name = z.string().trim().min(1).max(120);
const optionalName = z
  .string()
  .trim()
  .max(120)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));
const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https?:\/\/.+/i.test(v), "Use an http:// or https:// URL");
const cents = z.number().int().min(0).max(10_000_000);
const restDays = z.number().int().min(0).max(365);
const agtron = z.number().int().min(0).max(150);
const flag = z.union([z.boolean(), z.number().int().min(0).max(1)]).transform((v): 0 | 1 => (v ? 1 : 0));
const timestamp = z
  .string()
  .trim()
  .max(64)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));

const roasterRow = z.object({
  id,
  name,
  rest_min_days: restDays.nullable().optional().default(null),
});

const originRow = z.object({
  id,
  name,
});

const tagRow = z
  .object({
    id,
    kind: z.enum(TAG_KINDS),
    name,
    family: storedFamily.optional().default(null),
  })
  .transform((t) => ({
    ...t,
    family: readFamily(t.family, t.name),
  }));

const sellerRow = z.object({
  id,
  name,
});

const subscriptionRow = z.object({
  id,
  seller_id: id,
  name: z
    .string()
    .trim()
    .max(40)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  bags_per_box: z.number().int().min(1).max(50),
  price_cents: cents,
  shipping_cents: cents.optional().default(0),
  tax_cents: cents.optional().default(0),
  active: flag.optional().default(1),
  ended: flag.optional().default(0),
});

const orderRow = z.object({
  id,
  seller_id: id.nullable().optional().default(null),
  subscription_id: id.nullable().optional().default(null),
  ordered_on: isoDate,
  items_cents: cents.nullable().optional().default(null),
  shipping_cents: cents.optional().default(0),
  tax_cents: cents.optional().default(0),
  discount_cents: cents.optional().default(0),
  total_cents: cents,
  note: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
});

const bagRow = z.object({
  id,
  name: z.string().trim().max(120).optional().default(""),
  state: bagState,
  caffeine: caffeineLevel.optional().default("regular"),
  decaf_method: optionalName,
  low_caf_reason: optionalName,
  product_url: optionalUrl,
  image_key: z
    .string()
    .trim()
    .max(300)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  roaster_id: id.nullable().optional().default(null),
  origin_id: id.nullable().optional().default(null),
  region: optionalName,
  producer: optionalName,
  farm: optionalName,
  amount_g: z.number().int().positive().max(100_000),
  roast_date: isoDate.nullable().optional().default(null),
  roast_level: roastLevel.nullable().optional().default(null),
  agtron: agtron.nullable().optional().default(null),
  rest_days: restDays.nullable().optional().default(null),
  opened_on: isoDate.nullable().optional().default(null),
  emptied_on: isoDate.nullable().optional().default(null),
  order_id: id.nullable().optional().default(null),
  item_cents: cents.nullable().optional().default(null),
  created_at: timestamp,
  updated_at: timestamp,
});

const bagTagRow = z.object({
  bag_id: id,
  tag_id: id,
  position: z.number().int().min(0).max(10_000).nullable().optional().default(null),
});

const freezeRow = z
  .object({
    id: id.optional(),
    bag_id: id,
    started_on: isoDate,
    ended_on: isoDate.nullable().optional().default(null),
    state_before: z.enum(["sealed", "open"]),
    mode: z.enum(["bag", "doses"]).optional().default("bag"),
  })
  .refine((f) => f.ended_on === null || f.ended_on >= f.started_on, {
    message: "Freeze end date must be on or after start date.",
  })
  .refine((f) => f.mode === "bag" || f.state_before === "open", {
    message: "Dose freezes require an open bag.",
  });

const bagNoteRow = z.object({
  id: id.optional(),
  bag_id: id,
  body: noteBody,
  created_at: timestamp,
});

const restSection = z.object({
  enabled: z.boolean().optional(),
  windows: restSettingsUpdate.shape.windows.optional(),
  decaf: restSettingsUpdate.shape.decaf.optional(),
});

export const backupSchema = z
  .object({
    format: z.literal("offroast"),
    version: z.literal(1),
    exported_at: z.string().max(64).optional(),
    settings: settingsUpdate.optional(),
    rest: restSection.optional(),
    roasters: z.array(roasterRow).max(5_000).optional(),
    origins: z.array(originRow).max(5_000).optional(),
    tags: z.array(tagRow).max(10_000).optional(),
    bags: z.array(bagRow).max(10_000).optional(),
    bag_tags: z.array(bagTagRow).max(100_000).optional(),
    freezes: z.array(freezeRow).max(20_000).optional(),
    bag_notes: z.array(bagNoteRow).max(20_000).optional(),
    sellers: z.array(sellerRow).max(5_000).optional(),
    subscriptions: z.array(subscriptionRow).max(2_000).optional(),
    orders: z.array(orderRow).max(10_000).optional(),
  })
  .superRefine((data, ctx) => {
    for (const key of ["roasters", "origins", "tags", "bags", "sellers", "subscriptions", "orders"] as const) {
      const rows = data[key];
      if (!rows) continue;
      const seen = new Set<number>();
      for (let i = 0; i < rows.length; i++) {
        if (seen.has(rows[i].id)) {
          ctx.addIssue({ code: "custom", path: [key, i, "id"], message: "Duplicate id." });
          return;
        }
        seen.add(rows[i].id);
      }
    }

    if (!data.bags || data.freezes === undefined) return;
    const openByBag = new Map<number, { index: number; mode: "bag" | "doses" }[]>();
    for (let i = 0; i < (data.freezes?.length ?? 0); i++) {
      const freeze = data.freezes![i];
      if (freeze.ended_on !== null) continue;
      const list = openByBag.get(freeze.bag_id) ?? [];
      list.push({ index: i, mode: freeze.mode });
      openByBag.set(freeze.bag_id, list);
    }

    for (let i = 0; i < data.bags.length; i++) {
      const bag = data.bags[i];
      const open = openByBag.get(bag.id) ?? [];
      if (open.length > 1) {
        ctx.addIssue({
          code: "custom",
          path: ["freezes", open[1].index],
          message: "A bag can have at most one open freeze.",
        });
        return;
      }
      if (bag.state === "frozen") {
        if (open.length !== 1 || open[0].mode !== "bag") {
          ctx.addIssue({
            code: "custom",
            path: ["bags", i, "state"],
            message: "A frozen bag needs an open bag freeze.",
          });
          return;
        }
      } else if (bag.state === "open") {
        if (open.length === 1 && open[0].mode !== "doses") {
          ctx.addIssue({
            code: "custom",
            path: ["freezes", open[0].index],
            message: "An open bag can only have an open dose freeze.",
          });
          return;
        }
      } else if (open.length > 0) {
        ctx.addIssue({
          code: "custom",
          path: ["freezes", open[0].index],
          message: "A sealed or finished bag cannot have an open freeze.",
        });
        return;
      }
    }
  });

export type ValidatedBackup = z.output<typeof backupSchema>;

export type BackupParseResult = { ok: true; data: ValidatedBackup } | { ok: false; error: string };

function summarizeIssue(issue: z.core.$ZodIssue): string {
  if (issue.code === "custom" && issue.message !== "Duplicate id.") return issue.message;
  const path = issue.path.length ? issue.path.join(".") : "";
  if (!path) return issue.message;
  return `This file looks damaged or edited. Check "${path}" in it.`;
}

export function parseBackupData(raw: unknown): BackupParseResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "This file isn't a valid Off Roast backup." };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== "offroast") {
    return { ok: false, error: "This file isn't an Off Roast backup." };
  }
  if (obj.version !== 1) {
    const label = typeof obj.version === "number" || typeof obj.version === "string" ? ` (${obj.version})` : "";
    return { ok: false, error: `This backup version${label} isn't supported.` };
  }
  if (!RESTORABLE_KEYS.some((key) => obj[key] !== undefined)) {
    return { ok: false, error: "This backup file doesn't contain any data to restore." };
  }

  const parsed = backupSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { ok: false, error: first ? summarizeIssue(first) : "This backup file contains invalid data." };
  }

  return {
    ok: true,
    data: parsed.data,
  };
}

const chosen = z.array(id).max(20_000).optional();

/** The body of `POST /api/restore`, apart from the backup itself. */
export const restoreRequest = z
  .object({
    preview: z.boolean().optional(),
    reviewed: z.string().trim().min(1).max(64).optional(),
    choices: z
      .object({
        skip: z.object({ bags: chosen, orders: chosen, subscriptions: chosen, notes: chosen }).optional(),
        update: chosen,
        settings: z.record(z.string().max(40), z.boolean()).optional(),
      })
      .optional(),
  })
  .refine((data) => data.preview === true || Boolean(data.reviewed), {
    message: "Review the backup before applying it.",
    path: ["reviewed"],
  });
