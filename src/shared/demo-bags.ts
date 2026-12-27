import { z } from "astro/zod";
import { hasBagIdentity } from "./bag-title";
import { BAG_STATES, TAG_KINDS } from "./enums";
import { bagFields, isoDate, noteBody, readNote, storedFamily } from "./schemas";

const freeze = z
  .object({
    started_on: isoDate,
    ended_on: isoDate.nullable(),
    state_before: z.enum(["sealed", "open"]),
    mode: z.enum(["bag", "doses"]),
  })
  .refine((f) => !f.ended_on || f.ended_on >= f.started_on)
  .refine((f) => f.mode === "bag" || f.state_before === "open");

/** A bag someone added in the demo, as their browser sends it. Orders and prices stay behind. */
export const demoBag = bagFields
  .omit({ order: true, item_cents: true, processing: true, varietals: true, tasting_notes: true })
  .extend({
    key: z.string().max(40),
    state: z.enum(BAG_STATES),
    roaster_rest: z.number().int().min(0).max(365).nullable().default(null),
    opened_on: isoDate.nullable(),
    emptied_on: isoDate.nullable(),
    tags: z
      .array(
        z
          .object({
            kind: z.enum(TAG_KINDS),
            name: z.string().trim().min(1).max(120),
            family: storedFamily.default(null),
          })
          .transform(readNote),
      )
      .max(200),
    freezes: z.array(freeze).max(50),
    notes: z
      .array(z.object({ body: noteBody, created_at: z.iso.datetime({ precision: 3 }) }))
      .max(100)
      .default([]),
  })
  .refine((bag) =>
    hasBagIdentity({ ...bag, processing: names(bag.tags, "processing"), varietals: names(bag.tags, "varietal") }),
  )
  .refine((bag) => bag.freezes.filter((f) => !f.ended_on).length <= 1)
  // A frozen bag needs the open freeze that says what it thaws to.
  .refine((bag) => (bag.state === "frozen") === bag.freezes.some((f) => !f.ended_on && f.mode === "bag"));

const names = (tags: { kind: string; name: string }[], kind: string) =>
  tags.filter((t) => t.kind === kind).map((t) => t.name);

export const demoBags = z.array(demoBag).min(1).max(200);
export type DemoBag = z.output<typeof demoBag>;
