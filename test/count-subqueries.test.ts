import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { listOptions, listOptionsForList } from "../src/lib/db/options";
import { getRestSettings } from "../src/lib/db/rest";
import { getStatsPage } from "../src/lib/db/stats";
import { localD1 } from "./helpers/d1";

interface CapturedStmt {
  sql: string;
  params: unknown[];
}

function traceDb(rawDb: D1Database) {
  const captured: CapturedStmt[] = [];
  let batchCalls = 0;
  let directCalls = 0;
  const stmtMeta = new WeakMap<object, { raw: D1PreparedStatement; sql: string; params: unknown[] }>();

  const wrapStmt = (raw: D1PreparedStatement, sql: string, params: unknown[] = []): D1PreparedStatement => {
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...args: unknown[]) => wrapStmt(target.bind(...args), sql, args);
        }
        if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            directCalls += 1;
            captured.push({ sql, params });
            return (target[prop] as (...a: unknown[]) => unknown)(...args);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    stmtMeta.set(proxy, { raw, sql, params });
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
            if (meta) captured.push({ sql: meta.sql, params: meta.params });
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
    captured,
    get batchCalls() {
      return batchCalls;
    },
    get directCalls() {
      return directCalls;
    },
  };
}

async function explainPlan(db: D1Database, stmt: CapturedStmt): Promise<string> {
  const { results } = await db
    .prepare(`EXPLAIN QUERY PLAN ${stmt.sql}`)
    .bind(...stmt.params)
    .all<{ detail: string }>();
  return results.map((r) => r.detail).join("\n");
}

async function seedMultiUserCounts(db: D1Database) {
  await db
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'other@example.com', X'02', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    )
    .run();

  for (const uid of [OWNER_ID, 2]) {
    const base = uid * 100;
    const stmts: D1PreparedStatement[] = [
      db
        .prepare("INSERT INTO roasters (id, user_id, name, rest_min_days) VALUES (?, ?, 'Alpha Roasters', 14)")
        .bind(base + 1, uid),
      db
        .prepare("INSERT INTO roasters (id, user_id, name, rest_min_days) VALUES (?, ?, 'beta Roasters', NULL)")
        .bind(base + 2, uid),
      db
        .prepare("INSERT INTO roasters (id, user_id, name, rest_min_days) VALUES (?, ?, 'Unused Roaster', 21)")
        .bind(base + 3, uid),
      db.prepare("INSERT INTO origins (id, user_id, name) VALUES (?, ?, 'Ethiopia')").bind(base + 1, uid),
      db.prepare("INSERT INTO origins (id, user_id, name) VALUES (?, ?, 'Colombia')").bind(base + 2, uid),
      db.prepare("INSERT INTO origins (id, user_id, name) VALUES (?, ?, 'Unused Origin')").bind(base + 3, uid),
      db
        .prepare("INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'processing', 'Washed', NULL)")
        .bind(base + 1, uid),
      db
        .prepare("INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'processing', 'Natural', NULL)")
        .bind(base + 2, uid),
      db
        .prepare(
          "INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'processing', 'Unused Process', NULL)",
        )
        .bind(base + 3, uid),
      db
        .prepare("INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'varietal', 'Heirloom', NULL)")
        .bind(base + 4, uid),
      db
        .prepare(
          "INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'varietal', 'Unused Varietal', NULL)",
        )
        .bind(base + 5, uid),
      db
        .prepare(
          "INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'tasting_note', 'Bergamot', 'yellow')",
        )
        .bind(base + 6, uid),
      db
        .prepare("INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'tasting_note', 'apple', 'red')")
        .bind(base + 7, uid),
      db
        .prepare(
          "INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'tasting_note', 'Unused Note', 'pink')",
        )
        .bind(base + 8, uid),
    ];

    const bagCount = uid === OWNER_ID ? 6 : 10;
    for (let i = 1; i <= bagCount; i++) {
      const bagId = uid * 1000 + i;
      const roasterId = i <= 4 ? base + 1 : base + 2;
      const originId = i <= 4 ? base + 1 : base + 2;
      stmts.push(
        db
          .prepare("INSERT INTO bags (id, user_id, name, roaster_id, origin_id, state) VALUES (?, ?, ?, ?, ?, 'open')")
          .bind(bagId, uid, `Bag ${i}`, roasterId, originId),
        db
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, 0)")
          .bind(uid, bagId, i <= 4 ? base + 1 : base + 2),
        db
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, 0)")
          .bind(uid, bagId, base + 4),
        db
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, 0)")
          .bind(uid, bagId, i % 2 === 0 ? base + 6 : base + 7),
      );
    }

    await db.batch(stmts);
  }
}

