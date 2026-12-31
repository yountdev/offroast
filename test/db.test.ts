import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createBag,
  deleteFreeze,
  editFreeze,
  freezeBag,
  getBag,
  lastRoastDate,
  lifecycleDates,
  listBags,
  loadCollection,
  sortByRoastDate,
  thawBag,
  updateBagForAction,
  weightPresets,
} from "../src/lib/db/bags";
import * as bagTitleModule from "../src/shared/bag-title";
import { DbError } from "../src/lib/db/errors";
import {
  deleteOption,
  listOptions,
  listOptionsForList,
  mergeOption,
  undoMerge,
  updateOption,
  type OptionListScope,
} from "../src/lib/db/options";
import { getStats, updateSettings } from "../src/lib/db/stats";
import { getRestConfig, resetRestConfig, saveRestConfig, setRestEnabled, setRoasterRest } from "../src/lib/db/rest";
import { DEFAULT_REST_CONFIG } from "../src/shared/rest-window";
import { bagCreate } from "../src/shared/schemas";
import { writeBackup } from "../src/lib/backup";
import { buildExport } from "../src/lib/db/export";
import { readBagImage } from "../src/lib/scrape-image";
import { loadStats } from "../src/views/Stats";
import { loadDetail } from "../src/views/Detail";
import { loadQueue } from "../src/views/Queue";
import { localD1 } from "./helpers/d1";
import { OWNER_ID } from "../src/lib/auth/users";
import { deleteBag } from "../src/lib/db/trash";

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
  return createBag(db(), OWNER_ID, bag, TODAY);
};

