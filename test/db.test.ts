import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  compareByRoastDate,
  createBag,
  deleteBag,
  deleteFreeze,
  editFreeze,
  freezeBag,
  getBag,
  listBags,
  thawBag,
  updateBag,
} from "../src/lib/db/bags";
import { DbError } from "../src/lib/db/errors";
import { deleteOption, listOptions, mergeOption, updateOption } from "../src/lib/db/options";
import { getStats, updateSettings } from "../src/lib/db/stats";
import { bagCreate } from "../src/shared/schemas";
import { writeBackup } from "../src/lib/backup";
import { buildExport } from "../src/lib/db/export";
import { localD1 } from "./helpers/d1";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const TODAY = "2026-12-10";

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const add = (fields: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
  return createBag(db(), bag, TODAY);
};

const rejects = async (work: Promise<unknown>, code: DbError["code"]) => {
  const err = await work.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DbError);
  expect((err as DbError).code).toBe(code);
};

describe("bags", () => {
  it("creates a bag with defaults and new options", async () => {
    const bag = await add({
      name: "Kamwangi AA",
      roaster: "Onyx",
      origin: "Kenya",
      roast_date: "2026-11-01",
      processing: ["Washed"],
      tasting_notes: ["Blackcurrant", "Grapefruit", "blackcurrant"],
    });
    expect(bag).toMatchObject({
      name: "Kamwangi AA",
      state: "sealed",
      amount_g: 100,
      roaster: { name: "Onyx" },
      origin: { name: "Kenya" },
      source: null,
      days_rested: 39,
      days_frozen: 0,
    });
    expect(bag.processing.map((t) => t.name)).toEqual(["Washed"]);
    expect(bag.tasting_notes.map((t) => t.name)).toEqual(["Blackcurrant", "Grapefruit"]);
  });

  it("reuses existing options whatever the case, keeping the first spelling", async () => {
    const a = await add({ roaster: "Onyx", tasting_notes: ["Jasmine"] });
    const b = await add({ roaster: "ONYX", tasting_notes: ["jasmine"] });
    expect(b.roaster).toEqual(a.roaster);
    expect(b.tasting_notes).toEqual(a.tasting_notes);
    expect((await listOptions(db())).roasters).toEqual([{ id: a.roaster!.id, name: "Onyx", bags: 2 }]);
  });

  it("allows bags with the same name", async () => {
    await add({ name: "Mulish" });
    await add({ name: "Mulish" });
    expect(await listBags(db(), {}, TODAY)).toHaveLength(2);
  });

  it("lists by days rested, most rested first, with filters", async () => {
    const old = await add({ name: "Old", roast_date: "2026-10-01", roaster: "Sey", tasting_notes: ["Plum"] });
    await add({ name: "New", roast_date: "2026-12-01", roaster: "Onyx" });
    await add({ name: "Undated" });
    expect((await listBags(db(), {}, TODAY)).map((b) => b.name)).toEqual(["Old", "New", "Undated"]);
    expect((await listBags(db(), { roaster: old.roaster!.id }, TODAY)).map((b) => b.name)).toEqual(["Old"]);
    expect((await listBags(db(), { tag: old.tasting_notes[0].id }, TODAY)).map((b) => b.name)).toEqual(["Old"]);
    expect(await listBags(db(), { state: "open" }, TODAY)).toEqual([]);
  });

  it("sorts by roast date, newest first, undated last, breaking ties by name and id", async () => {
    await add({ name: "Old", roast_date: "2026-10-01", state: "empty" });
    await add({ name: "Beta", roast_date: "2026-12-01", state: "sealed" });
    await add({ name: "alpha", roast_date: "2026-12-01", state: "empty" });
    await add({ name: "Undated", state: "open" });
    const sorted = (await listBags(db(), {}, TODAY)).sort(compareByRoastDate);
    expect(sorted.map((b) => b.name)).toEqual(["alpha", "Beta", "Old", "Undated"]);
  });

  it("updates only the fields given and replaces tag lists by kind", async () => {
    const bag = await add({ roaster: "Onyx", origin: "Kenya", processing: ["Washed"], tasting_notes: ["Plum"] });
    const updated = await updateBag(
      db(),
      { id: bag.id, amount_g: 250, roaster: "Sey", tasting_notes: ["Cherry", "Cola"] },
      TODAY,
    );
    expect(updated).toMatchObject({ amount_g: 250, roaster: { name: "Sey" }, origin: { name: "Kenya" } });
    expect(updated.processing.map((t) => t.name)).toEqual(["Washed"]);
    expect(updated.tasting_notes.map((t) => t.name)).toEqual(["Cherry", "Cola"]);

    const cleared = await updateBag(db(), { id: bag.id, origin: null, tasting_notes: [] }, TODAY);
    expect(cleared.origin).toBeNull();
    expect(cleared.tasting_notes).toEqual([]);
    expect((await listOptions(db())).origins.map((o) => o.name)).toEqual(["Kenya"]);
  });

  it("stores caffeine level, decaf method, and low-caf reason", async () => {
    const decaf = await add({ name: "EA Decaf", caffeine: "decaf", decaf_method: "Ethyl Acetate", low_caf_reason: "Blend" });
    expect(decaf).toMatchObject({ caffeine: "decaf", decaf_method: "Ethyl Acetate", low_caf_reason: null });

    const lowCaf = await add({ name: "Half Caf", caffeine: "low_caf", decaf_method: "Swiss Water", low_caf_reason: "Blend" });
    expect(lowCaf).toMatchObject({ caffeine: "low_caf", decaf_method: "Swiss Water", low_caf_reason: "Blend" });
    expect((await listBags(db(), { caffeine: "low_caf" }, TODAY)).map((b) => b.name)).toEqual(["Half Caf"]);

    const backToReg = await updateBag(db(), { id: lowCaf.id, caffeine: "regular" }, TODAY);
    expect(backToReg).toMatchObject({ caffeine: "regular", decaf_method: null, low_caf_reason: null });
  });

  it("deletes a bag with its tags and freezes", async () => {
    const bag = await add({ tasting_notes: ["Plum"] });
    await freezeBag(db(), bag.id, TODAY);
    await deleteBag(db(), bag.id);
    await rejects(getBag(db(), bag.id, TODAY), "NOT_FOUND");
    await rejects(deleteBag(db(), bag.id), "NOT_FOUND");
    expect((await listOptions(db())).tags[0].bags).toBe(0);
  });
});