describe("correlated scalar subquery count plans and rest batching", () => {
  const TODAY = "2026-12-10";
  let d1: Awaited<ReturnType<typeof localD1>>;

  beforeAll(async () => {
    d1 = await localD1({ isolated: true });
    await seedMultiUserCounts(d1.db);
  }, 60_000);

  afterAll(() => d1?.dispose());

  test("lookupCounts, tagCounts, allTagStatsStatement, and getRestSettings avoid temp B-tree GROUP BY and use covering indexes", async () => {
    const optionsTrace = traceDb(d1.db);
    const options = await listOptions(optionsTrace.traced, OWNER_ID);
    expect(options.roasters.map((r) => [r.name, r.bags])).toEqual([
      ["Alpha Roasters", 4],
      ["beta Roasters", 2],
      ["Unused Roaster", 0],
    ]);
    expect(options.origins.map((o) => [o.name, o.bags])).toEqual([
      ["Colombia", 2],
      ["Ethiopia", 4],
      ["Unused Origin", 0],
    ]);
    expect(options.tags.find((t) => t.name === "Unused Process")?.bags).toBe(0);
    expect(options.tags.find((t) => t.name === "Washed")?.bags).toBe(4);

    const scopedTagTrace = traceDb(d1.db);
    const scopedTags = await listOptionsForList(scopedTagTrace.traced, OWNER_ID, "processing");
    expect(scopedTags.tags.map((t) => [t.name, t.bags])).toEqual([
      ["Natural", 2],
      ["Unused Process", 0],
      ["Washed", 4],
    ]);

    const statsTrace = traceDb(d1.db);
    const stats = await getStatsPage(statsTrace.traced, OWNER_ID, TODAY);
    expect(stats.stats.processes.map((p) => [p.name, p.bags])).toEqual([
      ["Washed", 4],
      ["Natural", 2],
    ]);
    expect(stats.stats.varieties.map((v) => [v.name, v.bags])).toEqual([["Heirloom", 6]]);
    expect(stats.stats.families.map((f) => [f.family, f.bags, f.notes.map((n) => [n.name, n.bags])])).toEqual([
      ["red", 3, [["apple", 3]]],
      ["yellow", 3, [["Bergamot", 3]]],
    ]);
    expect(stats.processingBagCount).toBe(6);

    const restTrace = traceDb(d1.db);
    const rest = await getRestSettings(restTrace.traced, OWNER_ID);
    expect(restTrace.batchCalls).toBe(1);
    expect(restTrace.directCalls).toBe(0);
    expect(rest.roasters.map((r) => [r.name, r.bags, r.rest_min_days])).toEqual([
      ["Alpha Roasters", 4, 14],
      ["beta Roasters", 2, null],
      ["Unused Roaster", 0, 21],
    ]);

    const roastersStmt = optionsTrace.captured.find((c) => /\bFROM roasters\b/i.test(c.sql));
    const originsStmt = optionsTrace.captured.find((c) => /\bFROM origins\b/i.test(c.sql));
    const allTagsStmt = optionsTrace.captured.find((c) => /\bFROM tags\b/i.test(c.sql));
    const scopedTagsStmt = scopedTagTrace.captured.find((c) => /\bFROM tags\b/i.test(c.sql));
    const statsTagsStmt = statsTrace.captured.find((c) => /\bFROM tags\b/i.test(c.sql));
    const restRoastersStmt = restTrace.captured.find((c) => /\bFROM roasters\b/i.test(c.sql));

    expect(roastersStmt).toBeDefined();
    expect(originsStmt).toBeDefined();
    expect(allTagsStmt).toBeDefined();
    expect(scopedTagsStmt).toBeDefined();
    expect(statsTagsStmt).toBeDefined();
    expect(restRoastersStmt).toBeDefined();

    const assertPlans = async (phase: string) => {
      const roastersPlan = await explainPlan(d1.db, roastersStmt!);
      expect(roastersPlan, `${phase}: lookupCounts(roasters)`).toMatch(/COVERING INDEX bags_user_roaster/);
      expect(roastersPlan, `${phase}: lookupCounts(roasters)`).not.toMatch(/USE TEMP B-TREE FOR GROUP BY/);

      const originsPlan = await explainPlan(d1.db, originsStmt!);
      expect(originsPlan, `${phase}: lookupCounts(origins)`).toMatch(/COVERING INDEX bags_user_origin/);
      expect(originsPlan, `${phase}: lookupCounts(origins)`).not.toMatch(/USE TEMP B-TREE FOR GROUP BY/);

      const allTagsPlan = await explainPlan(d1.db, allTagsStmt!);
      expect(allTagsPlan, `${phase}: tagCounts(all)`).toMatch(/COVERING INDEX bag_tags_tag(?:_bag)?/);
      expect(allTagsPlan, `${phase}: tagCounts(all)`).not.toMatch(/USE TEMP B-TREE FOR GROUP BY/);

      const scopedTagsPlan = await explainPlan(d1.db, scopedTagsStmt!);
      expect(scopedTagsPlan, `${phase}: tagCounts(kind)`).toMatch(/COVERING INDEX bag_tags_tag(?:_bag)?/);
      expect(scopedTagsPlan, `${phase}: tagCounts(kind)`).not.toMatch(/USE TEMP B-TREE FOR GROUP BY/);

      const statsTagsPlan = await explainPlan(d1.db, statsTagsStmt!);
      expect(statsTagsPlan, `${phase}: allTagStatsStatement`).toMatch(/COVERING INDEX bag_tags_tag_bag/);
      expect(statsTagsPlan, `${phase}: allTagStatsStatement`).not.toMatch(/USE TEMP B-TREE FOR GROUP BY/);

      const restRoastersPlan = await explainPlan(d1.db, restRoastersStmt!);
      expect(restRoastersPlan, `${phase}: getRestSettings`).toMatch(/COVERING INDEX bags_user_roaster/);
      expect(restRoastersPlan, `${phase}: getRestSettings`).not.toMatch(/\bbags_roaster\b/);
      expect(restRoastersPlan, `${phase}: getRestSettings`).not.toMatch(/USE TEMP B-TREE FOR GROUP BY/);
    };

    await assertPlans("before ANALYZE");
    await d1.db.prepare("ANALYZE").run();
    await assertPlans("after ANALYZE");
  });
});