const patchBag = async (...args: Parameters<typeof updateBagForAction>) => (await updateBagForAction(...args)).bag;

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
    expect((await listOptions(db(), OWNER_ID)).roasters).toEqual([
      { id: a.roaster!.id, name: "Onyx", bags: 2, rest_min_days: null },
    ]);
  });

  it("allows bags with the same name", async () => {
    await add({ name: "Mulish" });
    await add({ name: "Mulish" });
    expect(await listBags(db(), OWNER_ID, {}, TODAY)).toHaveLength(2);
  });

  it("lists by days rested, most rested first, with filters", async () => {
    const old = await add({ name: "Old", roast_date: "2026-10-01", roaster: "Sey", tasting_notes: ["Plum"] });
    await add({ name: "New", roast_date: "2026-12-01", roaster: "Onyx" });
    await add({ name: "Undated" });
    expect((await listBags(db(), OWNER_ID, {}, TODAY)).map((b) => b.name)).toEqual(["Old", "New", "Undated"]);
    expect((await listBags(db(), OWNER_ID, { roaster: old.roaster!.id }, TODAY)).map((b) => b.name)).toEqual(["Old"]);
    expect((await listBags(db(), OWNER_ID, { tag: old.tasting_notes[0].id }, TODAY)).map((b) => b.name)).toEqual([
      "Old",
    ]);
    expect(await listBags(db(), OWNER_ID, { state: "open" }, TODAY)).toEqual([]);
  });

  it("sorts by roast date, newest first, undated last, breaking ties by name and id", async () => {
    await add({ name: "Old", roast_date: "2026-10-01", state: "empty" });
    await add({ name: "Beta", roast_date: "2026-12-01", state: "sealed" });
    await add({ name: "alpha", roast_date: "2026-12-01", state: "empty" });
    await add({ name: "Undated", state: "open" });
    const sorted = sortByRoastDate(await listBags(db(), OWNER_ID, {}, TODAY));
    expect(sorted.map((b) => b.name)).toEqual(["alpha", "Beta", "Old", "Undated"]);
  });

  it("updates only the fields given and replaces tag lists by kind", async () => {
    const bag = await add({ roaster: "Onyx", origin: "Kenya", processing: ["Washed"], tasting_notes: ["Plum"] });
    const updated = await patchBag(
      db(),
      OWNER_ID,
      { id: bag.id, amount_g: 250, roaster: "Sey", tasting_notes: ["Cherry", "Cola"] },
      TODAY,
    );
    expect(updated).toMatchObject({ amount_g: 250, roaster: { name: "Sey" }, origin: { name: "Kenya" } });
    expect(updated.processing.map((t) => t.name)).toEqual(["Washed"]);
    expect(updated.tasting_notes.map((t) => t.name)).toEqual(["Cherry", "Cola"]);

    const cleared = await patchBag(db(), OWNER_ID, { id: bag.id, origin: null, tasting_notes: [] }, TODAY);
    expect(cleared.origin).toBeNull();
    expect(cleared.tasting_notes).toEqual([]);
    expect((await listOptions(db(), OWNER_ID)).origins.map((o) => o.name)).toEqual(["Kenya"]);
  });

  it("stores caffeine level, decaf method, and low-caf reason", async () => {
    const decaf = await add({
      name: "EA Decaf",
      caffeine: "decaf",
      decaf_method: "Ethyl Acetate",
      low_caf_reason: "Blend",
    });
    expect(decaf).toMatchObject({ caffeine: "decaf", decaf_method: "Ethyl Acetate", low_caf_reason: null });

    const lowCaf = await add({
      name: "Half Caf",
      caffeine: "low_caf",
      decaf_method: "Swiss Water",
      low_caf_reason: "Blend",
    });
    expect(lowCaf).toMatchObject({ caffeine: "low_caf", decaf_method: "Swiss Water", low_caf_reason: "Blend" });
    expect((await listBags(db(), OWNER_ID, { caffeine: "low_caf" }, TODAY)).map((b) => b.name)).toEqual(["Half Caf"]);

    const backToReg = await patchBag(db(), OWNER_ID, { id: lowCaf.id, caffeine: "regular" }, TODAY);
    expect(backToReg).toMatchObject({ caffeine: "regular", decaf_method: null, low_caf_reason: null });
  });

  it("deletes a bag with its tags and freezes", async () => {
    const bag = await add({ tasting_notes: ["Plum"] });
    await freezeBag(db(), OWNER_ID, bag.id, TODAY);
    await deleteBag(db(), OWNER_ID, bag.id);
    await rejects(getBag(db(), OWNER_ID, bag.id, TODAY), "NOT_FOUND");
    await rejects(deleteBag(db(), OWNER_ID, bag.id), "NOT_FOUND");
    expect((await listOptions(db(), OWNER_ID)).tags[0].bags).toBe(0);
  });

  it("returns the most recently added roast date, scoped to an order or capped by recency", async () => {
    expect(await lastRoastDate(db(), OWNER_ID)).toBeNull();
    const orderBag = await add({
      name: "Order bag",
      roast_date: "2026-08-15",
      order: {
        kind: "new",
        seller: "Sey",
        subscription_id: null,
        ordered_on: "2026-08-16",
        total_cents: 4000,
        shipping_cents: 0,
        tax_cents: 0,
        discount_cents: 0,
      },
    });
    await add({ name: "Older", roast_date: "2026-11-20" });
    await add({ name: "Recent", roast_date: "2026-11-10" });
    await add({ name: "Undated", roast_date: null });

    expect(await lastRoastDate(db(), OWNER_ID)).toBe("2026-11-10");
    expect(await lastRoastDate(db(), OWNER_ID, { since: "2026-10-11" })).toBe("2026-11-10");
    expect(await lastRoastDate(db(), OWNER_ID, { since: "2026-11-15" })).toBeNull();
    expect(await lastRoastDate(db(), OWNER_ID, { orderId: orderBag.order_id, since: "2026-11-15" })).toBe("2026-08-15");
    expect(await lastRoastDate(db(), OWNER_ID, { orderId: 9999, since: "2026-10-11" })).toBe("2026-11-10");
  });

  it("uses covering index bags_user_dated_id without temp B-tree sort for global lastRoastDate", async () => {
    const isolated = await localD1({ isolated: true });
    try {
      const idb = isolated.db;
      const datedCount = 60;
      const inserts: D1PreparedStatement[] = [];
      for (let i = 0; i < datedCount; i++) {
        const month = String((i % 12) + 1).padStart(2, "0");
        const day = String((i % 25) + 1).padStart(2, "0");
        inserts.push(
          idb
            .prepare("INSERT INTO bags (user_id, name, state, amount_g, roast_date) VALUES (?, ?, 'empty', 250, ?)")
            .bind(OWNER_ID, `Dated ${i}`, `2025-${month}-${day}`),
        );
      }
      inserts.push(
        idb
          .prepare(
            "INSERT INTO bags (user_id, name, state, amount_g, roast_date) VALUES (?, 'Newest Dated', 'open', 250, '2026-11-28')",
          )
          .bind(OWNER_ID),
        idb
          .prepare(
            "INSERT INTO bags (user_id, name, state, amount_g, roast_date) VALUES (?, 'Newest Undated', 'open', 250, NULL)",
          )
          .bind(OWNER_ID),
      );
      await idb.batch(inserts);
      await idb.prepare("ANALYZE").run();

      const captured: { sql: string; params: unknown[]; rowsRead: number }[] = [];
      const meta = new WeakMap<object, { sql: string; params: unknown[] }>();
      const tracedDb = new Proxy(idb, {
        get(target, prop, receiver) {
          if (prop === "prepare") {
            return (sql: string) => {
              const stmt = target.prepare(sql);
              meta.set(stmt as unknown as object, { sql, params: [] });
              return new Proxy(stmt, {
                get(sTarget, sProp, sReceiver) {
                  if (sProp === "bind") {
                    return (...params: unknown[]) => {
                      const bound = sTarget.bind(...params);
                      meta.set(bound as unknown as object, { sql, params });
                      return bound;
                    };
                  }
                  return Reflect.get(sTarget, sProp, sReceiver);
                },
              });
            };
          }
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const results = await target.batch(stmts);
              for (let i = 0; i < stmts.length; i++) {
                const info = meta.get(stmts[i] as unknown as object);
                captured.push({
                  sql: info?.sql ?? "",
                  params: info?.params ?? [],
                  rowsRead: results[i].meta.rows_read,
                });
              }
              return results;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      expect(await lastRoastDate(tracedDb, OWNER_ID)).toBe("2026-11-28");
      expect(captured).toHaveLength(1);
      const plan = await idb
        .prepare(`EXPLAIN QUERY PLAN ${captured[0].sql}`)
        .bind(...captured[0].params)
        .all<{ detail: string }>();
      const details = plan.results.map((r) => r.detail).join("\n");
      expect(details).toContain("SEARCH bags USING COVERING INDEX bags_user_dated_id (user_id=?)");
      expect(details).not.toContain("USE TEMP B-TREE FOR ORDER BY");
      expect(captured[0].rowsRead).toBeLessThanOrEqual(2);
    } finally {
      await isolated.dispose();
    }
  });
});

describe("freeze and thaw", () => {
  it("pauses aging while doses stay open and in rotation through the last cup", async () => {
    const { id } = await add({ state: "open", roast_date: "2026-11-01" });
    await patchBag(db(), OWNER_ID, { id, opened_on: "2026-11-10" }, TODAY);
    await freezeBag(db(), OWNER_ID, id, "2026-11-12");
    await thawBag(db(), OWNER_ID, id, "2026-11-15");
    await freezeBag(db(), OWNER_ID, id, "2026-11-15", "doses");
    expect(await getBag(db(), OWNER_ID, id, TODAY)).toMatchObject({ state: "open", days_rested: 11, days_open: 27 });
    await rejects(freezeBag(db(), OWNER_ID, id, TODAY), "CONFLICT");
    await rejects(patchBag(db(), OWNER_ID, { id, state: "empty", emptied_on: "2026-11-14" }, TODAY), "BAD_REQUEST");
    const finished = await patchBag(db(), OWNER_ID, { id, state: "empty" }, TODAY);
    expect(finished).toMatchObject({ state: "empty", days_open: 27, previous: { doses: true } });
    expect(finished.freezes[1]).toMatchObject({ mode: "doses", ended_on: TODAY });
    expect((await buildExport(db(), OWNER_ID)).freezes[1].mode).toBe("doses");
    await patchBag(db(), OWNER_ID, { id, state: "open", opened_on: finished.previous.opened_on }, TODAY);
    expect((await freezeBag(db(), OWNER_ID, id, TODAY, "doses")).freezes).toHaveLength(2);
  });

  it("requires an open bag and allows undated openings and same-day dose changes", async () => {
    const { id } = await add({ state: "sealed" });
    await rejects(freezeBag(db(), OWNER_ID, id, TODAY, "doses"), "CONFLICT");
    await patchBag(db(), OWNER_ID, { id, state: "open", opened_on: null }, TODAY);
    await freezeBag(db(), OWNER_ID, id, TODAY, "doses");
    expect(await thawBag(db(), OWNER_ID, id, TODAY)).toMatchObject({ state: "open", freezes: [] });
    await freezeBag(db(), OWNER_ID, id, TODAY, "doses");
    expect(await patchBag(db(), OWNER_ID, { id, state: "empty" }, TODAY)).toMatchObject({
      state: "empty",
      freezes: [],
    });
  });

  it("freezes, thaws back to the earlier state, and refreezes", async () => {
    const bag = await add({ state: "open", roast_date: "2026-11-01" });

    const frozen = await freezeBag(db(), OWNER_ID, bag.id, "2026-11-05");
    expect(frozen.state).toBe("frozen");
    expect(frozen.freezes).toEqual([
      expect.objectContaining({ started_on: "2026-11-05", ended_on: null, state_before: "open" }),
    ]);

    const thawed = await thawBag(db(), OWNER_ID, bag.id, "2026-11-15");
    expect(thawed.state).toBe("open");

    await freezeBag(db(), OWNER_ID, bag.id, "2026-12-01");
    const again = await getBag(db(), OWNER_ID, bag.id, TODAY);
    expect(again.freezes).toHaveLength(2);
    expect(again).toMatchObject({ state: "frozen", days_frozen: 19, days_rested: 20 });
  });

  it("refuses moves that break the rules", async () => {
    const bag = await add({});
    await rejects(thawBag(db(), OWNER_ID, bag.id, TODAY), "CONFLICT");
    await freezeBag(db(), OWNER_ID, bag.id, "2026-12-05");
    await rejects(freezeBag(db(), OWNER_ID, bag.id, TODAY), "CONFLICT");
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, TODAY), "CONFLICT");
    await rejects(thawBag(db(), OWNER_ID, bag.id, "2026-12-01"), "BAD_REQUEST");
    await thawBag(db(), OWNER_ID, bag.id, "2026-12-08");
    await rejects(freezeBag(db(), OWNER_ID, bag.id, "2026-12-07"), "BAD_REQUEST");

    const empty = await add({ state: "empty" });
    await rejects(freezeBag(db(), OWNER_ID, empty.id, TODAY), "CONFLICT");
    await rejects(freezeBag(db(), OWNER_ID, 9999, TODAY), "NOT_FOUND");
  });

  it("adds a bag straight into the freezer", async () => {
    const sealed = await add({ roast_date: "2026-12-01", frozen: true });
    expect(sealed).toMatchObject({ state: "frozen", opened_on: null, days_rested: 9 });
    expect(sealed.freezes).toEqual([
      expect.objectContaining({ started_on: TODAY, ended_on: null, state_before: "sealed", mode: "bag" }),
    ]);
    expect(await thawBag(db(), OWNER_ID, sealed.id, TODAY)).toMatchObject({ state: "sealed", freezes: [] });

    const open = await add({ state: "open", frozen: true });
    expect(open).toMatchObject({
      state: "frozen",
      opened_on: TODAY,
      freezes: [expect.objectContaining({ state_before: "open" })],
    });
    expect((await thawBag(db(), OWNER_ID, open.id, TODAY)).state).toBe("open");

    await rejects(add({ state: "empty", frozen: true }), "BAD_REQUEST");
    expect((await add({ frozen: false })).state).toBe("sealed");
  });

  it("allows thawing and refreezing on the same day", async () => {
    const bag = await add({});
    await freezeBag(db(), OWNER_ID, bag.id, TODAY);
    await thawBag(db(), OWNER_ID, bag.id, TODAY);
    expect((await freezeBag(db(), OWNER_ID, bag.id, TODAY)).state).toBe("frozen");
  });

  it("thaws atomically into open, sealed, or empty and returns prior metadata for undo", async () => {
    // Frozen from sealed -> thaw directly into open
    const sealed = await add({ roast_date: "2026-11-01" });
    await freezeBag(db(), OWNER_ID, sealed.id, "2026-11-20");
    const thawedOpen = await thawBag(db(), OWNER_ID, sealed.id, TODAY, "open");
    expect(thawedOpen).toMatchObject({
      state: "open",
      opened_on: TODAY,
      emptied_on: null,
      freezes: [expect.objectContaining({ started_on: "2026-11-20", ended_on: TODAY })],
      previous: { state: "sealed", opened_on: null, emptied_on: null },
    });

    // Undo restores exact prior sealed state and dates, then resumes the freeze
    await patchBag(db(), OWNER_ID, { id: sealed.id, ...thawedOpen.previous }, TODAY);
    const refrozen = await freezeBag(db(), OWNER_ID, sealed.id, TODAY);
    expect(refrozen).toMatchObject({
      state: "frozen",
      opened_on: null,
      emptied_on: null,
      freezes: [expect.objectContaining({ started_on: "2026-11-20", ended_on: null, state_before: "sealed" })],
    });

    // Frozen from open -> thaw directly into sealed (clears opened_on)
    const opened = await add({ roast_date: "2026-11-01", state: "open" });
    await patchBag(db(), OWNER_ID, { id: opened.id, opened_on: "2026-11-15" }, TODAY);
    await freezeBag(db(), OWNER_ID, opened.id, "2026-11-20");
    const thawedSealed = await thawBag(db(), OWNER_ID, opened.id, TODAY, "sealed");
    expect(thawedSealed).toMatchObject({
      state: "sealed",
      opened_on: null,
      emptied_on: null,
      previous: { state: "open", opened_on: "2026-11-15", emptied_on: null },
    });

    // Undo restores prior open state + opened_on and resumes the freeze
    await patchBag(db(), OWNER_ID, { id: opened.id, ...thawedSealed.previous }, TODAY);
    const refrozenOpen = await freezeBag(db(), OWNER_ID, opened.id, TODAY);
    expect(refrozenOpen).toMatchObject({
      state: "frozen",
      opened_on: "2026-11-15",
      freezes: [expect.objectContaining({ started_on: "2026-11-20", ended_on: null, state_before: "open" })],
    });

    // Frozen from open -> thaw directly into empty (stamps emptied_on)
    const thawedEmpty = await thawBag(db(), OWNER_ID, opened.id, TODAY, "empty");
    expect(thawedEmpty).toMatchObject({
      state: "empty",
      opened_on: "2026-11-15",
      emptied_on: TODAY,
      previous: { state: "open", opened_on: "2026-11-15", emptied_on: null },
    });

    // Validation failure leaves bag frozen with zero partial commit
    const bad = await add({ roast_date: "2026-11-25" });
    await freezeBag(db(), OWNER_ID, bad.id, "2026-11-20");
    await rejects(thawBag(db(), OWNER_ID, bad.id, "2026-11-22", "open"), "BAD_REQUEST");
    expect(await getBag(db(), OWNER_ID, bad.id, TODAY)).toMatchObject({
      state: "frozen",
      opened_on: null,
      freezes: [expect.objectContaining({ started_on: "2026-11-20", ended_on: null })],
    });
  });

  it("edits past freeze dates and refuses overlaps or future dates", async () => {
    const bag = await add({ state: "open", roast_date: "2026-08-14" });
    await freezeBag(db(), OWNER_ID, bag.id, "2026-10-25");
    await thawBag(db(), OWNER_ID, bag.id, "2026-11-30");
    await freezeBag(db(), OWNER_ID, bag.id, TODAY);
    const [first, current] = (await getBag(db(), OWNER_ID, bag.id, TODAY)).freezes;

    const fixed = await editFreeze(
      db(),
      OWNER_ID,
      { id: first.id, started_on: "2026-10-25", ended_on: "2026-11-20" },
      TODAY,
    );
    expect(fixed.freezes[0]).toMatchObject({ started_on: "2026-10-25", ended_on: "2026-11-20" });
    expect(fixed.days_frozen).toBe(26);

    await rejects(
      editFreeze(db(), OWNER_ID, { id: first.id, started_on: "2026-10-25", ended_on: "2026-12-11" }, TODAY),
      "BAD_REQUEST",
    );
    await rejects(
      editFreeze(db(), OWNER_ID, { id: first.id, started_on: "2026-11-21", ended_on: "2026-11-20" }, TODAY),
      "BAD_REQUEST",
    );
    await rejects(
      editFreeze(db(), OWNER_ID, { id: first.id, started_on: "2026-10-25", ended_on: null }, TODAY),
      "BAD_REQUEST",
    );
    await rejects(
      editFreeze(db(), OWNER_ID, { id: current.id, started_on: "2026-12-01", ended_on: TODAY }, TODAY),
      "BAD_REQUEST",
    );
    await rejects(editFreeze(db(), OWNER_ID, { id: current.id, started_on: "2026-11-15" }, TODAY), "CONFLICT");

    const moved = await editFreeze(db(), OWNER_ID, { id: current.id, started_on: "2026-12-01" }, TODAY);
    expect(moved.freezes[1]).toMatchObject({ started_on: "2026-12-01", ended_on: null });
    await rejects(editFreeze(db(), OWNER_ID, { id: 9999, started_on: TODAY }, TODAY), "NOT_FOUND");
  });

  it("keeps freezes after the roast date", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await freezeBag(db(), OWNER_ID, bag.id, "2026-11-10");
    await thawBag(db(), OWNER_ID, bag.id, "2026-11-20");
    const [freeze] = (await getBag(db(), OWNER_ID, bag.id, TODAY)).freezes;
    await rejects(
      editFreeze(db(), OWNER_ID, { id: freeze.id, started_on: "2026-10-30", ended_on: "2026-11-20" }, TODAY),
      "BAD_REQUEST",
    );
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, roast_date: "2026-11-12" }, TODAY), "BAD_REQUEST");
    expect((await patchBag(db(), OWNER_ID, { id: bag.id, roast_date: "2026-11-10" }, TODAY)).roast_date).toBe(
      "2026-11-10",
    );
  });

  it("keeps no freeze when thawed on the day it started", async () => {
    const bag = await add({ state: "open", roast_date: "2026-11-01" });
    await freezeBag(db(), OWNER_ID, bag.id, TODAY);
    const thawed = await thawBag(db(), OWNER_ID, bag.id, TODAY);
    expect(thawed).toMatchObject({ state: "open", freezes: [], days_frozen: 0 });
  });

  it("leaves no zero-day freeze when a freeze is undone the same day", async () => {
    const bag = await add({ state: "open", roast_date: "2026-11-01", opened_on: "2026-11-20" });
    await freezeBag(db(), OWNER_ID, bag.id, TODAY);
    expect(await thawBag(db(), OWNER_ID, bag.id, TODAY)).toMatchObject({
      state: "open",
      freezes: [],
      days_frozen: 0,
      days_rested: 39,
    });
    await freezeBag(db(), OWNER_ID, bag.id, TODAY, "doses");
    expect(await thawBag(db(), OWNER_ID, bag.id, TODAY)).toMatchObject({ state: "open", freezes: [], days_frozen: 0 });
  });

  it("restores the same freeze when a thaw is undone the same day", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    const frozen = await freezeBag(db(), OWNER_ID, bag.id, "2026-11-20");
    await thawBag(db(), OWNER_ID, bag.id, TODAY);
    const undone = await freezeBag(db(), OWNER_ID, bag.id, TODAY);
    expect(undone).toMatchObject({
      state: "frozen",
      days_frozen: frozen.days_frozen + 20,
      days_rested: frozen.days_rested,
    });
    expect(undone.freezes).toEqual([
      expect.objectContaining({ id: frozen.freezes[0].id, started_on: "2026-11-20", ended_on: null }),
    ]);
  });

  it("continues the last freeze when refrozen on the day it was thawed", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await freezeBag(db(), OWNER_ID, bag.id, "2026-11-20");
    await thawBag(db(), OWNER_ID, bag.id, TODAY);
    const refrozen = await freezeBag(db(), OWNER_ID, bag.id, TODAY);
    expect(refrozen.freezes).toHaveLength(1);
    expect(refrozen.freezes[0]).toMatchObject({ started_on: "2026-11-20", ended_on: null, state_before: "sealed" });
  });

  it("starts a new freeze when the bag changed state since the last thaw", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await freezeBag(db(), OWNER_ID, bag.id, "2026-11-20");
    await thawBag(db(), OWNER_ID, bag.id, TODAY);
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, TODAY);
    const refrozen = await freezeBag(db(), OWNER_ID, bag.id, TODAY);
    expect(refrozen.freezes).toHaveLength(2);
    expect(refrozen.freezes[1]).toMatchObject({ started_on: TODAY, ended_on: null, state_before: "open" });
  });

  it("removes past freezes but not the current one", async () => {
    const bag = await add({});
    await freezeBag(db(), OWNER_ID, bag.id, "2026-11-01");
    await thawBag(db(), OWNER_ID, bag.id, "2026-11-10");
    await freezeBag(db(), OWNER_ID, bag.id, "2026-12-01");
    const [past, current] = (await getBag(db(), OWNER_ID, bag.id, TODAY)).freezes;

    await rejects(deleteFreeze(db(), OWNER_ID, current.id, TODAY), "CONFLICT");
    const after = await deleteFreeze(db(), OWNER_ID, past.id, TODAY);
    expect(after.freezes).toHaveLength(1);
    expect(after.days_frozen).toBe(9);
  });
});