describe("freeze and thaw", () => {
  it("freezes, thaws back to the earlier state, and refreezes", async () => {
    const bag = await add({ state: "open", roast_date: "2026-11-01" });

    const frozen = await freezeBag(db(), bag.id, "2026-11-05");
    expect(frozen.state).toBe("frozen");
    expect(frozen.freezes).toEqual([expect.objectContaining({ started_on: "2026-11-05", ended_on: null, state_before: "open" })]);

    const thawed = await thawBag(db(), bag.id, "2026-11-15");
    expect(thawed.state).toBe("open");

    await freezeBag(db(), bag.id, "2026-12-01");
    const again = await getBag(db(), bag.id, TODAY);
    expect(again.freezes).toHaveLength(2);
    expect(again).toMatchObject({ state: "frozen", days_frozen: 19, days_rested: 20 });
  });

  it("refuses moves that break the rules", async () => {
    const bag = await add({});
    await rejects(thawBag(db(), bag.id, TODAY), "CONFLICT");
    await freezeBag(db(), bag.id, "2026-12-05");
    await rejects(freezeBag(db(), bag.id, TODAY), "CONFLICT");
    await rejects(updateBag(db(), { id: bag.id, state: "open" }, TODAY), "CONFLICT");
    await rejects(thawBag(db(), bag.id, "2026-12-01"), "BAD_REQUEST");
    await thawBag(db(), bag.id, "2026-12-08");
    await rejects(freezeBag(db(), bag.id, "2026-12-07"), "BAD_REQUEST");

    const empty = await add({ state: "empty" });
    await rejects(freezeBag(db(), empty.id, TODAY), "CONFLICT");
    await rejects(freezeBag(db(), 9999, TODAY), "NOT_FOUND");
  });

  it("allows thawing and refreezing on the same day", async () => {
    const bag = await add({});
    await freezeBag(db(), bag.id, TODAY);
    await thawBag(db(), bag.id, TODAY);
    expect((await freezeBag(db(), bag.id, TODAY)).state).toBe("frozen");
  });

  it("edits past freeze dates and refuses overlaps or future dates", async () => {
    const bag = await add({ state: "open", roast_date: "2026-08-14" });
    await freezeBag(db(), bag.id, "2026-10-25");
    await thawBag(db(), bag.id, TODAY);
    await freezeBag(db(), bag.id, TODAY);
    const [first, current] = (await getBag(db(), bag.id, TODAY)).freezes;

    const fixed = await editFreeze(db(), { id: first.id, started_on: "2026-10-25", ended_on: "2026-11-20" }, TODAY);
    expect(fixed.freezes[0]).toMatchObject({ started_on: "2026-10-25", ended_on: "2026-11-20" });
    expect(fixed.days_frozen).toBe(26);

    await rejects(editFreeze(db(), { id: first.id, started_on: "2026-10-25", ended_on: "2026-12-11" }, TODAY), "BAD_REQUEST");
    await rejects(editFreeze(db(), { id: first.id, started_on: "2026-11-21", ended_on: "2026-11-20" }, TODAY), "BAD_REQUEST");
    await rejects(editFreeze(db(), { id: first.id, started_on: "2026-10-25", ended_on: null }, TODAY), "BAD_REQUEST");
    await rejects(editFreeze(db(), { id: current.id, started_on: "2026-12-01", ended_on: TODAY }, TODAY), "BAD_REQUEST");
    await rejects(editFreeze(db(), { id: current.id, started_on: "2026-11-15" }, TODAY), "CONFLICT");

    const moved = await editFreeze(db(), { id: current.id, started_on: "2026-12-01" }, TODAY);
    expect(moved.freezes[1]).toMatchObject({ started_on: "2026-12-01", ended_on: null });
    await rejects(editFreeze(db(), { id: 9999, started_on: TODAY }, TODAY), "NOT_FOUND");
  });

  it("removes past freezes but not the current one", async () => {
    const bag = await add({});
    await freezeBag(db(), bag.id, "2026-11-01");
    await thawBag(db(), bag.id, "2026-11-10");
    await freezeBag(db(), bag.id, "2026-12-01");
    const [past, current] = (await getBag(db(), bag.id, TODAY)).freezes;

    await rejects(deleteFreeze(db(), current.id, TODAY), "CONFLICT");
    const after = await deleteFreeze(db(), past.id, TODAY);
    expect(after.freezes).toHaveLength(1);
    expect(after.days_frozen).toBe(9);
  });
});

