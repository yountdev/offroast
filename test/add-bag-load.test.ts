import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { options as optionActions, type ImageStore } from "../src/actions/definitions";
import { pickerLists } from "../src/components/bags/types";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, weightPresets, weightPresetsStatement } from "../src/lib/db/bags";
import { listOptions, listPickerOptions } from "../src/lib/db/options";
import { setRestEnabled, setRoasterRest } from "../src/lib/db/rest";
import { updateSettings } from "../src/lib/db/stats";
import { bagCreate, orderChoice } from "../src/shared/schemas";
import { loadAddBag } from "../src/views/AddBag";
import { loadEditBag } from "../src/views/Detail";
import { localD1 } from "./helpers/d1";

let d1: Awaited<ReturnType<typeof localD1>>;
const TODAY = "2026-12-20";

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const addBag = (fields: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
  return createBag(d1.db, OWNER_ID, bag, TODAY);
};

const newOrder = (fields: Record<string, unknown> = {}) =>
  orderChoice.parse({ kind: "new", ordered_on: TODAY, total_cents: 3000, ...fields });

describe("loadAddBag", () => {
  it("skips order queries, clears fromOrder/roaster, and uses global 60-day roast date when price_tracking is off", async () => {
    const ordered = await addBag({
      name: "Order bag",
      roaster: "Acme",
      roast_date: "2026-12-01",
      order: newOrder({ seller: "Acme" }),
    });
    await addBag({ name: "Newer global bag", roast_date: "2026-12-15" });
    await updateSettings(d1.db, OWNER_ID, {
      price_tracking: false,
      agtron_enabled: true,
      coffee_name_enabled: false,
    });
    await setRestEnabled(d1.db, OWNER_ID, true);

    const queries: string[] = [];
    const spyDb = new Proxy(d1.db, {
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

    const result = await loadAddBag(
      spyDb,
      OWNER_ID,
      TODAY,
      new URLSearchParams(`order=${ordered.order_id}&roaster=Acme`),
    );

    expect(queries.some((sql) => sql.includes("FROM orders"))).toBe(false);
    expect(result.pricing).toBeNull();
    expect(result.fromOrder).toBeNull();
    expect(result.roaster).toBeNull();
    expect(result.lastRoastDate).toBe("2026-12-15");
    expect(result.today).toBe(TODAY);
    expect(result.agtron).toBe(true);
    expect(result.coffeeName).toBe(false);
    expect(result.rest).toBe(true);
    expect(result.settings.price_tracking).toBe(false);
    expect(result.lists.roasters.some((r) => r.name === "Acme")).toBe(true);
  });

  it("loads pricing and uses order-scoped roast date and roaster for a valid order when price_tracking is on", async () => {
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    const ordered = await addBag({
      name: "Order bag",
      roaster: "Acme",
      roast_date: "2026-12-05",
      order: newOrder({ seller: "Acme" }),
    });
    // Newer bag outside the order should not override the order's roast date.
    await addBag({ name: "Newer bag", roast_date: "2026-12-18" });

    const withRoaster = await loadAddBag(
      d1.db,
      OWNER_ID,
      TODAY,
      new URLSearchParams(`order=${ordered.order_id}&roaster=Acme`),
    );
    expect(withRoaster.pricing).not.toBeNull();
    expect(withRoaster.pricing?.orders.some((o) => o.id === ordered.order_id)).toBe(true);
    expect(withRoaster.fromOrder).toBe(ordered.order_id);
    expect(withRoaster.roaster).toBe("Acme");
    expect(withRoaster.lastRoastDate).toBe("2026-12-05");

    const withoutRoaster = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams(`order=${ordered.order_id}`));
    expect(withoutRoaster.fromOrder).toBe(ordered.order_id);
    expect(withoutRoaster.roaster).toBeNull();
    expect(withoutRoaster.lastRoastDate).toBe("2026-12-05");
  });

  it("uses the order's roast date even if older than 60 days, and falls back to global roast date when the order has none", async () => {
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    const oldOrdered = await addBag({
      name: "Old order bag",
      roast_date: "2026-09-01",
      order: newOrder({ seller: "Old Seller" }),
    });
    const undatedOrdered = await addBag({
      name: "Undated order bag",
      roast_date: null,
      order: newOrder({ seller: "Undated Seller" }),
    });
    await addBag({ name: "Recent global bag", roast_date: "2026-12-18" });

    const fromOld = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams(`order=${oldOrdered.order_id}`));
    expect(fromOld.fromOrder).toBe(oldOrdered.order_id);
    expect(fromOld.lastRoastDate).toBe("2026-09-01");

    const fromUndated = await loadAddBag(
      d1.db,
      OWNER_ID,
      TODAY,
      new URLSearchParams(`order=${undatedOrdered.order_id}`),
    );
    expect(fromUndated.fromOrder).toBe(undatedOrdered.order_id);
    expect(fromUndated.lastRoastDate).toBe("2026-12-18");
  });

  it("clears fromOrder/roaster and falls back to global 60-day roast date for missing, unknown, or invalid order params", async () => {
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    await addBag({ name: "Older than 60 days", roast_date: "2026-10-01" });
    await addBag({
      name: "Order bag",
      roast_date: "2026-12-12",
      order: newOrder({ seller: "Acme" }),
    });

    for (const query of [
      "",
      "roaster=Acme",
      "order=99999&roaster=Acme",
      "order=0&roaster=Acme",
      "order=-5&roaster=Acme",
      "order=1.5&roaster=Acme",
      "order=abc&roaster=Acme",
    ]) {
      const result = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams(query));
      expect(result.pricing, query).not.toBeNull();
      expect(result.fromOrder, query).toBeNull();
      expect(result.roaster, query).toBeNull();
      expect(result.lastRoastDate, query).toBe("2026-12-12");
    }
  });

  it("respects the 60-day lookback window for global lastRoastDate", async () => {
    await addBag({ name: "Too old", roast_date: "2026-10-20" }); // 61 days before 2026-12-20
    const beforeBoundary = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams());
    expect(beforeBoundary.lastRoastDate).toBeNull();

    await addBag({ name: "On boundary", roast_date: "2026-10-21" }); // exactly 60 days before 2026-12-20
    const onBoundary = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams());
    expect(onBoundary.lastRoastDate).toBe("2026-10-21");
  });

  it("loads identical picker lists in loadAddBag and loadEditBag without LEFT JOIN or GROUP BY on option tables", async () => {
    const bagA = await addBag({
      name: "Washed Pink Bourbon",
      roaster: "Sey",
      origin: "Colombia",
      region: "Huila",
      producer: "Elkin Guzman",
      farm: "El Mirador",
      processing: ["Washed"],
      varietals: ["Pink Bourbon"],
      tasting_notes: ["Bergamot", "White Peach"],
    });
    await addBag({
      name: "Natural Ethiopian",
      roaster: "hydrangea",
      origin: "Ethiopia",
      region: "Yirgacheffe",
      producer: "elkin guzman",
      farm: "Worka",
      processing: ["Natural"],
      varietals: ["Heirloom"],
      tasting_notes: ["Blueberry", "Jasmine"],
    });
    // Region with no origin_id plus unused lookup rows and another user's isolated data.
    await addBag({ name: "Mystery lot", region: "Tarrazu" });
    await setRoasterRest(d1.db, OWNER_ID, bagA.roaster!.id, 21);
    await d1.db.batch([
      d1.db
        .prepare("INSERT INTO roasters (user_id, name, rest_min_days) VALUES (?, 'Unused Roaster', 14)")
        .bind(OWNER_ID),
      d1.db.prepare("INSERT INTO origins (user_id, name) VALUES (?, 'Kenya')").bind(OWNER_ID),
      d1.db
        .prepare("INSERT INTO tags (user_id, kind, name, family) VALUES (?, 'tasting_note', 'Black tea', 'blue')")
        .bind(OWNER_ID),
      d1.db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (2, 'other@example.com', CAST('other' AS BLOB), 'UTC', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
      ),
      d1.db.prepare("INSERT INTO roasters (user_id, name, rest_min_days) VALUES (2, 'Other User Roaster', 7)"),
      d1.db.prepare("INSERT INTO origins (user_id, name) VALUES (2, 'Other Origin')"),
      d1.db.prepare("INSERT INTO tags (user_id, kind, name, family) VALUES (2, 'tasting_note', 'Other Note', 'red')"),
    ]);

    const expectedLists = pickerLists(await listOptions(d1.db, OWNER_ID));

    const captureQueries = () => {
      const queries: string[] = [];
      const spyDb = new Proxy(d1.db, {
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
      return { queries, spyDb };
    };

    const assertNoCountJoinsOnOptionTables = (queries: string[]) => {
      const optionQueries = queries.filter((sql) => /\bFROM\s+(?:roasters|origins|tags)\b/i.test(sql));
      expect(optionQueries).toHaveLength(3);
      for (const sql of optionQueries) {
        expect(sql).not.toMatch(/\bLEFT\s+JOIN\b/i);
        expect(sql).not.toMatch(/\bGROUP\s+BY\b/i);
      }
    };

    const addSpy = captureQueries();
    const addResult = await loadAddBag(addSpy.spyDb, OWNER_ID, TODAY, new URLSearchParams());
    expect(addResult.lists).toEqual(expectedLists);
    assertNoCountJoinsOnOptionTables(addSpy.queries);

    const editSpy = captureQueries();
    const editResult = await loadEditBag(editSpy.spyDb, OWNER_ID, TODAY, String(bagA.id));
    expect(editResult.bag?.id).toBe(bagA.id);
    expect(editResult.lists).toEqual(expectedLists);
    assertNoCountJoinsOnOptionTables(editSpy.queries);

    // Invalid or unknown bag IDs still return lists: null.
    const invalidEditSpy = captureQueries();
    const invalidEdit = await loadEditBag(invalidEditSpy.spyDb, OWNER_ID, TODAY, "not-an-id");
    expect(invalidEdit.bag).toBeNull();
    expect(invalidEdit.lists).toBeNull();
    expect(invalidEditSpy.queries.some((sql) => /\bFROM\s+(?:roasters|origins|tags)\b/i.test(sql))).toBe(false);

    const missingEdit = await loadEditBag(d1.db, OWNER_ID, TODAY, "999999");
    expect(missingEdit.bag).toBeNull();
    expect(missingEdit.lists).toBeNull();
  });

  it("keeps D1 rows_read bounded to lookup rows plus bag text rows on 600 bags", async () => {
    await d1.db.batch([
      d1.db
        .prepare(
          `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 30)
           INSERT INTO roasters (id, user_id, name, rest_min_days)
           SELECT n, ?, printf('Roaster %02d', n), CASE WHEN n % 2 = 0 THEN 14 ELSE NULL END FROM seq`,
        )
        .bind(OWNER_ID),
      d1.db
        .prepare(
          `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 20)
           INSERT INTO origins (id, user_id, name)
           SELECT n, ?, printf('Origin %02d', n) FROM seq`,
        )
        .bind(OWNER_ID),
      d1.db
        .prepare(
          `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 50)
           INSERT INTO tags (id, user_id, kind, name, family)
           SELECT n, ?, CASE WHEN n <= 10 THEN 'processing' WHEN n <= 20 THEN 'varietal' ELSE 'tasting_note' END,
                  printf('Tag %02d', n), CASE WHEN n > 20 THEN 'red' ELSE NULL END
           FROM seq`,
        )
        .bind(OWNER_ID),
      d1.db
        .prepare(
          `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 600)
           INSERT INTO bags (id, user_id, name, roaster_id, origin_id, region, producer, farm, amount_g, state)
           SELECT n, ?, printf('Bag %03d', n),
                  ((n - 1) % 30) + 1,
                  ((n - 1) % 20) + 1,
                  printf('Region %02d', (n - 1) % 15 + 1),
                  printf('Producer %02d', (n - 1) % 25 + 1),
                  printf('Farm %02d', (n - 1) % 20 + 1),
                  250, 'sealed'
           FROM seq`,
        )
        .bind(OWNER_ID),
      d1.db
        .prepare(
          `WITH RECURSIVE offs(k) AS (SELECT 0 UNION ALL SELECT k + 1 FROM offs WHERE k < 3)
           INSERT INTO bag_tags (user_id, bag_id, tag_id, position)
           SELECT b.user_id, b.id, ((b.id + offs.k) % 50) + 1, offs.k
           FROM bags b CROSS JOIN offs
           WHERE b.user_id = ?`,
        )
        .bind(OWNER_ID),
    ]);

    const measureRowsRead = async <T>(run: (db: D1Database) => Promise<T>) => {
      let rowsRead = 0;
      const countedDb = new Proxy(d1.db, {
        get(target, prop, receiver) {
          if (prop === "batch") {
            return async (statements: D1PreparedStatement[]) => {
              const results = await target.batch(statements);
              for (const res of results) {
                rowsRead += res.meta?.rows_read ?? 0;
              }
              return results;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      const result = await run(countedDb);
      return { result, rowsRead };
    };

    const full = await measureRowsRead((db) => listOptions(db, OWNER_ID));
    const picker = await measureRowsRead((db) => listPickerOptions(db, OWNER_ID));
    const presetsRes = await weightPresetsStatement(d1.db, OWNER_ID).all<{ amount_g: number }>();

    expect(pickerLists(picker.result)).toEqual(pickerLists(full.result));
    expect(picker.result.weight_presets).toEqual(full.result.weight_presets);
    expect(presetsRes.meta?.rows_read).toBeLessThanOrEqual(606);
    expect(picker.rowsRead).toBeGreaterThanOrEqual(600 + 600 + 30 + 20 + 50);
    expect(picker.rowsRead).toBeLessThanOrEqual(1350);
    expect(full.rowsRead).toBeLessThanOrEqual(5000);
    expect(picker.rowsRead).toBeLessThan(full.rowsRead);
  });

  it("uses covering index bags_user_amount and batches weight presets in loadAddBag, loadEditBag, and options.list", async () => {
    const isolated = await localD1({ isolated: true });
    try {
      await isolated.db
        .prepare(
          `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 600)
           INSERT INTO bags (id, user_id, name, amount_g, state)
           SELECT n, ?, printf('Bag %03d', n),
                  CASE (n - 1) % 6
                    WHEN 0 THEN 125
                    WHEN 1 THEN 200
                    WHEN 2 THEN 250
                    WHEN 3 THEN 300
                    WHEN 4 THEN 340
                    ELSE 500
                  END,
                  'sealed'
           FROM seq`,
        )
        .bind(OWNER_ID)
        .run();

      const directPresets = await weightPresetsStatement(isolated.db, OWNER_ID).all<{ amount_g: number }>();
      expect(directPresets.meta?.rows_read).toBeLessThanOrEqual(606);

      await isolated.db.batch([
        isolated.db.prepare(
          "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (2, 'other@example.com', CAST('other' AS BLOB), 'UTC', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
        ),
        // Other user's dominant weight (999g) must not leak into OWNER_ID's presets.
        isolated.db.prepare(
          `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 20)
           INSERT INTO bags (user_id, name, amount_g, state)
           SELECT 2, printf('Other %02d', n), 999, 'sealed' FROM seq`,
        ),
      ]);

      const explainPresetPlan = async () => {
        const { results } = await isolated.db
          .prepare(
            "EXPLAIN QUERY PLAN SELECT amount_g FROM bags WHERE user_id = ? GROUP BY amount_g HAVING COUNT(*) >= 2 ORDER BY COUNT(*) DESC, MAX(id) DESC LIMIT 4",
          )
          .bind(OWNER_ID)
          .all<{ detail: string }>();
        return results.map((r) => r.detail).join("\n");
      };

      const assertPlan = (plan: string, phase: string) => {
        expect(plan, phase).toMatch(/SEARCH bags USING COVERING INDEX bags_user_amount \(user_id=\?\)/);
        expect(plan, phase).not.toMatch(/USE TEMP B-TREE FOR GROUP BY/);
      };

      assertPlan(await explainPresetPlan(), "before ANALYZE");
      await isolated.db.prepare("ANALYZE").run();
      assertPlan(await explainPresetPlan(), "after ANALYZE");

      const expectedPresets = await weightPresets(isolated.db, OWNER_ID);
      expect(expectedPresets).toEqual([250, 300, 340, 500]);

      const traceDb = (rawDb: D1Database) => {
        const batchedSql: string[] = [];
        const directSql: string[] = [];
        let batchCalls = 0;
        let directCalls = 0;
        const stmtMeta = new WeakMap<object, { raw: D1PreparedStatement; sql: string }>();

        const wrapStmt = (raw: D1PreparedStatement, sql: string): D1PreparedStatement => {
          const proxy = new Proxy(raw, {
            get(target, prop, receiver) {
              if (prop === "bind") {
                return (...args: unknown[]) => wrapStmt(target.bind(...args), sql);
              }
              if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
                return (...args: unknown[]) => {
                  directCalls += 1;
                  directSql.push(sql);
                  return (target[prop] as (...a: unknown[]) => unknown)(...args);
                };
              }
              const value = Reflect.get(target, prop, receiver);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
          stmtMeta.set(proxy, { raw, sql });
          return proxy;
        };

        const traced = new Proxy(rawDb, {
          get(target, prop, receiver) {
            if (prop === "prepare") {
              return (sql: string) => wrapStmt(target.prepare(sql), sql);
            }
            if (prop === "batch") {
              return (stmts: D1PreparedStatement[]) => {
                batchCalls += 1;
                const raws = stmts.map((s) => {
                  const meta = stmtMeta.get(s);
                  if (meta) batchedSql.push(meta.sql);
                  return meta?.raw ?? s;
                });
                return target.batch(raws);
              };
            }
            const value = Reflect.get(target, prop, receiver);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });

        return {
          traced,
          batchedSql,
          directSql,
          get batchCalls() {
            return batchCalls;
          },
          get directCalls() {
            return directCalls;
          },
        };
      };

      const isPresetQuery = (sql: string) => /\bGROUP BY amount_g\b/i.test(sql);

      const addTrace = traceDb(isolated.db);
      const addData = await loadAddBag(addTrace.traced, OWNER_ID, TODAY, new URLSearchParams());
      expect(addData.weightPresets).toEqual(expectedPresets);
      expect(addTrace.batchedSql.filter(isPresetQuery)).toHaveLength(1);
      expect(addTrace.directSql.filter(isPresetQuery)).toHaveLength(0);

      const editTrace = traceDb(isolated.db);
      const editData = await loadEditBag(editTrace.traced, OWNER_ID, TODAY, "1");
      expect(editData.weightPresets).toEqual(expectedPresets);
      expect(editTrace.batchedSql.filter(isPresetQuery)).toHaveLength(1);
      expect(editTrace.directSql.filter(isPresetQuery)).toHaveLength(0);

      const invalidEditTrace = traceDb(isolated.db);
      const invalidEditData = await loadEditBag(invalidEditTrace.traced, OWNER_ID, TODAY, "not-an-id");
      expect(invalidEditData.bag).toBeNull();
      expect(invalidEditTrace.batchedSql.filter(isPresetQuery)).toHaveLength(0);
      expect(invalidEditTrace.directSql.filter(isPresetQuery)).toHaveLength(0);

      const optionsTrace = traceDb(isolated.db);
      const optionsData = await optionActions.list.handler(undefined, {
        db: optionsTrace.traced,
        userId: OWNER_ID,
        images: {} as ImageStore,
        today: () => TODAY,
      });
      expect(optionsData.weight_presets).toEqual(expectedPresets);
      expect(optionsTrace.batchCalls).toBe(1);
      expect(optionsTrace.directCalls).toBe(0);
      expect(optionsTrace.batchedSql.filter(isPresetQuery)).toHaveLength(1);
    } finally {
      await isolated.dispose();
    }
  });
});
