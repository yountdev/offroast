import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { LIMITS } from "../src/lib/limits";
import { imageBytesUsedQuery, storeBagImageBytes, uploadBagImage } from "../src/lib/scrape-image";
import { localBindings, localD1 } from "./helpers/d1";

interface CapturedStmt {
  sql: string;
  params: unknown[];
}

const SAMPLE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);

function traceDb(rawDb: D1Database) {
  const captured: CapturedStmt[] = [];
  const stmtMeta = new WeakMap<object, { raw: D1PreparedStatement; sql: string; params: unknown[] }>();

  const wrapStmt = (raw: D1PreparedStatement, sql: string, params: unknown[] = []): D1PreparedStatement => {
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...args: unknown[]) => wrapStmt(target.bind(...args), sql, args);
        }
        if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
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

  return { traced, captured };
}

async function explainPlan(db: D1Database, stmt: CapturedStmt): Promise<string> {
  const { results } = await db
    .prepare(`EXPLAIN QUERY PLAN ${stmt.sql}`)
    .bind(...stmt.params)
    .all<{ detail: string }>();
  return results.map((r) => r.detail).join("\n");
}

function assertCoveringQuotaPlan(plan: string, label: string) {
  expect(plan, label).toMatch(
    /SEARCH bags USING COVERING INDEX bags_user_image_bytes \(user_id=\? AND image_bytes>\?\)/,
  );
  expect(plan, label).toMatch(
    /SEARCH deleted_bags USING COVERING INDEX deleted_bags_user_image_bytes \(user_id=\? AND image_bytes>\?\)/,
  );
  expect(plan, label).not.toMatch(/\bSCAN\s+(?:bags|deleted_bags)\b/);
  expect(plan, label).not.toMatch(/SEARCH bags USING (?:COVERING )?INDEX bags_user\b/);
  expect(plan, label).not.toMatch(/SEARCH deleted_bags USING (?:COVERING )?INDEX deleted_bags_user\b/);
}

async function seedPhotoQuotaData(db: D1Database) {
  const stmts: D1PreparedStatement[] = [];

  for (const uid of [2, 3]) {
    stmts.push(
      db
        .prepare(
          "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
        )
        .bind(uid, `user${uid}@example.com`, new Uint8Array([uid])),
    );
  }

  for (const uid of [OWNER_ID, 2, 3]) {
    for (let i = 1; i <= 60; i++) {
      const bagId = uid * 1000 + i;
      const hasPhoto = i <= 6;
      const imageKey = hasPhoto ? `users/${uid}/images/bags/${bagId}-seed.jpg` : null;
      const imageBytes = hasPhoto ? i * 10_000 : 0;
      const productUrl = i === 2 ? `https://roaster.example.com/coffee-${bagId}` : null;
      stmts.push(
        db
          .prepare(
            "INSERT INTO bags (id, user_id, name, state, product_url, image_key, image_bytes) VALUES (?, ?, ?, 'open', ?, ?, ?)",
          )
          .bind(bagId, uid, `Bag ${i}`, productUrl, imageKey, imageBytes),
      );
    }

    for (let i = 1; i <= 20; i++) {
      const hasPhoto = i <= 3;
      const imageKey = hasPhoto ? `users/${uid}/images/bags/del-${i}.jpg` : null;
      const imageBytes = hasPhoto ? i * 5_000 : 0;
      stmts.push(
        db
          .prepare(
            "INSERT INTO deleted_bags (user_id, bag_id, bag, image_key, image_bytes, deleted_at) VALUES (?, ?, '{}', ?, ?, '2026-12-08T00:00:00.000Z')",
          )
          .bind(uid, 9000 + i, imageKey, imageBytes),
      );
    }
  }

  await db.batch(stmts);
}