describe("opened and emptied dates", () => {
  it("stamps the dates as the state changes, and undoing clears them", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    expect(bag).toMatchObject({ opened_on: null, emptied_on: null, rest_at_open: null, days_open: null });

    const opened = await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-25");
    expect(opened).toMatchObject({ opened_on: "2026-11-25", emptied_on: null, rest_at_open: 24, days_open: 0 });

    const emptied = await patchBag(db(), OWNER_ID, { id: bag.id, state: "empty" }, "2026-12-05");
    expect(emptied).toMatchObject({ opened_on: "2026-11-25", emptied_on: "2026-12-05", days_open: 10 });

    const reopened = await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, TODAY);
    expect(reopened).toMatchObject({ opened_on: "2026-11-25", emptied_on: null });

    const resealed = await patchBag(db(), OWNER_ID, { id: bag.id, state: "sealed" }, TODAY);
    expect(resealed).toMatchObject({ opened_on: null, emptied_on: null });
  });

  it("stamps opened_on for bags added as Open but not for bags added as Empty", async () => {
    expect(await add({ state: "open" })).toMatchObject({ opened_on: TODAY, emptied_on: null });
    expect(await add({ state: "empty" })).toMatchObject({ opened_on: null, emptied_on: null });
  });

  it("stamps opened_on when reopening a bag that was added as Empty", async () => {
    const bag = await add({ state: "empty" });
    expect(await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, TODAY)).toMatchObject({
      state: "open",
      opened_on: TODAY,
      emptied_on: null,
    });
  });

  it("keeps the opened date through a freeze and leaves frozen days out of days open", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-20");
    await freezeBag(db(), OWNER_ID, bag.id, "2026-11-22");
    const thawed = await thawBag(db(), OWNER_ID, bag.id, "2026-11-25");
    expect(thawed).toMatchObject({ state: "open", opened_on: "2026-11-20" });
    const emptied = await patchBag(db(), OWNER_ID, { id: bag.id, state: "empty" }, "2026-11-30");
    expect(emptied.days_open).toBe(7);
  });

  it("lets explicit dates win over the stamps and edits them later", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    const opened = await patchBag(db(), OWNER_ID, { id: bag.id, state: "open", opened_on: "2026-11-20" }, TODAY);
    expect(opened.opened_on).toBe("2026-11-20");
    const edited = await patchBag(db(), OWNER_ID, { id: bag.id, opened_on: "2026-11-18" }, TODAY);
    expect(edited).toMatchObject({ opened_on: "2026-11-18", rest_at_open: 17 });
    const cleared = await patchBag(db(), OWNER_ID, { id: bag.id, opened_on: null }, TODAY);
    expect(cleared.opened_on).toBeNull();
  });

  it("refuses dates that don't fit the bag", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, opened_on: "2026-11-20" }, TODAY), "BAD_REQUEST");
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-20");
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, opened_on: "2026-10-30" }, TODAY), "BAD_REQUEST");
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, opened_on: "2026-12-11" }, TODAY), "BAD_REQUEST");
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, emptied_on: "2026-12-01" }, TODAY), "BAD_REQUEST");
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, roast_date: "2026-11-25" }, TODAY), "BAD_REQUEST");
    await rejects(
      patchBag(db(), OWNER_ID, { id: bag.id, state: "empty", emptied_on: "2026-11-19" }, TODAY),
      "BAD_REQUEST",
    );
  });

  it("refuses roast dates in the future", async () => {
    await rejects(add({ roast_date: "2026-12-11" }), "BAD_REQUEST");
    const bag = await add({ roast_date: TODAY });
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, roast_date: "2027-12-10" }, TODAY), "BAD_REQUEST");
    expect((await patchBag(db(), OWNER_ID, { id: bag.id, name: "Renamed" }, TODAY)).roast_date).toBe(TODAY);
  });
});

