import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { buildExport, exportSummary } from "../src/lib/db/export";
import { addNote } from "../src/lib/db/notes";
import { setRestEnabled } from "../src/lib/db/rest";
import { updateSettings } from "../src/lib/db/stats";
import { bagCreate } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";

interface QueryLog {
  roundTrips: number;
  batchCalls: number;
  unbatchedCalls: number;
  statements: string[];
}

function spyDb(raw: D1Database): { db: D1Database; log: QueryLog } {
  const log: QueryLog = { roundTrips: 0, batchCalls: 0, unbatchedCalls: 0, statements: [] };
  const sqlByStmt = new WeakMap<object, string>();

  const wrapStmt = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement => {
    sqlByStmt.set(stmt, sql);
    return new Proxy(stmt, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...args: unknown[]) => wrapStmt(target.bind(...args), sql);
        }
        if (prop === "first" || prop === "all" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            log.roundTrips++;
            log.unbatchedCalls++;
            log.statements.push(sql);
            return (target[prop] as (...a: unknown[]) => unknown)(...args);
          };
        }
        if (prop === "__raw") return target;
        return Reflect.get(target, prop, receiver);
      },
    });
  };

  const db = new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => wrapStmt(target.prepare(sql), sql);
      }
      if (prop === "batch") {
        return (stmts: D1PreparedStatement[]) => {
          log.roundTrips++;
          log.batchCalls++;
          const unwrapped = stmts.map((s) => {
            const rawStmt = (s as unknown as { __raw?: D1PreparedStatement }).__raw ?? s;
            log.statements.push(sqlByStmt.get(rawStmt) ?? "<unknown>");
            return rawStmt;
          });
          return target.batch(unwrapped);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  return { db, log };
}

let d1: Awaited<ReturnType<typeof localD1>>;
const TODAY = "2026-12-10";
const NOW = new Date("2026-12-10T12:00:00Z");

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const add = (fields: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
  return createBag(d1.db, OWNER_ID, bag, TODAY);
};

describe("exportSummary SQL aggregation", () => {
  test("aggregates bags by (state, roast_date) and matches buildExport counts", async () => {
    await add({ roaster: "Sey", origin: "Kenya", state: "open", roast_date: "2026-12-01", tasting_notes: ["Cherry"] });
    await add({ roaster: "Sey", origin: "Kenya", state: "open", roast_date: "2026-12-01", tasting_notes: ["Apple"] });
    await add({ roaster: "Hydrangea", origin: "Peru", state: "sealed", roast_date: "2026-12-01" });
    await add({ roaster: "Hydrangea", origin: "Peru", state: "empty", roast_date: null });
    await add({ roaster: "Hydrangea", origin: "Peru", state: "empty", roast_date: null });
    await add({
      roaster: "Tim Wendelboe",
      origin: "Colombia",
      state: "sealed",
      frozen: true,
      roast_date: "2026-08-01",
      order: {
        kind: "new",
        seller: "TW",
        subscription_id: null,
        ordered_on: "2026-08-01",
        shipping_cents: 0,
        tax_cents: 0,
        discount_cents: 0,
        total_cents: 2200,
      },
    });

    const summary = await exportSummary(d1.db, OWNER_ID);
    expect(summary.bags).toHaveLength(4);
    expect(summary.bags).toEqual(
      expect.arrayContaining([
        { state: "open", roast_date: "2026-12-01", count: 2 },
        { state: "sealed", roast_date: "2026-12-01", count: 1 },
        { state: "empty", roast_date: null, count: 2 },
        { state: "frozen", roast_date: "2026-08-01", count: 1 },
      ]),
    );
    expect(summary.counts).toEqual({ roasters: 3, origins: 3, tags: 2, orders: 1 });

    const full = await buildExport(d1.db, OWNER_ID, NOW);
    const totalFromBuckets = summary.bags.reduce((sum, b) => sum + b.count, 0);
    expect(totalFromBuckets).toBe(full.bags.length);
    expect(summary.counts.roasters).toBe(full.roasters.length);
    expect(summary.counts.origins).toBe(full.origins.length);
    expect(summary.counts.tags).toBe(full.tags.length);
    expect(summary.counts.orders).toBe(full.orders.length);

    const recentExport = await buildExport(d1.db, OWNER_ID, NOW, { roastedFrom: "2026-09-11" });
    const recentBucketSum = summary.bags
      .filter((b) => b.roast_date && b.roast_date >= "2026-09-11")
      .reduce((sum, b) => sum + b.count, 0);
    expect(recentBucketSum).toBe(recentExport.bags!.length);
  });

  test("returns empty buckets and zero counts for a user with no data", async () => {
    const summary = await exportSummary(d1.db, OWNER_ID);
    expect(summary).toEqual({
      bags: [],
      counts: { roasters: 0, origins: 0, tags: 0, orders: 0 },
    });
  });
});

describe("buildExport batching and query plans", () => {
  test("full buildExport runs one db.batch call, queries settings once, and uses user_id indexes without LIST SUBQUERY", async () => {
    const openBag = await add({ roaster: "Sey", origin: "Kenya", state: "open", roast_date: "2026-12-01" });
    const frozenBag = await add({
      roaster: "Hydrangea",
      origin: "Peru",
      state: "sealed",
      frozen: true,
      roast_date: "2026-08-01",
    });
    await addNote(d1.db, OWNER_ID, openBag.id, "Bright cherry acidity");
    await addNote(d1.db, OWNER_ID, frozenBag.id, "Resting in freezer");
    await updateSettings(d1.db, OWNER_ID, { weekly_grams: 350, price_tracking: true });
    await setRestEnabled(d1.db, OWNER_ID, false);

    const { db, log } = spyDb(d1.db);
    const full = await buildExport(db, OWNER_ID, NOW);

    expect(log.roundTrips).toBe(1);
    expect(log.batchCalls).toBe(1);
    expect(log.unbatchedCalls).toBe(0);

    const settingsQueries = log.statements.filter((sql) => /\bFROM\s+settings\b/i.test(sql));
    expect(settingsQueries).toHaveLength(1);

    const freezesSql = log.statements.find((sql) => /\bFROM\s+freezes\b/i.test(sql));
    const notesSql = log.statements.find((sql) => /\bFROM\s+bag_notes\b/i.test(sql));
    expect(freezesSql).toBeDefined();
    expect(notesSql).toBeDefined();
    expect(freezesSql).not.toContain("SELECT id FROM bags");
    expect(notesSql).not.toContain("SELECT id FROM bags");

    const [freezesPlan, notesPlan] = await Promise.all([
      d1.db.prepare(`EXPLAIN QUERY PLAN ${freezesSql}`).bind(OWNER_ID).all<{ detail: string }>(),
      d1.db.prepare(`EXPLAIN QUERY PLAN ${notesSql}`).bind(OWNER_ID).all<{ detail: string }>(),
    ]);
    const freezesDetails = freezesPlan.results.map((r) => r.detail).join("\n");
    const notesDetails = notesPlan.results.map((r) => r.detail).join("\n");

    expect(freezesDetails).toContain("freezes_user");
    expect(freezesDetails).not.toContain("LIST SUBQUERY");
    expect(notesDetails).toContain("bag_notes_user_bag");
    expect(notesDetails).not.toContain("LIST SUBQUERY");

    expect(full.settings.weekly_grams).toBe(350);
    expect(full.settings.price_tracking).toBe(true);
    expect(full.rest.enabled).toBe(false);
    expect(full.freezes).toHaveLength(1);
    expect(full.freezes[0].bag_id).toBe(frozenBag.id);
    expect(full.bag_notes.map((n) => [n.bag_id, n.body])).toEqual([
      [openBag.id, "Bright cherry acidity"],
      [frozenBag.id, "Resting in freezer"],
    ]);
  });

  test("preserves exact output for settings-only, empty-state, and filtered partial exports", async () => {
    const openBag = await add({ roaster: "Sey", origin: "Kenya", state: "open", roast_date: "2026-12-01" });
    const frozenBag = await add({
      roaster: "Hydrangea",
      origin: "Peru",
      state: "sealed",
      frozen: true,
      roast_date: "2026-08-01",
    });
    const openNote1 = await addNote(d1.db, OWNER_ID, openBag.id, "First open note");
    const openNote2 = await addNote(d1.db, OWNER_ID, openBag.id, "Second open note");
    const frozenNote = await addNote(d1.db, OWNER_ID, frozenBag.id, "Frozen bag note");
    await updateSettings(d1.db, OWNER_ID, { weekly_grams: 275 });
    await setRestEnabled(d1.db, OWNER_ID, false);

    // Settings-only export still runs a single valid batch statement with both settings and rest.
    const settingsSpy = spyDb(d1.db);
    const settingsOnly = await buildExport(settingsSpy.db, OWNER_ID, NOW, { sections: ["settings"] });
    expect(settingsSpy.log.roundTrips).toBe(1);
    expect(settingsSpy.log.batchCalls).toBe(1);
    expect(settingsOnly.partial).toBe(true);
    expect(settingsOnly.settings?.weekly_grams).toBe(275);
    expect(settingsOnly.rest?.enabled).toBe(false);
    expect(settingsOnly.bags).toBeUndefined();

    // Empty states filter preserves filtered subquery semantics and returns no bag children.
    const emptyStates = await buildExport(d1.db, OWNER_ID, NOW, { states: [] });
    expect(emptyStates.partial).toBe(true);
    expect(emptyStates.bags).toEqual([]);
    expect(emptyStates.bag_tags).toEqual([]);
    expect(emptyStates.freezes).toEqual([]);
    expect(emptyStates.bag_notes).toEqual([]);

    // State-filtered export only includes freezes and notes for matching bags.
    const frozenOnly = await buildExport(d1.db, OWNER_ID, NOW, { states: ["frozen"] });
    expect(frozenOnly.bags?.map((b) => b.id)).toEqual([frozenBag.id]);
    expect(frozenOnly.freezes?.map((f) => f.bag_id)).toEqual([frozenBag.id]);
    expect(frozenOnly.bag_notes?.map((n) => n.id)).toEqual([frozenNote.id]);

    // Date-filtered export only includes freezes and notes for bags within range, ordered by bag_id, id.
    const recentOnly = await buildExport(d1.db, OWNER_ID, NOW, { roastedFrom: "2026-11-01" });
    expect(recentOnly.bags?.map((b) => b.id)).toEqual([openBag.id]);
    expect(recentOnly.freezes).toEqual([]);
    expect(recentOnly.bag_notes?.map((n) => n.id)).toEqual([openNote1.id, openNote2.id]);
  });
});