describe("partial covering indexes for photo storage quota (0039_photo_quota_indexes.sql)", () => {
  let d1: Awaited<ReturnType<typeof localD1>>;

  beforeAll(async () => {
    d1 = await localD1({ isolated: true });
  }, 60_000);

  afterAll(() => d1?.dispose());

  test("applies cleanly on an existing database already populated at migration 0038 and keeps existing indexes", async () => {
    const mf = localBindings();
    try {
      const db = (await mf.getD1Database("DB")) as unknown as D1Database;
      const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
      const before = files.filter((f) => f < "0039_photo_quota_indexes.sql");
      const target = files.filter((f) => f >= "0039_photo_quota_indexes.sql");

      const applyFiles = async (list: string[]) => {
        for (const file of list) {
          const sql = await readFile(`migrations/${file}`, "utf8");
          const statements = sql
            .split(/;\s*(?:\n|$)/)
            .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
            .filter(Boolean);
          await db.batch(statements.map((s) => db.prepare(s)));
        }
      };

      await applyFiles(before);
      await seedPhotoQuotaData(db);
      await applyFiles(target);

      const { results } = await db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('bags_user_image_bytes', 'deleted_bags_user_image_bytes', 'deleted_bags_user') ORDER BY name",
        )
        .all<{ name: string }>();
      expect(results.map((r) => r.name)).toEqual([
        "bags_user_image_bytes",
        "deleted_bags_user",
        "deleted_bags_user_image_bytes",
      ]);
    } finally {
      await mf.dispose();
    }
  }, 30_000);

  test("preflight quota query and atomic UPDATE bags guard use both partial covering indexes before and after ANALYZE", async () => {
    await d1.reset();
    await seedPhotoQuotaData(d1.db);

    const { traced, captured } = traceDb(d1.db);

    // 1. Replace an existing photo via uploadBagImage (preflight batch + unguarded UPDATE).
    const replaceBagId = OWNER_ID * 1000 + 1;
    const uploadRes = await uploadBagImage(d1.bucket, traced, OWNER_ID, replaceBagId, async () => ({
      ok: true,
      bytes: SAMPLE_JPEG.slice().buffer,
      contentType: "image/jpeg",
    }));
    expect(uploadRes.ok).toBe(true);

    // 2. Store a photo via storeBagImageBytes with a BagImageGuard (standalone preflight + guarded UPDATE).
    const guardedBagId = OWNER_ID * 1000 + 2;
    const guardedRes = await storeBagImageBytes(
      d1.bucket,
      traced,
      OWNER_ID,
      guardedBagId,
      SAMPLE_JPEG.slice().buffer,
      "image/jpeg",
      `users/${OWNER_ID}/images/bags/${guardedBagId}-seed.jpg`,
      {
        productUrl: `https://roaster.example.com/coffee-${guardedBagId}`,
        imageKey: `users/${OWNER_ID}/images/bags/${guardedBagId}-seed.jpg`,
      },
    );
    expect(guardedRes.ok).toBe(true);

    const preflightStmts = captured.filter((c) => /^SELECT\s+\(SELECT COALESCE\(sum\(image_bytes\), 0\)/i.test(c.sql));
    const unguardedUpdate = captured.find(
      (c) => /^UPDATE bags SET image_key = \?3/i.test(c.sql) && !/product_url IS \?7/i.test(c.sql),
    );
    const guardedUpdate = captured.find(
      (c) => /^UPDATE bags SET image_key = \?3/i.test(c.sql) && /product_url IS \?7/i.test(c.sql),
    );

    expect(preflightStmts.length).toBeGreaterThanOrEqual(2);
    expect(unguardedUpdate).toBeDefined();
    expect(guardedUpdate).toBeDefined();

    const assertPlans = async (phase: string) => {
      for (const stmt of preflightStmts) {
        const plan = await explainPlan(d1.db, stmt);
        assertCoveringQuotaPlan(plan, `${phase}: imageBytesUsedQuery`);
      }

      const unguardedPlan = await explainPlan(d1.db, unguardedUpdate!);
      assertCoveringQuotaPlan(unguardedPlan, `${phase}: unguarded UPDATE bags`);
      expect(unguardedPlan, `${phase}: unguarded UPDATE bags target row`).toMatch(
        /SEARCH bags USING INTEGER PRIMARY KEY \(rowid=\?\)/,
      );

      const guardedPlan = await explainPlan(d1.db, guardedUpdate!);
      assertCoveringQuotaPlan(guardedPlan, `${phase}: guarded UPDATE bags`);
      expect(guardedPlan, `${phase}: guarded UPDATE bags target row`).toMatch(
        /SEARCH bags USING INTEGER PRIMARY KEY \(rowid=\?\)/,
      );
    };

    await assertPlans("before ANALYZE");
    await d1.db.prepare("ANALYZE").run();
    await assertPlans("after ANALYZE");
  });

  test("preserves exact byte totals, replacement exclusion, user isolation, and concurrent quota enforcement", async () => {
    await d1.reset();
    await seedPhotoQuotaData(d1.db);

    // Expected active bytes for OWNER_ID: 10k + 20k + 30k + 40k + 50k + 60k = 210,000.
    // Expected deleted bytes for OWNER_ID: 5k + 10k + 15k = 30,000.
    const bagWithPhoto = OWNER_ID * 1000 + 3; // 30,000 bytes
    const bagWithoutPhoto = OWNER_ID * 1000 + 10; // 0 bytes

    const indexedWithPhoto = await imageBytesUsedQuery(d1.db, OWNER_ID, bagWithPhoto).first<{ n: number }>();
    const unindexedWithPhoto = await d1.db
      .prepare(
        `SELECT (SELECT COALESCE(sum(image_bytes), 0) FROM bags WHERE user_id = ?1 AND id != ?2)
          + (SELECT COALESCE(sum(image_bytes), 0) FROM deleted_bags WHERE user_id = ?1) AS n`,
      )
      .bind(OWNER_ID, bagWithPhoto)
      .first<{ n: number }>();
    expect(indexedWithPhoto?.n).toBe(210_000 - 30_000 + 30_000);
    expect(indexedWithPhoto?.n).toBe(unindexedWithPhoto?.n);

    const indexedWithoutPhoto = await imageBytesUsedQuery(d1.db, OWNER_ID, bagWithoutPhoto).first<{ n: number }>();
    expect(indexedWithoutPhoto?.n).toBe(210_000 + 30_000);

    // Atomic UPDATE guard rejects when concurrent writes push usage over LIMITS.imageBytes after preflight.
    const targetBagId = OWNER_ID * 1000 + 11;
    await d1.db
      .prepare("UPDATE bags SET image_bytes = ? WHERE user_id = ? AND id = ?")
      .bind(LIMITS.imageBytes, OWNER_ID, OWNER_ID * 1000 + 12)
      .run();

    const blocked = await storeBagImageBytes(
      d1.bucket,
      d1.db,
      OWNER_ID,
      targetBagId,
      SAMPLE_JPEG.slice().buffer,
      "image/jpeg",
      null,
      undefined,
      { usedBytes: 0 }, // stale preflight value
    );
    expect(blocked).toEqual({
      ok: false,
      reason: "Bag or available photo storage changed. Try again.",
    });
  });

  test("before-and-after 5,000-bag SQLite benchmark matches totals and fails regression check if either index or predicate is removed", () => {
    const sql = new DatabaseSync(":memory:");
    try {
      sql.exec(`
        CREATE TABLE bags (
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL,
          image_key TEXT,
          image_bytes INTEGER NOT NULL DEFAULT 0,
          image_scrape_error TEXT,
          updated_at TEXT
        );
        CREATE INDEX bags_user ON bags(user_id);

        CREATE TABLE deleted_bags (
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL,
          bag_id INTEGER NOT NULL,
          image_key TEXT,
          image_bytes INTEGER NOT NULL DEFAULT 0,
          deleted_at TEXT NOT NULL
        );
        CREATE INDEX deleted_bags_user ON deleted_bags(user_id, deleted_at);
      `);

      sql.exec("BEGIN");
      const insertBag = sql.prepare("INSERT INTO bags (id, user_id, image_key, image_bytes) VALUES (?, 1, ?, ?)");
      for (let i = 1; i <= 5000; i++) {
        const hasPhoto = i <= 200;
        insertBag.run(i, hasPhoto ? `users/1/images/bags/${i}.jpg` : null, hasPhoto ? 50_000 + i : 0);
      }
      const insertDeleted = sql.prepare(
        "INSERT INTO deleted_bags (user_id, bag_id, image_key, image_bytes, deleted_at) VALUES (1, ?, ?, ?, '2026-12-08T00:00:00.000Z')",
      );
      for (let i = 1; i <= 200; i++) {
        const hasPhoto = i <= 20;
        insertDeleted.run(10_000 + i, hasPhoto ? `users/1/images/bags/del-${i}.jpg` : null, hasPhoto ? 25_000 + i : 0);
      }
      sql.exec("COMMIT");

      const baselineSql = `SELECT
        (SELECT COALESCE(sum(image_bytes), 0) FROM bags WHERE user_id = ?1 AND id != ?2)
        + (SELECT COALESCE(sum(image_bytes), 0) FROM deleted_bags WHERE user_id = ?1) AS n`;
      const filteredSql = `SELECT
        (SELECT COALESCE(sum(image_bytes), 0) FROM bags WHERE user_id = ?1 AND id != ?2 AND image_bytes > 0)
        + (SELECT COALESCE(sum(image_bytes), 0) FROM deleted_bags WHERE user_id = ?1 AND image_bytes > 0) AS n`;
      const missingBagsPredicateSql = `SELECT
        (SELECT COALESCE(sum(image_bytes), 0) FROM bags WHERE user_id = ?1 AND id != ?2)
        + (SELECT COALESCE(sum(image_bytes), 0) FROM deleted_bags WHERE user_id = ?1 AND image_bytes > 0) AS n`;
      const missingDeletedPredicateSql = `SELECT
        (SELECT COALESCE(sum(image_bytes), 0) FROM bags WHERE user_id = ?1 AND id != ?2 AND image_bytes > 0)
        + (SELECT COALESCE(sum(image_bytes), 0) FROM deleted_bags WHERE user_id = ?1) AS n`;

      const getPlan = (query: string) =>
        (sql.prepare(`EXPLAIN QUERY PLAN ${query}`).all({ "?1": 1, "?2": 50 }) as Array<{ detail: string }>)
          .map((r) => r.detail)
          .join("\n");

      const baselineTotal = (sql.prepare(baselineSql).get({ "?1": 1, "?2": 50 }) as { n: number }).n;

      // Without partial covering indexes, the covering plan check must fail.
      expect(() => assertCoveringQuotaPlan(getPlan(filteredSql), "without indexes")).toThrow();

      // Add partial covering indexes from migration 0039.
      sql.exec(`
        CREATE INDEX bags_user_image_bytes ON bags(user_id, image_bytes) WHERE image_bytes > 0;
        CREATE INDEX deleted_bags_user_image_bytes ON deleted_bags(user_id, image_bytes) WHERE image_bytes > 0;
      `);

      const indexedTotal = (sql.prepare(filteredSql).get({ "?1": 1, "?2": 50 }) as { n: number }).n;
      expect(indexedTotal).toBe(baselineTotal);
      assertCoveringQuotaPlan(getPlan(filteredSql), "with both partial covering indexes");

      // Removing either predicate must fail the covering index regression check.
      expect(() => assertCoveringQuotaPlan(getPlan(missingBagsPredicateSql), "missing bags predicate")).toThrow();
      expect(() =>
        assertCoveringQuotaPlan(getPlan(missingDeletedPredicateSql), "missing deleted_bags predicate"),
      ).toThrow();

      // Dropping bags_user_image_bytes must fail the regression check.
      sql.exec("DROP INDEX bags_user_image_bytes");
      expect(() => assertCoveringQuotaPlan(getPlan(filteredSql), "missing bags index")).toThrow();
      sql.exec("CREATE INDEX bags_user_image_bytes ON bags(user_id, image_bytes) WHERE image_bytes > 0");

      // Dropping deleted_bags_user_image_bytes must fail the regression check.
      sql.exec("DROP INDEX deleted_bags_user_image_bytes");
      expect(() => assertCoveringQuotaPlan(getPlan(filteredSql), "missing deleted_bags index")).toThrow();
    } finally {
      sql.close();
    }
  });
});