describe("lifecycle date undo", () => {
  it("returns the state and dates from before the update", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    const opened = await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-25");
    expect(opened.previous).toEqual({ state: "sealed", opened_on: null, emptied_on: null });
    const emptied = await patchBag(db(), OWNER_ID, { id: bag.id, state: "empty" }, "2026-12-05");
    expect(emptied.previous).toEqual({ state: "open", opened_on: "2026-11-25", emptied_on: null });
    const renamed = await patchBag(db(), OWNER_ID, { id: bag.id, name: "Renamed" }, TODAY);
    expect(renamed.previous).toEqual({ state: "empty", opened_on: "2026-11-25", emptied_on: "2026-12-05" });
  });

  it("restores the original emptied date after empty, reopen, empty again", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-20");
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "empty" }, "2026-12-01");
    const reopened = await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, TODAY);
    expect(reopened.emptied_on).toBeNull();
    const undone = await patchBag(
      db(),
      OWNER_ID,
      { id: bag.id, state: "empty", ...pickDates(reopened.previous) },
      TODAY,
    );
    expect(undone).toMatchObject({ state: "empty", opened_on: "2026-11-20", emptied_on: "2026-12-01" });
  });

  it("restores the original opened date after open, seal, open again", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-20");
    const sealed = await patchBag(db(), OWNER_ID, { id: bag.id, state: "sealed" }, TODAY);
    expect(sealed.opened_on).toBeNull();
    const undone = await patchBag(db(), OWNER_ID, { id: bag.id, state: "open", ...pickDates(sealed.previous) }, TODAY);
    expect(undone).toMatchObject({ state: "open", opened_on: "2026-11-20", emptied_on: null });
  });

  it("restores both dates after empty, seal, empty again", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-20");
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "empty" }, "2026-12-01");
    const sealed = await patchBag(db(), OWNER_ID, { id: bag.id, state: "sealed" }, TODAY);
    expect(sealed).toMatchObject({ opened_on: null, emptied_on: null });
    const undone = await patchBag(db(), OWNER_ID, { id: bag.id, state: "empty", ...pickDates(sealed.previous) }, TODAY);
    expect(undone).toMatchObject({ state: "empty", opened_on: "2026-11-20", emptied_on: "2026-12-01" });
  });

  it("keeps dates null when undoing with explicit nulls", async () => {
    const bag = await add({ state: "empty" });
    const reopened = await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, TODAY);
    expect(reopened.previous).toEqual({ state: "empty", opened_on: null, emptied_on: null });
    const undone = await patchBag(
      db(),
      OWNER_ID,
      { id: bag.id, state: "empty", opened_on: null, emptied_on: null },
      TODAY,
    );
    expect(undone).toMatchObject({ state: "empty", opened_on: null, emptied_on: null });
  });
});

describe("frozen lifecycle dates", () => {
  it("rejects opened_on on a bag frozen while sealed", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await freezeBag(db(), OWNER_ID, bag.id, "2026-11-10");
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, opened_on: "2026-11-05" }, TODAY), "BAD_REQUEST");
  });

  it("accepts opened_on on a bag frozen while open", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-20");
    await freezeBag(db(), OWNER_ID, bag.id, "2026-11-22");
    const edited = await patchBag(db(), OWNER_ID, { id: bag.id, opened_on: "2026-11-18" }, TODAY);
    expect(edited).toMatchObject({ state: "frozen", opened_on: "2026-11-18" });
  });

  it("rejects emptied_on on any frozen bag", async () => {
    const sealed = await add({ roast_date: "2026-11-01" });
    await freezeBag(db(), OWNER_ID, sealed.id, "2026-11-10");
    await rejects(patchBag(db(), OWNER_ID, { id: sealed.id, emptied_on: "2026-12-01" }, TODAY), "BAD_REQUEST");

    const open = await add({ roast_date: "2026-11-01" });
    await patchBag(db(), OWNER_ID, { id: open.id, state: "open" }, "2026-11-20");
    await freezeBag(db(), OWNER_ID, open.id, "2026-11-22");
    await rejects(patchBag(db(), OWNER_ID, { id: open.id, emptied_on: "2026-12-01" }, TODAY), "BAD_REQUEST");
  });

  it("uses frozen_from in lifecycleDates", () => {
    const base = { state: "frozen" as const, roast_date: null, opened_on: null, emptied_on: null };
    expect(lifecycleDates({ ...base, frozen_from: "open" }, { opened_on: "2026-12-01" }, TODAY)).toEqual({
      opened_on: "2026-12-01",
      emptied_on: null,
    });
    expect(() => lifecycleDates({ ...base, frozen_from: "sealed" }, { opened_on: "2026-12-01" }, TODAY)).toThrow(
      DbError,
    );
    expect(() => lifecycleDates({ ...base, frozen_from: null }, { opened_on: "2026-12-01" }, TODAY)).toThrow(DbError);
  });
});

const pickDates = ({ opened_on, emptied_on }: { opened_on: string | null; emptied_on: string | null }) => ({
  opened_on,
  emptied_on,
});

describe("weight presets", () => {
  const addSizes = async (...sizes: number[]) => {
    for (const amount_g of sizes) await add({ amount_g });
  };

  it("keeps the defaults until a size is on two bags", async () => {
    await addSizes(125, 57);
    expect(await weightPresets(db(), OWNER_ID)).toEqual([100, 200, 250, 300]);
  });

  it("puts repeated sizes first and fills the rest from the defaults", async () => {
    await addSizes(125, 125, 340, 340, 340);
    expect(await weightPresets(db(), OWNER_ID)).toEqual([100, 125, 200, 340]);
  });

  it("breaks a tie with the newest bag", async () => {
    await addSizes(110, 110, 120, 120, 130, 130, 140, 140, 150, 150);
    expect(await weightPresets(db(), OWNER_ID)).toEqual([120, 130, 140, 150]);
  });
});