describe("options", () => {
  it("renames, refusing a name already taken", async () => {
    const a = await add({ roaster: "Onix" });
    await add({ roaster: "Sey" });
    await updateOption(db(), { table: "roasters", id: a.roaster!.id, name: "Onyx" });
    expect((await getBag(db(), a.id, TODAY)).roaster!.name).toBe("Onyx");
    await rejects(updateOption(db(), { table: "roasters", id: a.roaster!.id, name: "sey" }), "CONFLICT");
  });

  it("sets a flavor family on tasting notes only", async () => {
    const bag = await add({ processing: ["Natural"], tasting_notes: ["Plum"] });
    await updateOption(db(), { table: "tags", id: bag.tasting_notes[0].id, family: "purple" });
    expect((await getBag(db(), bag.id, TODAY)).tasting_notes[0].family).toBe("purple");
    await rejects(updateOption(db(), { table: "tags", id: bag.processing[0].id, family: "red" }), "BAD_REQUEST");
  });

  it("merges lookups and tags, keeping each bag's tags unique", async () => {
    const a = await add({ roaster: "Onyx Coffee", tasting_notes: ["Plum", "Plums"] });
    const b = await add({ roaster: "Onyx", tasting_notes: ["Plums"] });
    const [plum, plums] = a.tasting_notes;

    expect(await mergeOption(db(), { table: "roasters", id: a.roaster!.id, into: b.roaster!.id })).toEqual({ moved: 1 });
    expect((await getBag(db(), a.id, TODAY)).roaster!.name).toBe("Onyx");

    expect(await mergeOption(db(), { table: "tags", id: plums.id, into: plum.id })).toEqual({ moved: 2 });
    expect((await getBag(db(), a.id, TODAY)).tasting_notes.map((t) => t.name)).toEqual(["Plum"]);
    expect((await getBag(db(), b.id, TODAY)).tasting_notes.map((t) => t.name)).toEqual(["Plum"]);
    expect((await listOptions(db())).roasters.map((r) => r.name)).toEqual(["Onyx"]);
  });

  it("refuses merges across tag kinds", async () => {
    const bag = await add({ processing: ["Honey"], tasting_notes: ["Honey"] });
    await rejects(
      mergeOption(db(), { table: "tags", id: bag.processing[0].id, into: bag.tasting_notes[0].id }),
      "BAD_REQUEST",
    );
  });

  it("deletes only unused options, and keeps unused ones until asked", async () => {
    const bag = await add({ origin: "Kenya" });
    await rejects(deleteOption(db(), { table: "origins", id: bag.origin!.id }), "CONFLICT");
    await updateBag(db(), { id: bag.id, origin: null }, TODAY);
    expect((await listOptions(db())).origins).toEqual([{ id: bag.origin!.id, name: "Kenya", bags: 0 }]);
    await deleteOption(db(), { table: "origins", id: bag.origin!.id });
    expect((await listOptions(db())).origins).toEqual([]);
  });
});

