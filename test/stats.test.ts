import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { localD1 } from "./helpers/d1";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, freezeBag, loadCollection, thawBag, updateBagForAction } from "../src/lib/db/bags";
import { loadSpendYear, orderYearsStatement, parseOrderYears } from "../src/lib/db/pricing";
import { getStats, rewindAvailable, updateSettings } from "../src/lib/db/stats";
import { summarizeOpening } from "../src/lib/opening";
import { bagYear } from "../src/lib/rewind";
import { isRewindSeason } from "../src/lib/rewind-dates";
import { ROAST_LEVELS } from "../src/shared/rest-window";
import { bagCreate } from "../src/shared/schemas";
import { loadStats } from "../src/views/Stats";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;

beforeAll(async () => {
  d1 = await localD1();
}, 30_000);

afterAll(async () => {
  await d1?.dispose();
});

beforeEach(async () => {
  await d1.reset();
});

const add = (input: Record<string, unknown>, today = "2026-12-10") =>
  createBag(db(), OWNER_ID, bagCreate.parse(input), today);

describe("loadStats SQL aggregates", () => {
  it("handles an empty account identically to full collection", async () => {
    const result = await loadStats(db(), OWNER_ID, "2026-12-10");
    expect(result.totalBags).toBe(0);
    expect(result.stateCounts).toEqual({ sealed: 0, open: 0, frozen: 0, empty: 0 });
    expect(result.roastLevelCounts).toEqual({
      ultralight: 0,
      extralight: 0,
      light: 0,
      medium_light: 0,
      medium: 0,
      medium_dark: 0,
      dark: 0,
    });
    expect(result.unleveledCount).toBe(0);
    expect(result.processingBagCount).toBe(0);
    expect(result.opening).toEqual({ rest: null, finish: null });
    expect(result.showRewind).toBe(false);
    expect(result.rewindInNav).toBe(false);
    expect(result.pastYears).toEqual([]);
  });

  it("matches full-collection calculations for mixed states, freezes, processes, and multi-year history", async () => {
    // 1. Finished bag from 2024 with whole-bag freeze before opening and during use, two processes
    const b1 = await add({
      name: "Worka",
      roaster: "Sey",
      origin: "Ethiopia",
      roast_date: "2024-03-01",
      roast_level: "ultralight",
      processing: ["Washed", "Anaerobic"],
      varietals: ["Heirloom"],
      tasting_notes: ["Bergamot", "Peach"],
    });
    await freezeBag(db(), OWNER_ID, b1.id, "2024-03-05");
    await thawBag(db(), OWNER_ID, b1.id, "2024-03-10");
    await updateBagForAction(db(), OWNER_ID, { id: b1.id, state: "open" }, "2024-03-20");
    await freezeBag(db(), OWNER_ID, b1.id, "2024-03-25");
    await thawBag(db(), OWNER_ID, b1.id, "2024-03-28");
    await updateBagForAction(db(), OWNER_ID, { id: b1.id, state: "empty" }, "2024-04-05");

    // 2. Finished bag from 2025 with frozen doses (doses don't pause daysOpen)
    const b2 = await add({
      name: "Pink Bourbon",
      roaster: "Prodigal",
      origin: "Colombia",
      roast_date: "2025-07-01",
      roast_level: "light",
      processing: ["Washed"],
      varietals: ["Pink Bourbon"],
      tasting_notes: ["Cherry"],
    });
    await updateBagForAction(db(), OWNER_ID, { id: b2.id, state: "open" }, "2025-07-15");
    await freezeBag(db(), OWNER_ID, b2.id, "2025-07-18", "doses");
    await updateBagForAction(db(), OWNER_ID, { id: b2.id, state: "empty" }, "2025-07-30");

    // 3. Currently open bag in 2026 without roast_level
    const b3 = await add({
      name: "Gatomboya",
      roaster: "Sey",
      origin: "Kenya",
      roast_date: "2026-05-01",
      processing: ["Natural"],
      varietals: ["SL28"],
      tasting_notes: ["Blackcurrant"],
    });
    await updateBagForAction(db(), OWNER_ID, { id: b3.id, state: "open" }, "2026-05-12");

    // 4. Unopened frozen bag with no roast_date (anchor falls back to created_at in 2023)
    const b4 = await add({
      name: "Mystery Lot",
      roaster: "Onyx",
      roast_level: "medium",
      tasting_notes: ["Chocolate"],
    });
    await db().prepare("UPDATE bags SET created_at = '2023-11-15 10:00:00' WHERE id = ?").bind(b4.id).run();
    await freezeBag(db(), OWNER_ID, b4.id, "2026-05-20");

    // 5. Sealed bag with no processing tags and no roast level
    await add({
      name: "House Blend",
      roast_date: "2026-05-25",
    });

    for (const today of ["2026-06-01", "2026-12-10"]) {
      const actual = await loadStats(db(), OWNER_ID, today);
      const { settings, bags: allBags } = await loadCollection(db(), OWNER_ID, today, "all");
      const { roasters: expectedRoasters } = await getStats(db(), OWNER_ID);
      const expectedOpening = summarizeOpening(allBags);
      const inSeason = isRewindSeason(today);
      const expectedRewindOn = await rewindAvailable(db(), OWNER_ID, settings, today, allBags);
      const currentYear = Number(today.slice(0, 4));
      const expectedPastYears =
        expectedRewindOn && !inSeason
          ? [...new Set(allBags.map(bagYear).filter((y): y is number => y !== null && y < currentYear))].sort(
              (a, b) => b - a,
            )
          : [];

      expect(actual.totalBags).toBe(allBags.length);
      expect(actual.stateCounts).toEqual({
        sealed: allBags.filter((b) => b.state === "sealed").length,
        open: allBags.filter((b) => b.state === "open").length,
        frozen: allBags.filter((b) => b.state === "frozen").length,
        empty: allBags.filter((b) => b.state === "empty").length,
      });
      expect(actual.roastLevelCounts).toEqual(
        Object.fromEntries(ROAST_LEVELS.map((l) => [l, allBags.filter((b) => b.roast_level === l).length])),
      );
      expect(actual.unleveledCount).toBe(allBags.filter((b) => !b.roast_level).length);
      expect(actual.processingBagCount).toBe(allBags.filter((b) => b.processing.length > 0).length);
      expect(actual.processingBagCount).toBe(3); // b1 has 2 processes, still counted once
      expect(actual.opening).toEqual({ rest: expectedOpening.rest, finish: expectedOpening.finish });
      expect(actual.opening.rest).not.toBeNull();
      expect(actual.opening.finish).not.toBeNull();
      expect(actual.stats.origins.map(({ name, bags }) => ({ name, bags }))).toEqual([
        { name: "Colombia", bags: 1 },
        { name: "Ethiopia", bags: 1 },
        { name: "Kenya", bags: 1 },
      ]);
      expect(actual.stats.processes.map(({ name, bags }) => ({ name, bags }))).toEqual([
        { name: "Washed", bags: 2 },
        { name: "Anaerobic", bags: 1 },
        { name: "Natural", bags: 1 },
      ]);
      expect(actual.stats.varieties.map(({ name, bags }) => ({ name, bags }))).toEqual([
        { name: "Heirloom", bags: 1 },
        { name: "Pink Bourbon", bags: 1 },
        { name: "SL28", bags: 1 },
      ]);
      expect(actual.stats.unclassifiedNotes).toEqual([]);
      expect(actual.stats.families.map((f) => [f.family, f.bags, f.notes.map((note) => note.name)])).toEqual([
        ["brown", 1, ["Chocolate"]],
        ["purple", 1, ["Blackcurrant"]],
        ["red", 1, ["Cherry"]],
        ["stone", 1, ["Peach"]],
        ["yellow", 1, ["Bergamot"]],
      ]);
      expect(actual.stats.regions).toEqual([]);
      expect(actual.stats.producers).toEqual([]);
      expect(actual.roasters).toEqual(expectedRoasters);
      expect(actual.showRewind).toBe(expectedRewindOn && inSeason);
      expect(actual.pastYears).toEqual(expectedPastYears);
      if (today === "2026-06-01") {
        expect(actual.pastYears).toEqual([2025, 2024, 2023]);
      } else {
        expect(actual.pastYears).toEqual([]);
      }
    }

    await updateSettings(db(), OWNER_ID, { rewind_enabled: false });
    const disabled = await loadStats(db(), OWNER_ID, "2026-06-01");
    expect(disabled.showRewind).toBe(false);
    expect(disabled.pastYears).toEqual([]);
  });

  it("does not hydrate full bags, varietals, or tasting_notes through queryBags and skips onHand sum", async () => {
    await add({
      name: "Worka",
      roaster: "Sey",
      origin: "Ethiopia",
      roast_date: "2025-10-01",
      processing: ["Washed"],
      varietals: ["Heirloom"],
      tasting_notes: ["Bergamot", "Peach"],
    });

    const queries: string[] = [];
    let batchCalls = 0;
    const tracedDb = new Proxy(db(), {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            queries.push(sql);
            return target.prepare(sql);
          };
        }
        if (prop === "batch") {
          return (stmts: D1PreparedStatement[]) => {
            batchCalls += 1;
            return target.batch(stmts);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    await loadStats(tracedDb, OWNER_ID, "2026-06-01");

    // All stats queries execute in a single D1 batch round trip when price_tracking is off.
    expect(batchCalls).toBe(1);
    // Must not run queryBags' full bag selection, per-bag tag hydration, full freezes scan, or discarded onHand sum.
    expect(queries.some((sql) => /\bproduct_url\b|\bimage_key\b|\bagtron\b/.test(sql))).toBe(false);
    expect(queries.some((sql) => /\bSELECT\s+bt\.bag_id\b/i.test(sql))).toBe(false);
    expect(queries.some((sql) => /\bstate_before\b/.test(sql))).toBe(false);
    expect(queries.some((sql) => /sum\(amount_g\)/i.test(sql))).toBe(false);
    // Varietal and tasting_note queries must only aggregate bag_tags via scalar subqueries, never raw per-bag rows.
    const tagQueries = queries.filter((q) => /varietal|tasting_note/.test(q));
    expect(tagQueries).toHaveLength(1);
    for (const sql of tagQueries) {
      expect(sql).toMatch(/\bcount\(\*\)/i);
      expect(sql).toMatch(/\bgroup_concat\(bt\.bag_id\)/i);
      expect(sql).not.toMatch(/\bGROUP BY\b/i);
    }
    // Consolidated batch: one bags scan and one tags query aggregating bag_tags.
    expect(queries.filter((sql) => /\bFROM bags\b/i.test(sql))).toHaveLength(1);
    expect(queries.filter((sql) => /\bFROM bag_tags\b[\s\S]*\bFROM tags\b/i.test(sql))).toHaveLength(1);
  });

  it("counts distinct bags per flavor family, merges spellings, and isolates stats across users", async () => {
    const OTHER_ID = 2;
    await db()
      .prepare(
        "INSERT OR IGNORE INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'other@example.com', X'02', '', '')",
      )
      .bind(OTHER_ID)
      .run();

    // Two notes in the same family on one bag should count as 1 bag for the family.
    await add({
      name: "Stone Fruit Lot",
      roaster: "Sey",
      origin: "Ecuador",
      region: "Loja",
      producer: "Juan Peña",
      processing: ["Washed", "Anaerobic"],
      tasting_notes: ["Peach", "Apricot", "Unclassified Note"],
    });
    await add({
      name: "Second Loja",
      roaster: "Sey",
      origin: "Ecuador",
      region: "loja",
      producer: "juan peña",
      processing: ["Washed"],
      tasting_notes: ["Peach"],
    });
    await createBag(
      db(),
      OTHER_ID,
      bagCreate.parse({
        name: "Other User Bag",
        roaster: "Sey",
        origin: "Ecuador",
        region: "Loja",
        producer: "Juan Peña",
        processing: ["Natural"],
        tasting_notes: ["Peach", "Cherry"],
      }),
      "2026-12-10",
    );

    const page = await loadStats(db(), OWNER_ID, "2026-12-10");

    expect(page.totalBags).toBe(2);
    expect(page.processingBagCount).toBe(2);
    expect(page.stats.regions).toEqual([
      { name: "Loja", origin_id: expect.any(Number), origin: "Ecuador", bags: 2, label: "Loja" },
    ]);
    expect(page.stats.producers).toEqual([{ name: "Juan Peña", bags: 2 }]);
    expect(page.stats.unclassifiedNotes.map((n) => ({ name: n.name, bags: n.bags }))).toEqual([
      { name: "Unclassified Note", bags: 1 },
    ]);
    const yellow = page.stats.families.find((f) => f.notes.some((n) => n.name === "Peach"));
    expect(yellow?.bags).toBe(2);
    expect(yellow?.notes.map((n) => ({ name: n.name, bags: n.bags }))).toEqual([
      { name: "Peach", bags: 2 },
      { name: "Apricot", bags: 1 },
    ]);
  });

  it("defaults to the latest active order year when the current year has zero orders and supports explicit ?year= selection", async () => {
    await updateSettings(db(), OWNER_ID, { price_tracking: true });

    // No orders at all: defaults to current year with empty spendYears (no redundant switcher)
    const emptySpend = await loadStats(db(), OWNER_ID, "2026-01-10");
    expect(emptySpend.spend?.year).toBe("2026");
    expect(emptySpend.spend?.orders).toBe(0);
    expect(emptySpend.spendYears).toEqual([]);

    // Seed sellers, subscriptions, orders, and bags in 2024 and 2025 (zero orders in 2026)
    await db().batch([
      db().prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'Sey Coffee')").bind(OWNER_ID),
      db().prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'La Cabra')").bind(OWNER_ID),
    ]);
    const seySeller = (await db()
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'Sey Coffee'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const laCabraSeller = (await db()
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'La Cabra'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;

    const subRes = await db()
      .prepare(
        "INSERT INTO subscriptions (user_id, seller_id, bags_per_box, price_cents, shipping_cents, tax_cents, active) VALUES (?, ?, 2, 3600, 0, 0, 1)",
      )
      .bind(OWNER_ID, seySeller)
      .run();
    const subId = subRes.meta.last_row_id;

    const o2024OneOff = (
      await db()
        .prepare(
          "INSERT INTO orders (user_id, seller_id, ordered_on, items_cents, shipping_cents, total_cents) VALUES (?, ?, '2024-03-10', 2400, 600, 3000)",
        )
        .bind(OWNER_ID, laCabraSeller)
        .run()
    ).meta.last_row_id;
    const o2024Box = (
      await db()
        .prepare(
          "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, total_cents) VALUES (?, ?, ?, '2024-06-15', 3600)",
        )
        .bind(OWNER_ID, seySeller, subId)
        .run()
    ).meta.last_row_id;
    const o2025 = (
      await db()
        .prepare(
          "INSERT INTO orders (user_id, seller_id, ordered_on, items_cents, total_cents) VALUES (?, ?, '2025-11-05', 4200, 4200)",
        )
        .bind(OWNER_ID, seySeller)
        .run()
    ).meta.last_row_id;

    // Seed another user's order in 2023 to verify user isolation
    await db()
      .prepare(
        "INSERT OR IGNORE INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'other2@example.com', X'03', '', '')",
      )
      .run();
    await db().prepare("INSERT INTO orders (user_id, ordered_on, total_cents) VALUES (2, '2023-05-01', 5000)").run();

    const b2024a = await add(
      { name: "Huila", roaster: "La Cabra", amount_g: 250, roast_date: "2024-03-10" },
      "2026-01-10",
    );
    const b2024b = await add({ name: "Worka", roaster: "Sey", amount_g: 250, roast_date: "2024-06-15" }, "2026-01-10");
    const b2025 = await add(
      { name: "Pink Bourbon", roaster: "Sey", amount_g: 250, roast_date: "2025-11-05" },
      "2026-01-10",
    );
    await db().batch([
      db().prepare("UPDATE bags SET order_id = ?, item_cents = 2400 WHERE id = ?").bind(o2024OneOff, b2024a.id),
      db().prepare("UPDATE bags SET order_id = ? WHERE id = ?").bind(o2024Box, b2024b.id),
      db().prepare("UPDATE bags SET order_id = ?, item_cents = 4200 WHERE id = ?").bind(o2025, b2025.id),
    ]);

    // Default visit in 2026 with zero 2026 orders falls back to 2025 and offers 2026, 2025, 2024
    const fallback = await loadStats(db(), OWNER_ID, "2026-01-10");
    expect(fallback.spend?.year).toBe("2025");
    expect(fallback.spend?.orders).toBe(1);
    expect(fallback.spend?.total).toBe(4200);
    expect(fallback.spend?.months).toHaveLength(12);
    expect(fallback.spendYears).toEqual(["2026", "2025", "2024"]);

    // Explicit ?year=2024 returns 2024 breakdown with 12 months, sellers, roasters, and box vs one-off
    const explicit2024 = await loadStats(db(), OWNER_ID, "2026-01-10", "2024");
    expect(explicit2024.spend?.year).toBe("2024");
    expect(explicit2024.spend?.orders).toBe(2);
    expect(explicit2024.spend?.total).toBe(6600);
    expect(explicit2024.spend?.months).toHaveLength(12);
    expect(explicit2024.spend?.box.orders).toBe(1);
    expect(explicit2024.spend?.oneOff.orders).toBe(1);
    expect(explicit2024.spend?.sellers.map((s) => s.name)).toEqual(["Sey Coffee", "La Cabra"]);
    expect(explicit2024.spendYears).toEqual(["2026", "2025", "2024"]);

    // Explicit ?year=2026 returns empty 2026 spend while keeping the year switcher options
    const explicit2026 = await loadStats(db(), OWNER_ID, "2026-01-10", "2026");
    expect(explicit2026.spend?.year).toBe("2026");
    expect(explicit2026.spend?.orders).toBe(0);
    expect(explicit2026.spendYears).toEqual(["2026", "2025", "2024"]);

    // Invalid ?year= values fall back cleanly to default year (2025)
    for (const bad of ["abcd", "99999", "1900", "2099", ""]) {
      const res = await loadStats(db(), OWNER_ID, "2026-01-10", bad);
      expect(res.spend?.year).toBe("2025");
      expect(res.spendYears).toEqual(["2026", "2025", "2024"]);
    }

    for (const year of ["1969", "2028", "9999"]) {
      await db()
        .prepare(
          "INSERT INTO orders (user_id, seller_id, ordered_on, items_cents, total_cents) VALUES (?, ?, ?, 1200, 1200)",
        )
        .bind(OWNER_ID, seySeller, `${year}-12-31`)
        .run();
      const selected = await loadStats(db(), OWNER_ID, "2026-01-10", year);
      expect(selected.spendYears).toContain(year);
      expect(selected.spend?.year).toBe(year);
      expect(selected.spend?.orders).toBe(1);
    }

    // Verify orderYearsStatement uses the covering index orders_user_ordered_on with no temp B-tree
    let orderYearsSql = "";
    const captureDb = new Proxy(db(), {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            orderYearsSql = sql;
            return target.prepare(sql);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    orderYearsStatement(captureDb, OWNER_ID);
    const plan = await db().prepare(`EXPLAIN QUERY PLAN ${orderYearsSql}`).bind(OWNER_ID).all<{ detail: string }>();
    const planText = plan.results.map((r) => r.detail).join("\n");
    expect(planText).toMatch(/USING COVERING INDEX orders_user_ordered_on/);
    expect(planText).not.toMatch(/USE TEMP B-TREE FOR DISTINCT/);
  });

  it("skip-scans order years in O(years) rows and batches loadSpendYear in one round trip", async () => {
    const rawDb = db();
    // Seed 120 orders across 5 years (24 orders per year, 2021-2025) for OWNER_ID
    const inserts: D1PreparedStatement[] = [];
    for (let y = 2021; y <= 2025; y++) {
      for (let i = 0; i < 24; i++) {
        const month = String((i % 12) + 1).padStart(2, "0");
        const day = i < 12 ? "05" : "20";
        inserts.push(
          rawDb
            .prepare("INSERT INTO orders (user_id, ordered_on, total_cents) VALUES (?, ?, 2000)")
            .bind(OWNER_ID, `${y}-${month}-${day}`),
        );
      }
    }
    // Seed another user's order in 2020 to verify strict user isolation
    inserts.push(
      rawDb.prepare(
        "INSERT OR IGNORE INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'other-skip@example.com', X'04', '', '')",
      ),
      rawDb.prepare("INSERT INTO orders (user_id, ordered_on, total_cents) VALUES (2, '2020-07-01', 3000)"),
    );
    await rawDb.batch(inserts);

    // Verify skip-scan rows_read scales with distinct years (5 years -> ~13 rows) rather than total orders (120 -> 240)
    const yearsResult120 = await orderYearsStatement(rawDb, OWNER_ID).all();
    expect(parseOrderYears(yearsResult120)).toEqual(["2025", "2024", "2023", "2022", "2021"]);
    expect(yearsResult120.meta.rows_read).toBeLessThanOrEqual(20);

    const moreInserts: D1PreparedStatement[] = [];
    for (let y = 2021; y <= 2025; y++) {
      for (let i = 0; i < 24; i++) {
        const month = String((i % 12) + 1).padStart(2, "0");
        const day = i < 12 ? "10" : "25";
        moreInserts.push(
          rawDb
            .prepare("INSERT INTO orders (user_id, ordered_on, total_cents) VALUES (?, ?, 1000)")
            .bind(OWNER_ID, `${y}-${month}-${day}`),
        );
      }
    }
    await rawDb.batch(moreInserts);
    const yearsResult240 = await orderYearsStatement(rawDb, OWNER_ID).all();
    expect(parseOrderYears(yearsResult240)).toEqual(["2025", "2024", "2023", "2022", "2021"]);
    expect(yearsResult240.meta.rows_read).toBe(yearsResult120.meta.rows_read);

    // Helper to count D1 round trips and queries for loadSpendYear
    let batchCalls = 0;
    let directCalls = 0;
    const queries: string[] = [];
    const stmtMap = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
    const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement => {
      const proxy = new Proxy(stmt, {
        get(target, prop, receiver) {
          if (prop === "bind") {
            return (...args: unknown[]) => wrapStmt(target.bind(...args));
          }
          if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
            return (...args: unknown[]) => {
              directCalls++;
              return (target[prop] as (...a: unknown[]) => unknown)(...args);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtMap.set(proxy, stmt);
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            queries.push(sql);
            return wrapStmt(target.prepare(sql));
          };
        }
        if (prop === "batch") {
          return (stmts: D1PreparedStatement[]) => {
            batchCalls++;
            return target.batch(stmts.map((s) => stmtMap.get(s) ?? s));
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const resetCounts = () => {
      batchCalls = 0;
      directCalls = 0;
      queries.length = 0;
    };

    // 1. Explicit year: single db.batch round trip, zero standalone calls
    resetCounts();
    const explicit = await loadSpendYear(trackedDb, OWNER_ID, "2026-01-10", "2023");
    expect(batchCalls).toBe(1);
    expect(directCalls).toBe(0);
    expect(explicit.years).toEqual(["2026", "2025", "2024", "2023", "2022", "2021"]);
    expect(explicit.spend.year).toBe("2023");
    expect(explicit.spend.orders).toBe(48);
    expect(explicit.spend.total).toBe(72000);

    // 2. Omitted year when current year (2026) has no orders: falls back to 2025 in 2 batches, reusing settings lookup
    resetCounts();
    const fallback = await loadSpendYear(trackedDb, OWNER_ID, "2026-01-10");
    expect(batchCalls).toBe(2);
    expect(directCalls).toBe(0);
    expect(queries.filter((q) => q.includes("coffee_name_enabled"))).toHaveLength(1);
    expect(fallback.years).toEqual(["2026", "2025", "2024", "2023", "2022", "2021"]);
    expect(fallback.spend.year).toBe("2025");
    expect(fallback.spend.orders).toBe(48);

    // 3. Omitted year when current year (2026) has orders: single db.batch round trip
    await rawDb
      .prepare("INSERT INTO orders (user_id, ordered_on, total_cents) VALUES (?, '2026-01-05', 3500)")
      .bind(OWNER_ID)
      .run();
    resetCounts();
    const currentHit = await loadSpendYear(trackedDb, OWNER_ID, "2026-01-10");
    expect(batchCalls).toBe(1);
    expect(directCalls).toBe(0);
    expect(currentHit.years).toEqual(["2026", "2025", "2024", "2023", "2022", "2021"]);
    expect(currentHit.spend.year).toBe("2026");
    expect(currentHit.spend.orders).toBe(1);
    expect(currentHit.spend.total).toBe(3500);

    // 4. Omitted year with zero orders for another user: single db.batch round trip, empty years
    await rawDb
      .prepare(
        "INSERT OR IGNORE INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (3, 'empty-skip@example.com', X'05', '', '')",
      )
      .run();
    resetCounts();
    const empty = await loadSpendYear(trackedDb, 3, "2026-01-10");
    expect(batchCalls).toBe(1);
    expect(directCalls).toBe(0);
    expect(empty.years).toEqual([]);
    expect(empty.spend.year).toBe("2026");
    expect(empty.spend.orders).toBe(0);
  });
});