describe("options", () => {
  it("renames, refusing a name already taken", async () => {
    const a = await add({ roaster: "Onix" });
    await add({ roaster: "Sey" });
    await updateOption(db(), OWNER_ID, { table: "roasters", id: a.roaster!.id, name: "Onyx" });
    expect((await getBag(db(), OWNER_ID, a.id, TODAY)).roaster!.name).toBe("Onyx");
    await rejects(updateOption(db(), OWNER_ID, { table: "roasters", id: a.roaster!.id, name: "sey" }), "CONFLICT");
  });

  it("sets a flavor family on tasting notes only", async () => {
    const bag = await add({ processing: ["Natural"], tasting_notes: ["Plum"] });
    await updateOption(db(), OWNER_ID, { table: "tags", id: bag.tasting_notes[0].id, family: "purple" });
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).tasting_notes[0].family).toBe("purple");
    await rejects(
      updateOption(db(), OWNER_ID, { table: "tags", id: bag.processing[0].id, family: "red" }),
      "BAD_REQUEST",
    );
  });

  it("merges lookups and tags, keeping each bag's tags unique", async () => {
    const a = await add({ roaster: "Onyx Coffee", tasting_notes: ["Plum", "Plums"] });
    const b = await add({ roaster: "Onyx", tasting_notes: ["Plums"] });
    const [plum, plums] = a.tasting_notes;

    expect(
      await mergeOption(db(), OWNER_ID, { table: "roasters", id: a.roaster!.id, into: b.roaster!.id }),
    ).toMatchObject({ moved: 1 });
    expect((await getBag(db(), OWNER_ID, a.id, TODAY)).roaster!.name).toBe("Onyx");

    expect(await mergeOption(db(), OWNER_ID, { table: "tags", id: plums.id, into: plum.id })).toMatchObject({
      moved: 2,
    });
    expect((await getBag(db(), OWNER_ID, a.id, TODAY)).tasting_notes.map((t) => t.name)).toEqual(["Plum"]);
    expect((await getBag(db(), OWNER_ID, b.id, TODAY)).tasting_notes.map((t) => t.name)).toEqual(["Plum"]);
    expect((await listOptions(db(), OWNER_ID)).roasters.map((r) => r.name)).toEqual(["Onyx"]);
  });

  it("undoes a merge, putting back the option and only the links it added", async () => {
    const a = await add({ roaster: "Onyx Coffee", tasting_notes: ["Plum", "Plums"] });
    const b = await add({ roaster: "Onyx", tasting_notes: ["Plums"] });
    const [plum, plums] = a.tasting_notes;
    await updateOption(db(), OWNER_ID, { table: "tags", id: plums.id, family: "purple" });
    await setRoasterRest(db(), OWNER_ID, a.roaster!.id, 30);

    const roaster = await mergeOption(db(), OWNER_ID, { table: "roasters", id: a.roaster!.id, into: b.roaster!.id });
    await undoMerge(db(), OWNER_ID, roaster.undo);
    expect((await getBag(db(), OWNER_ID, a.id, TODAY)).roaster!.name).toBe("Onyx Coffee");
    expect((await getBag(db(), OWNER_ID, b.id, TODAY)).roaster!.name).toBe("Onyx");
    expect((await listOptions(db(), OWNER_ID)).roasters.find((r) => r.name === "Onyx Coffee")?.rest_min_days).toBe(30);

    const tag = await mergeOption(db(), OWNER_ID, { table: "tags", id: plums.id, into: plum.id });
    await undoMerge(db(), OWNER_ID, tag.undo);
    expect((await getBag(db(), OWNER_ID, a.id, TODAY)).tasting_notes.map((t) => t.name).sort()).toEqual([
      "Plum",
      "Plums",
    ]);
    expect((await getBag(db(), OWNER_ID, b.id, TODAY)).tasting_notes.map((t) => [t.name, t.family])).toEqual([
      ["Plums", "purple"],
    ]);
    await rejects(undoMerge(db(), OWNER_ID, tag.undo), "CONFLICT");
  });

  it("refuses merges across tag kinds", async () => {
    const bag = await add({ processing: ["Honey"], tasting_notes: ["Honey"] });
    await rejects(
      mergeOption(db(), OWNER_ID, { table: "tags", id: bag.processing[0].id, into: bag.tasting_notes[0].id }),
      "BAD_REQUEST",
    );
  });

  it("deletes only unused options, and keeps unused ones until asked", async () => {
    const bag = await add({ origin: "Kenya" });
    await rejects(deleteOption(db(), OWNER_ID, { table: "origins", id: bag.origin!.id }), "CONFLICT");
    await patchBag(db(), OWNER_ID, { id: bag.id, origin: null }, TODAY);
    expect((await listOptions(db(), OWNER_ID)).origins).toEqual([{ id: bag.origin!.id, name: "Kenya", bags: 0 }]);
    await deleteOption(db(), OWNER_ID, { table: "origins", id: bag.origin!.id });
    expect((await listOptions(db(), OWNER_ID)).origins).toEqual([]);
  });

  it("uses covering indexes for origin, roaster, and tag count queries", async () => {
    const plan = async (sql: string, ...params: unknown[]) =>
      (
        (
          await db()
            .prepare(`EXPLAIN QUERY PLAN ${sql}`)
            .bind(...params)
            .all<{ detail: string }>()
        ).results ?? []
      )
        .map((r) => r.detail)
        .join("\n");

    const lookupOriginsPlan = await plan(
      `SELECT o.id, o.name, count(b.id) AS bags FROM origins o
         LEFT JOIN bags b ON b.user_id = o.user_id AND b.origin_id = o.id
        WHERE o.user_id = ?
        GROUP BY o.id ORDER BY o.name COLLATE NOCASE`,
      OWNER_ID,
    );
    expect(lookupOriginsPlan).toMatch(/SEARCH b USING COVERING INDEX bags_user_origin/);
    expect(lookupOriginsPlan).not.toMatch(/SCAN b\b/);

    const tagStatsOriginsPlan = await plan(
      `SELECT o.id, o.name, count(b.id) AS bags
         FROM origins o JOIN bags b ON b.user_id = o.user_id AND b.origin_id = o.id
        WHERE o.user_id = ?
        GROUP BY o.id ORDER BY bags DESC, o.name COLLATE NOCASE`,
      OWNER_ID,
    );
    expect(tagStatsOriginsPlan).toMatch(/SEARCH b USING COVERING INDEX bags_user_origin/);
    expect(tagStatsOriginsPlan).not.toMatch(/SCAN b\b/);

    const lookupRoastersPlan = await plan(
      `SELECT o.id, o.name, o.rest_min_days, count(b.id) AS bags FROM roasters o
         LEFT JOIN bags b ON b.user_id = o.user_id AND b.roaster_id = o.id
        WHERE o.user_id = ?
        GROUP BY o.id ORDER BY o.name COLLATE NOCASE`,
      OWNER_ID,
    );
    expect(lookupRoastersPlan).toMatch(/SEARCH b USING COVERING INDEX bags_user_roaster/);
    expect(lookupRoastersPlan).not.toMatch(/SCAN b\b/);

    const lookupTagsPlan = await plan(
      `SELECT t.id, t.kind, t.name, count(bt.bag_id) AS bags FROM tags t
         LEFT JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.user_id = ?
        GROUP BY t.id ORDER BY t.kind, t.name COLLATE NOCASE`,
      OWNER_ID,
    );
    expect(lookupTagsPlan).toMatch(/SEARCH bt USING COVERING INDEX bag_tags_tag_bag/);
    expect(lookupTagsPlan).not.toMatch(/SCAN bt\b/);

    const statsTagsPlan = await plan(
      `SELECT t.id, t.kind, t.name, count(bt.bag_id) AS bags, group_concat(bt.bag_id) AS bag_ids
         FROM tags t JOIN bag_tags bt ON bt.tag_id = t.id
        WHERE t.user_id = ?
        GROUP BY t.id ORDER BY t.kind, bags DESC, t.name COLLATE NOCASE`,
      OWNER_ID,
    );
    expect(statsTagsPlan).toMatch(/SEARCH bt USING COVERING INDEX bag_tags_tag_bag/);
    expect(statsTagsPlan).not.toMatch(/SCAN bt\b/);
  });

  it("listOptionsForList queries only the active category and matches listOptions with multi-user isolation", async () => {
    const OTHER_ID = 2;
    await db()
      .prepare(
        "INSERT OR IGNORE INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'other@example.com', X'02', '', '')",
      )
      .bind(OTHER_ID)
      .run();

    const addFor = (userId: number, fields: Record<string, unknown>) => {
      const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
      return createBag(db(), userId, bag, TODAY);
    };

    const bag = await addFor(OWNER_ID, {
      roaster: "Sey",
      origin: "Ethiopia",
      region: "Yirgacheffe",
      producer: "Worka",
      farm: "Worka Station",
      processing: ["Washed"],
      varietals: ["Heirloom"],
      tasting_notes: ["Bergamot"],
    });
    const cleared = await addFor(OWNER_ID, {
      roaster: "Unused Roaster",
      origin: "Unused Origin",
      processing: ["Unused Process"],
      varietals: ["Unused Varietal"],
      tasting_notes: ["Unused Note"],
    });
    await patchBag(
      db(),
      OWNER_ID,
      { id: cleared.id, roaster: null, origin: null, processing: [], varietals: [], tasting_notes: [] },
      TODAY,
    );
    await addFor(OTHER_ID, {
      roaster: "Sey",
      origin: "Ethiopia",
      processing: ["Washed"],
      varietals: ["Heirloom"],
      tasting_notes: ["Bergamot"],
    });

    const full = await listOptions(db(), OWNER_ID);
    const scopes: OptionListScope[] = ["roasters", "origins", "processing", "varietal", "tasting_note"];

    for (const scope of scopes) {
      const queries: string[] = [];
      const tracedDb = new Proxy(db(), {
        get(target, prop, receiver) {
          if (prop === "prepare") {
            return (sql: string) => {
              queries.push(sql);
              return target.prepare(sql);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      const scoped = await listOptionsForList(tracedDb, OWNER_ID, scope);
      expect(queries).toHaveLength(1);
      expect(scoped.producers).toEqual([]);
      expect(scoped.farms).toEqual([]);
      expect(scoped.regions).toEqual([]);

      if (scope === "roasters") {
        expect(scoped.roasters).toEqual(full.roasters);
        expect(scoped.origins).toEqual([]);
        expect(scoped.tags).toEqual([]);
      } else if (scope === "origins") {
        expect(scoped.origins).toEqual(full.origins);
        expect(scoped.roasters).toEqual([]);
        expect(scoped.tags).toEqual([]);
      } else {
        expect(scoped.tags).toEqual(full.tags.filter((t) => t.kind === scope));
        expect(scoped.roasters).toEqual([]);
        expect(scoped.origins).toEqual([]);
      }
    }

    // Verify listOptions scans bags once for text options (producer, farm, region).
    const fullQueries: string[] = [];
    const tracedFull = new Proxy(db(), {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            fullQueries.push(sql);
            return target.prepare(sql);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const rechecked = await listOptions(tracedFull, OWNER_ID);
    expect(rechecked).toEqual(full);
    expect(fullQueries).toHaveLength(5);
    expect(
      fullQueries.filter((sql) => /\bSELECT\s+producer,\s*farm,\s*region\b[\s\S]*\bFROM bags\b/i.test(sql)),
    ).toHaveLength(1);
    expect(fullQueries.filter((sql) => /\bGROUP BY amount_g\b/i.test(sql))).toHaveLength(1);
    expect(bag.id).toBeGreaterThan(0);
  });

  it("isolates origin counts across accounts with overlapping origin names and preserves zero-bag origins", async () => {
    const OTHER_ID = 2;
    await db()
      .prepare(
        "INSERT OR IGNORE INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'other@example.com', X'02', '', '')",
      )
      .bind(OTHER_ID)
      .run();

    const addFor = (userId: number, fields: Record<string, unknown>) => {
      const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
      return createBag(db(), userId, bag, TODAY);
    };

    await addFor(OWNER_ID, { origin: "Kenya" });
    await addFor(OWNER_ID, { origin: "Kenya" });
    const cleared = await addFor(OWNER_ID, { origin: "Ethiopia" });
    await patchBag(db(), OWNER_ID, { id: cleared.id, origin: null }, TODAY);

    await addFor(OTHER_ID, { origin: "Kenya" });
    await addFor(OTHER_ID, { origin: "Ethiopia" });
    await addFor(OTHER_ID, { origin: "Ethiopia" });
    await addFor(OTHER_ID, { origin: "Colombia" });

    expect((await listOptions(db(), OWNER_ID)).origins.map(({ name, bags }) => ({ name, bags }))).toEqual([
      { name: "Ethiopia", bags: 0 },
      { name: "Kenya", bags: 2 },
    ]);
    expect((await listOptions(db(), OTHER_ID)).origins.map(({ name, bags }) => ({ name, bags }))).toEqual([
      { name: "Colombia", bags: 1 },
      { name: "Ethiopia", bags: 2 },
      { name: "Kenya", bags: 1 },
    ]);

    expect((await loadStats(db(), OWNER_ID, TODAY)).stats.origins.map(({ name, bags }) => ({ name, bags }))).toEqual([
      { name: "Kenya", bags: 2 },
    ]);
    expect((await loadStats(db(), OTHER_ID, TODAY)).stats.origins.map(({ name, bags }) => ({ name, bags }))).toEqual([
      { name: "Ethiopia", bags: 2 },
      { name: "Colombia", bags: 1 },
      { name: "Kenya", bags: 1 },
    ]);
  });
});

describe("stats", () => {
  it("uses bag settings for details and keeps Rewind seasonal on Stats", async () => {
    const bag = await add({ roaster: "Sey", roast_date: "2025-10-01" });
    await updateSettings(db(), OWNER_ID, { coffee_name_enabled: false, agtron_enabled: true, price_tracking: false });
    const detail = await loadDetail(db(), OWNER_ID, TODAY, String(bag.id));
    expect(detail).toMatchObject({ bag: { id: bag.id }, coffeeName: false, agtron: true, price: null });
    expect((await loadDetail(db(), OWNER_ID, TODAY, "999999")).bag).toBeNull();
    expect(await loadStats(db(), OWNER_ID, TODAY)).toMatchObject({ rewindInNav: true, pastYears: [], spend: null });
    expect(await loadStats(db(), OWNER_ID, "2026-06-01")).toMatchObject({ rewindInNav: false, pastYears: [2025] });
    await updateSettings(db(), OWNER_ID, { rewind_enabled: false });
    expect((await loadStats(db(), OWNER_ID, "2026-06-01")).pastYears).toEqual([]);
  });

  it("loads only on-hand bags for Queue", async () => {
    const sealed = await add({ roaster: "Sey", amount_g: 250 });
    const open = await add({ roaster: "Sey", state: "open", amount_g: 100 });
    await add({ roaster: "Sey", state: "empty", amount_g: 500 });
    await updateSettings(db(), OWNER_ID, { weekly_grams: 150 });

    const queue = await loadQueue(db(), OWNER_ID, TODAY);
    expect(queue.onHand.map((bag) => bag.id).sort()).toEqual([sealed.id, open.id].sort());
    expect(queue).toMatchObject({ grams: 350, weeks: 2.3 });
  });

  it("tells a new account's empty Queue from one with only finished bags", async () => {
    expect((await loadQueue(db(), OWNER_ID, TODAY)).isNew).toBe(true);
    await add({ roaster: "Sey", state: "empty", amount_g: 500 });
    expect((await loadQueue(db(), OWNER_ID, TODAY)).isNew).toBeUndefined();
  });

  it("counts grams on hand, runway and per-roaster totals", async () => {
    for (let i = 0; i < 3; i++) await add({ roaster: "Onyx", amount_g: 250 });
    await add({ roaster: "Onyx", state: "empty" });
    await add({ roaster: "Sey" });
    await add({ roaster: "Prodigal", state: "open" });
    await add({});

    const stats = await getStats(db(), OWNER_ID);
    expect(stats).toMatchObject({ grams_on_hand: 1050, bags_on_hand: 6, weekly_grams: 200, runway_weeks: 5.3 });
    expect(stats.roasters).toEqual([
      { id: expect.any(Number), name: "Onyx", counts: { sealed: 3, frozen: 0, open: 0, empty: 1 }, total: 4 },
      { id: null, name: "No roaster", counts: { sealed: 1, frozen: 0, open: 0, empty: 0 }, total: 1 },
      { id: expect.any(Number), name: "Prodigal", counts: { sealed: 0, frozen: 0, open: 1, empty: 0 }, total: 1 },
      { id: expect.any(Number), name: "Sey", counts: { sealed: 1, frozen: 0, open: 0, empty: 0 }, total: 1 },
    ]);

    await updateSettings(db(), OWNER_ID, { weekly_grams: 250, other_threshold: 0 });
    const after = await getStats(db(), OWNER_ID);
    expect(after.runway_weeks).toBe(4.2);
    expect(after.settings.other_threshold).toBe(0);
    expect(after.roasters.map((r) => r.name)).toEqual(["Onyx", "No roaster", "Prodigal", "Sey"]);
  });

  it("keeps roast level hidden until turned on", async () => {
    expect((await getStats(db(), OWNER_ID)).settings.show_roast_level).toBe(true);
    expect((await updateSettings(db(), OWNER_ID, { show_roast_level: false })).show_roast_level).toBe(false);
    expect((await updateSettings(db(), OWNER_ID, { show_roast_level: true })).show_roast_level).toBe(true);
  });

  it("defaults keyboard_shortcuts_enabled to true and persists updates", async () => {
    expect((await getStats(db(), OWNER_ID)).settings.keyboard_shortcuts_enabled).toBe(true);
    expect(
      (await updateSettings(db(), OWNER_ID, { keyboard_shortcuts_enabled: false })).keyboard_shortcuts_enabled,
    ).toBe(false);
    expect((await getStats(db(), OWNER_ID)).settings.keyboard_shortcuts_enabled).toBe(false);
    expect(
      (await updateSettings(db(), OWNER_ID, { keyboard_shortcuts_enabled: true })).keyboard_shortcuts_enabled,
    ).toBe(true);
  });
});

describe("export", () => {
  it("dumps every table and writes the nightly backup to R2", async () => {
    const bag = await add({ roaster: "Onyx", tasting_notes: ["Cherry"], amount_g: 250 });
    await patchBag(db(), OWNER_ID, { id: bag.id, state: "open" }, "2026-11-28");
    await freezeBag(db(), OWNER_ID, bag.id, "2026-12-01");
    const file = await buildExport(db(), OWNER_ID, new Date("2026-12-10T08:00:00Z"));
    expect(file.format).toBe("offroast");
    expect(file.bags).toHaveLength(1);
    expect(file.bags[0]).toMatchObject({ opened_on: "2026-11-28", emptied_on: null });
    expect(file.roasters.map((r) => r.name)).toEqual(["Onyx"]);
    expect(file.tags.map((t) => t.name)).toEqual(["Cherry"]);
    expect(file.bag_tags).toHaveLength(1);
    expect(file.freezes[0]).toMatchObject({ started_on: "2026-12-01", ended_on: null, state_before: "open" });

    const key = await writeBackup(db(), d1.bucket, new Date("2026-12-10T08:00:00Z"));
    expect(key).toBe("nightly/offroast-2026-12-10.json");
    const stored = await d1.bucket.get(key);
    expect(JSON.parse(await stored!.text()).bags).toHaveLength(1);
  });

  it("exports only the chosen sections and bags", async () => {
    const kept = await add({ roaster: "Onyx", tasting_notes: ["Cherry"], roast_date: "2026-11-20" });
    const old = await add({ roaster: "Onyx", tasting_notes: ["Plum"], roast_date: "2026-10-01" });
    await patchBag(db(), OWNER_ID, { id: kept.id, state: "open" }, "2026-11-28");
    await freezeBag(db(), OWNER_ID, old.id, "2026-12-01");
    const now = new Date("2026-12-10T08:00:00Z");

    const bagsOnly = await buildExport(db(), OWNER_ID, now, { sections: ["bags"], states: ["open", "sealed"] });
    expect(bagsOnly).toMatchObject({ partial: true });
    expect(bagsOnly).not.toHaveProperty("settings");
    expect(bagsOnly).not.toHaveProperty("tags");
    expect(bagsOnly.bags!.map((b) => b.id)).toEqual([kept.id]);
    expect(bagsOnly.bag_tags!.map((t) => t.bag_id)).toEqual([kept.id]);
    expect(bagsOnly.freezes).toEqual([]);

    const dated = await buildExport(db(), OWNER_ID, now, { roastedFrom: "2026-09-01", roastedTo: "2026-10-31" });
    expect(dated.bags!.map((b) => b.id)).toEqual([old.id]);
    expect(dated.freezes).toHaveLength(1);
    expect(dated.tags).toHaveLength(2);

    const settingsOnly = await buildExport(db(), OWNER_ID, now, { sections: ["settings"] });
    expect(Object.keys(settingsOnly).sort()).toEqual([
      "exported_at",
      "format",
      "partial",
      "rest",
      "settings",
      "version",
    ]);
    expect(await buildExport(db(), OWNER_ID, now, {})).not.toHaveProperty("partial");
  });
});

describe("rest windows", () => {
  beforeEach(() => setRestEnabled(db(), OWNER_ID, true));

  it("is off until turned on", async () => {
    await d1.reset();
    expect((await getRestConfig(db(), OWNER_ID)).enabled).toBe(false);
  });

  it("shows no window without a roast level", async () => {
    const bag = await add({ roast_date: "2026-11-01" });
    expect(bag.rest).toBeNull();
  });

  it("uses the level window, then the roaster's minimum, then the bag's own rest", async () => {
    const bag = await add({ roaster: "Shoebox", roast_date: "2026-11-01", roast_level: "light", agtron: 101 });
    expect(bag).toMatchObject({ roast_level: "light", agtron: 101, days_rested: 39 });
    expect(bag.rest).toMatchObject({ stage: "peak", alert: "freeze", window: { ready: 21, source: "level" } });

    await setRoasterRest(db(), OWNER_ID, bag.roaster!.id, 30);
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).rest).toMatchObject({
      stage: "ready",
      window: { ready: 30, peak_start: 50, source: "roaster" },
    });

    await patchBag(db(), OWNER_ID, { id: bag.id, rest_days: 45 }, TODAY);
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).rest).toMatchObject({
      stage: "resting",
      days_to_next: 6,
      window: { ready: 45, source: "bag" },
    });

    await patchBag(db(), OWNER_ID, { id: bag.id, roast_level: null }, TODAY);
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).rest).toBeNull();
  });

  it("nudges the window by Agtron only when Agtron is turned on", async () => {
    const bag = await add({ roast_date: "2026-11-01", roast_level: "light", agtron: 112 });
    expect(bag.rest).toMatchObject({ agtronAdjustment: null });
    await updateSettings(db(), OWNER_ID, { agtron_enabled: true });
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).rest).toMatchObject({ agtronAdjustment: 112 });
    await updateSettings(db(), OWNER_ID, { agtron_enabled: false });
  });

  it("saves, applies and resets custom level windows", async () => {
    const windows = { ...DEFAULT_REST_CONFIG.windows, light: { ready: 50, peak_start: 60, peak_end: 80 } };
    await saveRestConfig(db(), OWNER_ID, { windows, decaf: { start: 10 } });
    const bag = await add({ roast_date: "2026-11-01", roast_level: "light" });
    expect(bag.rest).toMatchObject({ stage: "resting", window: { ready: 50 } });
    expect((await getRestConfig(db(), OWNER_ID)).decaf).toEqual({ start: 10 });
    await resetRestConfig(db(), OWNER_ID);
    expect(await getRestConfig(db(), OWNER_ID)).toEqual({ ...DEFAULT_REST_CONFIG, enabled: true });
  });

  it("hides every window while the timeline is off", async () => {
    const bag = await add({ roast_date: "2026-11-01", roast_level: "light" });
    await setRestEnabled(db(), OWNER_ID, false);
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).rest).toBeNull();
    expect((await getRestConfig(db(), OWNER_ID)).enabled).toBe(false);
    await resetRestConfig(db(), OWNER_ID);
    expect((await getRestConfig(db(), OWNER_ID)).enabled).toBe(false);
    await setRestEnabled(db(), OWNER_ID, true);
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).rest).not.toBeNull();
  });

  it("gives a new roaster its published rest and keeps an existing roaster's own", async () => {
    const sey = await add({ roaster: "Sey" });
    expect((await getBag(db(), OWNER_ID, sey.id, TODAY)).roaster_rest_days).toBe(14);
    await setRoasterRest(db(), OWNER_ID, sey.roaster!.id, null);
    await add({ roaster: "sey" });
    expect((await listOptions(db(), OWNER_ID)).roasters.find((r) => r.name === "Sey")?.rest_min_days).toBeNull();
    expect((await add({ roaster: "Klover" })).roaster_rest_days).toBeNull();
  });

  it("fills published rests only where none is set, and sets Big Sur to six weeks", async () => {
    for (const name of ["Flower Child", "September", "Hydrangea", "Big Sur", "Klover"]) await add({ roaster: name });
    const hydrangea = (await listOptions(db(), OWNER_ID)).roasters.find((r) => r.name === "Hydrangea")!;
    await setRoasterRest(db(), OWNER_ID, hydrangea.id, 28);
    await db().batch(
      ["Flower Child", "September", "Big Sur"].map((n) =>
        db().prepare("UPDATE roasters SET rest_min_days = NULL WHERE name = ?").bind(n),
      ),
    );
    const sql = await readFile("migrations/0012_roaster_rest_catalog.sql", "utf8");
    const statements = sql
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
      .filter(Boolean);
    await db().batch(statements.map((s) => db().prepare(s)));
    const rests = Object.fromEntries(
      (await listOptions(db(), OWNER_ID)).roasters.map((r) => [r.name, r.rest_min_days]),
    );
    expect(rests).toEqual({ "Flower Child": 14, September: 45, Hydrangea: 28, "Big Sur": 42, Klover: null });
  });

  it("keeps a Big Sur rest that was changed from the seeded 30 days", async () => {
    await add({ roaster: "Big Sur" });
    const bigSur = (await listOptions(db(), OWNER_ID)).roasters.find((r) => r.name === "Big Sur")!;
    await setRoasterRest(db(), OWNER_ID, bigSur.id, 35);
    const sql = await readFile("migrations/0012_roaster_rest_catalog.sql", "utf8");
    const statements = sql
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
      .filter(Boolean);
    await db().batch(statements.map((s) => db().prepare(s)));
    expect((await listOptions(db(), OWNER_ID)).roasters.find((r) => r.name === "Big Sur")?.rest_min_days).toBe(35);
  });

  it("refuses a rest for an unknown roaster", async () => {
    await rejects(setRoasterRest(db(), OWNER_ID, 9999, 10), "NOT_FOUND");
  });
});