describe("stats", () => {
  it("counts grams on hand, runway and per-roaster totals", async () => {
    for (let i = 0; i < 3; i++) await add({ roaster: "Onyx", amount_g: 250 });
    await add({ roaster: "Onyx", state: "empty" });
    await add({ roaster: "Sey" });
    await add({ roaster: "Prodigal", state: "open" });
    await add({});

    const stats = await getStats(db());
    expect(stats).toMatchObject({ grams_on_hand: 1050, bags_on_hand: 6, weekly_grams: 200, runway_weeks: 5.3 });
    expect(stats.roasters).toEqual([
      { id: expect.any(Number), name: "Onyx", counts: { sealed: 3, frozen: 0, open: 0, empty: 1 }, total: 4 },
      { id: null, name: "No roaster", counts: { sealed: 1, frozen: 0, open: 0, empty: 0 }, total: 1 },
      { id: expect.any(Number), name: "Prodigal", counts: { sealed: 0, frozen: 0, open: 1, empty: 0 }, total: 1 },
      { id: expect.any(Number), name: "Sey", counts: { sealed: 1, frozen: 0, open: 0, empty: 0 }, total: 1 },
    ]);

    await updateSettings(db(), { weekly_grams: 250, other_threshold: 0 });
    const after = await getStats(db());
    expect(after.runway_weeks).toBe(4.2);
    expect(after.settings.other_threshold).toBe(0);
    expect(after.roasters.map((r) => r.name)).toEqual(["Onyx", "No roaster", "Prodigal", "Sey"]);
  });
});

describe("export", () => {
  it("dumps every table and writes the nightly backup to R2", async () => {
    const bag = await add({ roaster: "Onyx", tasting_notes: ["Cherry"], amount_g: 250 });
    await freezeBag(db(), bag.id, "2026-12-01");
    const file = await buildExport(db(), new Date("2026-12-10T08:00:00Z"));
    expect(file.format).toBe("coffee-tracker");
    expect(file.bags).toHaveLength(1);
    expect(file.roasters.map((r) => r.name)).toEqual(["Onyx"]);
    expect(file.tags.map((t) => t.name)).toEqual(["Cherry"]);
    expect(file.bag_tags).toHaveLength(1);
    expect(file.freezes[0]).toMatchObject({ started_on: "2026-12-01", ended_on: null, state_before: "sealed" });

    const key = await writeBackup(db(), d1.bucket, new Date("2026-12-10T08:00:00Z"));
    expect(key).toBe("nightly/coffee-tracker-2026-12-10.json");
    const stored = await d1.bucket.get(key);
    expect(JSON.parse(await stored!.text()).bags).toHaveLength(1);
  });
});