describe("bag images", () => {
  it("clears an image key whose stored object is missing", async () => {
    const bag = await add({});
    const setKey = (key: string) => db().prepare("UPDATE bags SET image_key = ? WHERE id = ?").bind(key, bag.id).run();
    const key = async () => (await getBag(db(), OWNER_ID, bag.id, TODAY)).image_key;

    await setKey("images/bags/kept.jpg");
    await d1.bucket.put("images/bags/kept.jpg", new Uint8Array([1, 2, 3]), {
      httpMetadata: { contentType: "image/jpeg" },
    });
    expect(await readBagImage(d1.bucket, db(), OWNER_ID, bag.id)).not.toBeNull();
    expect(await key()).toBe("images/bags/kept.jpg");

    await setKey("images/bags/missing.jpg");
    expect(await readBagImage(d1.bucket, db(), OWNER_ID, bag.id)).toBeNull();
    expect(await key()).toBeNull();
  });
});

describe("nameless bag validation and sorting", () => {
  it("refuses updates that clear the last identifying field, but allows clearing name when origin remains", async () => {
    const bag = await add({ name: "Kamwangi AA", origin: "Kenya" });
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, name: "" }, TODAY), "BAD_REQUEST");
    await updateSettings(db(), OWNER_ID, { coffee_name_enabled: false });
    const clearedName = await patchBag(db(), OWNER_ID, { id: bag.id, name: "" }, TODAY);
    expect(clearedName.name).toBe("");
    await rejects(patchBag(db(), OWNER_ID, { id: bag.id, origin: null }, TODAY), "BAD_REQUEST");
  });

  it("breaks sort ties by composed title when coffee_name_enabled is off", async () => {
    const first = await add({ name: "Zebra", origin: "Ethiopia", processing: ["Natural"], roast_date: "2026-11-20" });
    const second = await add({ name: "Alpha", origin: "Kenya", processing: ["Washed"], roast_date: "2026-11-20" });

    expect((await listBags(db(), OWNER_ID, {}, TODAY)).map((b) => b.id)).toEqual([second.id, first.id]);
    expect(sortByRoastDate([first, second], true).map((b) => b.id)).toEqual([second.id, first.id]);

    await updateSettings(db(), OWNER_ID, { coffee_name_enabled: false });
    expect((await listBags(db(), OWNER_ID, {}, TODAY)).map((b) => b.id)).toEqual([first.id, second.id]);
    expect(sortByRoastDate([first, second], false).map((b) => b.id)).toEqual([first.id, second.id]);
  });

  it("preserves exact sort order across queryBags and sortByRoastDate for ties, case, accents, undated bags, and coffee_name_enabled", async () => {
    const seeded = [
      await add({ name: "Café", origin: "Kenya", processing: ["Washed"], roast_date: "2026-11-20" }),
      await add({ name: "cafe", origin: "Ethiopia", processing: ["Natural"], roast_date: "2026-11-20" }),
      await add({ name: "Zebra", origin: "Burundi", processing: ["Honey"], roast_date: "2026-11-20" }),
      await add({ name: "Élan", origin: "Colombia", processing: ["Washed"], roast_date: "2026-11-20" }),
      await add({ name: "elán", origin: "Colombia", processing: ["Washed"], roast_date: "2026-11-20" }),
      await add({ name: "Older", origin: "Peru", processing: ["Natural"], roast_date: "2026-10-01" }),
      await add({ name: "Undated B", origin: "Rwanda", processing: ["Washed"] }),
      await add({ name: "undated a", origin: "Guatemala", processing: ["Natural"] }),
      await add({ name: "Undated A", origin: "Guatemala", processing: ["Natural"] }),
    ];

    const expectedDaysRested = (coffeeNameEnabled: boolean) =>
      [...seeded]
        .sort(
          (a, b) =>
            (b.days_rested ?? -Infinity) - (a.days_rested ?? -Infinity) ||
            bagTitleModule
              .bagTitle(a, coffeeNameEnabled)
              .localeCompare(bagTitleModule.bagTitle(b, coffeeNameEnabled), undefined, { sensitivity: "base" }) ||
            a.id - b.id,
        )
        .map((b) => b.id);

    const expectedRoastDate = (coffeeNameEnabled: boolean) =>
      [...seeded]
        .sort(
          (a, b) =>
            (b.roast_date ?? "").localeCompare(a.roast_date ?? "") ||
            bagTitleModule
              .bagTitle(a, coffeeNameEnabled)
              .localeCompare(bagTitleModule.bagTitle(b, coffeeNameEnabled), undefined, { sensitivity: "base" }) ||
            a.id - b.id,
        )
        .map((b) => b.id);

    for (const coffeeNameEnabled of [true, false]) {
      await updateSettings(db(), OWNER_ID, { coffee_name_enabled: coffeeNameEnabled });
      const listed = await listBags(db(), OWNER_ID, {}, TODAY);
      expect(listed.map((b) => b.id)).toEqual(expectedDaysRested(coffeeNameEnabled));

      const snapshot = [...seeded];
      const byHelper = sortByRoastDate(snapshot, coffeeNameEnabled);
      expect(byHelper.map((b) => b.id)).toEqual(expectedRoastDate(coffeeNameEnabled));
      expect(snapshot.map((b) => b.id)).toEqual(seeded.map((b) => b.id));
    }
  });

  it("computes bagTitle at most once per bag during queryBags and sortByRoastDate sorting", async () => {
    await updateSettings(db(), OWNER_ID, { coffee_name_enabled: false });
    const count = 12;
    const bags = [];
    for (let i = 0; i < count; i++) {
      bags.push(
        await add({
          name: "",
          origin: i % 2 === 0 ? "Ethiopia" : "Kenya",
          processing: [i % 3 === 0 ? "Natural" : "Washed"],
          varietals: [`Var ${count - i}`],
          roast_date: "2026-11-20",
        }),
      );
    }

    const spy = vi.spyOn(bagTitleModule, "bagTitle");
    try {
      await listBags(db(), OWNER_ID, {}, TODAY);
      expect(spy.mock.calls.length).toBeGreaterThan(0);
      expect(spy.mock.calls.length).toBeLessThanOrEqual(count);

      spy.mockClear();
      sortByRoastDate(bags, false);
      expect(spy.mock.calls.length).toBeGreaterThan(0);
      expect(spy.mock.calls.length).toBeLessThanOrEqual(count);
    } finally {
      spy.mockRestore();
    }
  });

  it("seeks bags_user_state index for on-hand loadCollection and getStats without scanning empty bags", async () => {
    const sealed = await add({ name: "Sealed", state: "sealed", amount_g: 250, roast_date: "2026-11-20" });
    const open = await add({ name: "Open", state: "open", amount_g: 200, roast_date: "2026-11-15" });
    const frozen = await add({
      name: "Frozen",
      state: "sealed",
      frozen: true,
      amount_g: 300,
      roast_date: "2026-11-10",
    });

    const emptyCount = 60;
    const insertEmpty = Array.from({ length: emptyCount }, (_, i) =>
      db()
        .prepare(
          "INSERT INTO bags (user_id, name, state, amount_g, roast_date) VALUES (?, ?, 'empty', 250, '2026-01-15')",
        )
        .bind(OWNER_ID, `Empty ${i}`),
    );
    await db().batch(insertEmpty);

    const traceBatch = () => {
      const captured: { sql: string; params: unknown[]; rowsRead: number }[] = [];
      const meta = new WeakMap<object, { sql: string; params: unknown[] }>();
      const tracedDb = new Proxy(db(), {
        get(target, prop, receiver) {
          if (prop === "prepare") {
            return (sql: string) => {
              const stmt = target.prepare(sql);
              meta.set(stmt as unknown as object, { sql, params: [] });
              return new Proxy(stmt, {
                get(sTarget, sProp, sReceiver) {
                  if (sProp === "bind") {
                    return (...params: unknown[]) => {
                      const bound = sTarget.bind(...params);
                      meta.set(bound as unknown as object, { sql, params });
                      return bound;
                    };
                  }
                  return Reflect.get(sTarget, sProp, sReceiver);
                },
              });
            };
          }
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const results = await target.batch(stmts);
              for (let i = 0; i < stmts.length; i++) {
                const info = meta.get(stmts[i] as unknown as object);
                captured.push({
                  sql: info?.sql ?? "",
                  params: info?.params ?? [],
                  rowsRead: results[i].meta.rows_read,
                });
              }
              return results;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      return { tracedDb, captured };
    };

    const collectionTrace = traceBatch();
    const { bags } = await loadCollection(collectionTrace.tracedDb, OWNER_ID, TODAY, "onHand");
    expect(bags.map((b) => b.id).sort((a, b) => a - b)).toEqual([sealed.id, open.id, frozen.id].sort((a, b) => a - b));

    // All three bag-filtering queries in queryBags (bags, bag_tags subquery, freezes subquery) must seek bags_user_state.
    for (const entry of collectionTrace.captured.slice(0, 3)) {
      const plan = await db()
        .prepare(`EXPLAIN QUERY PLAN ${entry.sql}`)
        .bind(...entry.params)
        .all<{ detail: string }>();
      const details = plan.results.map((r) => r.detail).join("\n");
      expect(details).toMatch(/USING (?:COVERING )?INDEX bags_user_state \(user_id=\? AND state=\?\)/);
      expect(entry.rowsRead).toBeLessThan(emptyCount);
    }

    const statsTrace = traceBatch();
    const stats = await getStats(statsTrace.tracedDb, OWNER_ID);
    expect(stats.bags_on_hand).toBe(3);
    expect(stats.grams_on_hand).toBe(750);

    const onHandStats = statsTrace.captured.find((c) => c.sql.includes("sum(amount_g)"));
    expect(onHandStats).toBeDefined();
    const statsPlan = await db()
      .prepare(`EXPLAIN QUERY PLAN ${onHandStats!.sql}`)
      .bind(...onHandStats!.params)
      .all<{ detail: string }>();
    const statsDetails = statsPlan.results.map((r) => r.detail).join("\n");
    expect(statsDetails).toMatch(/USING (?:COVERING )?INDEX bags_user_state \(user_id=\? AND state=\?\)/);
    expect(onHandStats!.rowsRead).toBeLessThan(emptyCount);
  });
});
