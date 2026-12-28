import { readdir, readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { purgeAccounts } from "../src/lib/auth/account";
import { pruneEvents } from "../src/lib/auth/events";
import { authenticationOptions } from "../src/lib/auth/passkeys";
import { purgeDeletedBags } from "../src/lib/db/trash";
import { localBindings, localD1 } from "./helpers/d1";

interface CapturedStmt {
  sql: string;
  params: unknown[];
}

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

async function seedMaintenanceData(db: D1Database) {
  const stmts: D1PreparedStatement[] = [];

  // 40 active users (deleting_at IS NULL) + 2 due for deletion + 1 future deletion.
  for (let i = 10; i < 50; i++) {
    stmts.push(
      db
        .prepare(
          "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)",
        )
        .bind(
          i,
          `user${i}@example.com`,
          new Uint8Array([i]),
          i === 10 || i === 11 ? "2026-12-01T00:00:00.000Z" : i === 12 ? "2026-12-30T00:00:00.000Z" : null,
        ),
    );
  }

  // Mix of expired and active auth_challenges.
  for (let i = 0; i < 40; i++) {
    const expires = i < 5 ? "2026-12-01T00:00:00.000Z" : "2026-12-20T00:00:00.000Z";
    stmts.push(
      db
        .prepare(
          "INSERT INTO auth_challenges (id, kind, challenge, user_id, expires_at) VALUES (?, 'authenticate', ?, NULL, ?)",
        )
        .bind(`ch-${i}`, `challenge-${i}`, expires),
    );
  }

  // Mix of email-only and user_id-only login_tokens across users.
  for (let i = 10; i < 50; i++) {
    stmts.push(
      db
        .prepare(
          "INSERT INTO login_tokens (token_hash, email, purpose, user_id, created_at, expires_at) VALUES (?, ?, 'signin', NULL, '2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z')",
        )
        .bind(`email-tok-${i}`, `user${i}@example.com`),
    );
    stmts.push(
      db
        .prepare(
          "INSERT INTO login_tokens (token_hash, email, purpose, user_id, created_at, expires_at) VALUES (?, ?, 'change_email', ?, '2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z')",
        )
        .bind(`user-tok-${i}`, `new-user${i}@example.com`, i),
    );
  }

  // Mix of old (>30d) and recent deleted_bags.
  for (let i = 0; i < 40; i++) {
    const deletedAt = i < 5 ? "2026-10-01T00:00:00.000Z" : "2026-12-08T00:00:00.000Z";
    stmts.push(
      db
        .prepare(
          "INSERT INTO deleted_bags (user_id, bag_id, bag, image_key, image_bytes, deleted_at) VALUES (1, ?, '{}', ?, 0, ?)",
        )
        .bind(i + 1, i % 2 === 0 ? `users/1/bag-${i}.jpg` : null, deletedAt),
    );
  }

  // Mix of old (>90d) and recent security_events.
  for (let i = 0; i < 60; i++) {
    const createdAt = i < 10 ? "2026-08-01T00:00:00.000Z" : "2026-12-05T00:00:00.000Z";
    stmts.push(
      db
        .prepare(
          "INSERT INTO security_events (user_id, kind, label, created_at) VALUES (1, 'signin_passkey', 'Mac', ?)",
        )
        .bind(createdAt),
    );
  }

  await db.batch(stmts);
}

describe("auth and maintenance indexes (0033_auth_maintenance_indexes.sql)", () => {
  const T0 = Date.parse("2026-12-10T12:00:00.000Z");
  const rp = {
    origins: ["https://coffee.example.com"],
    origin: "https://coffee.example.com",
    rpID: "coffee.example.com",
    local: false,
  };

  let d1: Awaited<ReturnType<typeof localD1>>;

  beforeAll(async () => {
    d1 = await localD1({ isolated: true });
  }, 60_000);

  afterAll(() => d1?.dispose());

  test("applies cleanly on an existing database already populated at migration 0032", async () => {
    const mf = localBindings();
    try {
      const db = (await mf.getD1Database("DB")) as unknown as D1Database;
      const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
      const before = files.filter((f) => f < "0033_auth_maintenance_indexes.sql");
      const target = files.filter((f) => f >= "0033_auth_maintenance_indexes.sql");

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
      await seedMaintenanceData(db);
      await applyFiles(target);

      const { results } = await db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('auth_challenges_expires', 'users_deleting', 'login_tokens_user', 'deleted_bags_deleted', 'security_events_created') ORDER BY name",
        )
        .all<{ name: string }>();
      expect(results.map((r) => r.name)).toEqual([
        "auth_challenges_expires",
        "deleted_bags_deleted",
        "login_tokens_user",
        "security_events_created",
        "users_deleting",
      ]);
    } finally {
      await mf.dispose();
    }
  }, 30_000);

  test("all five auth and nightly maintenance queries use targeted indexes before and after ANALYZE", async () => {
    await seedMaintenanceData(d1.db);

    const { traced, captured } = traceDb(d1.db);

    await authenticationOptions(traced, rp, T0);
    await purgeAccounts(traced, d1.bucket, T0);
    await purgeDeletedBags(traced, d1.bucket, T0);
    await pruneEvents(traced, T0);

    // Confirm split login_tokens deletes removed both email-matched and user_id-matched tokens for purged users (10, 11)
    // without touching active users' tokens (e.g., user 12).
    expect(
      await d1.db
        .prepare(
          "SELECT count(*) AS n FROM login_tokens WHERE email IN ('user10@example.com', 'user11@example.com') OR user_id IN (10, 11)",
        )
        .first<number>("n"),
    ).toBe(0);
    expect(
      await d1.db
        .prepare("SELECT count(*) AS n FROM login_tokens WHERE email = 'user12@example.com' OR user_id = 12")
        .first<number>("n"),
    ).toBe(2);

    const challengeDelete = captured.find((c) =>
      /DELETE\s+FROM\s+auth_challenges\s+WHERE\s+expires_at\s*</i.test(c.sql),
    );
    const purgeUsersSelect = captured.find((c) =>
      /FROM\s+users\s+WHERE\s+id\s*>\s*\?\s+AND\s+deleting_at\s*<=/i.test(c.sql),
    );
    const loginTokenDeletes = captured.filter((c) => /DELETE\s+FROM\s+login_tokens/i.test(c.sql));
    const deletedBagsSelect = captured.find((c) =>
      /SELECT\s+id,\s*image_key\s+FROM\s+deleted_bags\s+WHERE\s+deleted_at\s*</i.test(c.sql),
    );
    const eventsDelete = captured.find((c) => /DELETE\s+FROM\s+security_events\s+WHERE\s+created_at\s*</i.test(c.sql));

    expect(challengeDelete).toBeDefined();
    expect(purgeUsersSelect).toBeDefined();
    expect(loginTokenDeletes.length).toBeGreaterThanOrEqual(2);
    expect(loginTokenDeletes.every((c) => !/\bOR\b/i.test(c.sql))).toBe(true);

    const loginTokensByEmail = loginTokenDeletes.find((c) => /WHERE\s+email\s*=/i.test(c.sql));
    const loginTokensByUser = loginTokenDeletes.find((c) => /WHERE\s+user_id\s*=/i.test(c.sql));
    expect(loginTokensByEmail).toBeDefined();
    expect(loginTokensByUser).toBeDefined();
    expect(deletedBagsSelect).toBeDefined();
    expect(eventsDelete).toBeDefined();

    // Repopulate purged rows so ANALYZE sees representative cardinalities across all five tables.
    await d1.db.batch([
      d1.db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (10, 'user10@example.com', X'0A', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
      ),
      d1.db.prepare(
        "INSERT INTO auth_challenges (id, kind, challenge, user_id, expires_at) VALUES ('ch-expired', 'authenticate', 'challenge-expired', NULL, '2026-12-01T00:00:00.000Z')",
      ),
      d1.db.prepare(
        "INSERT INTO login_tokens (token_hash, email, purpose, user_id, created_at, expires_at) VALUES ('email-tok-10', 'user10@example.com', 'signin', NULL, '2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z')",
      ),
      d1.db.prepare(
        "INSERT INTO login_tokens (token_hash, email, purpose, user_id, created_at, expires_at) VALUES ('user-tok-10', 'new-user10@example.com', 'change_email', 10, '2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z')",
      ),
      d1.db.prepare(
        "INSERT INTO deleted_bags (user_id, bag_id, bag, image_key, image_bytes, deleted_at) VALUES (1, 999, '{}', 'users/1/bag-999.jpg', 0, '2026-10-01T00:00:00.000Z')",
      ),
      d1.db.prepare(
        "INSERT INTO security_events (user_id, kind, label, created_at) VALUES (1, 'signin_passkey', 'Mac', '2026-08-01T00:00:00.000Z')",
      ),
    ]);

    const assertPlans = async (phase: string) => {
      const challengePlan = await explainPlan(d1.db, challengeDelete!);
      expect(challengePlan, `${phase}: auth_challenges`).toMatch(
        /SEARCH auth_challenges USING (?:COVERING )?INDEX auth_challenges_expires/,
      );
      expect(challengePlan, `${phase}: auth_challenges`).not.toMatch(/\bSCAN\b/);

      const usersPlan = await explainPlan(d1.db, purgeUsersSelect!);
      expect(usersPlan, `${phase}: users`).toMatch(/SEARCH users USING INDEX users_deleting/);
      expect(usersPlan, `${phase}: users`).not.toMatch(/\bSCAN\b/);
      expect(usersPlan, `${phase}: users`).not.toMatch(/USING INTEGER PRIMARY KEY/);

      const tokensEmailPlan = await explainPlan(d1.db, loginTokensByEmail!);
      expect(tokensEmailPlan, `${phase}: login_tokens by email`).toMatch(
        /SEARCH login_tokens USING (?:COVERING )?INDEX login_tokens_email/,
      );
      expect(tokensEmailPlan, `${phase}: login_tokens by email`).not.toMatch(/\bSCAN\b/);

      const tokensUserPlan = await explainPlan(d1.db, loginTokensByUser!);
      expect(tokensUserPlan, `${phase}: login_tokens by user_id`).toMatch(
        /SEARCH login_tokens USING (?:COVERING )?INDEX login_tokens_user/,
      );
      expect(tokensUserPlan, `${phase}: login_tokens by user_id`).not.toMatch(/\bSCAN\b/);

      const deletedBagsPlan = await explainPlan(d1.db, deletedBagsSelect!);
      expect(deletedBagsPlan, `${phase}: deleted_bags`).toMatch(
        /SEARCH deleted_bags USING COVERING INDEX deleted_bags_deleted/,
      );
      expect(deletedBagsPlan, `${phase}: deleted_bags`).not.toMatch(/\bSCAN\b/);

      const eventsPlan = await explainPlan(d1.db, eventsDelete!);
      expect(eventsPlan, `${phase}: security_events`).toMatch(
        /SEARCH security_events USING (?:COVERING )?INDEX security_events_created/,
      );
      expect(eventsPlan, `${phase}: security_events`).not.toMatch(/\bSCAN\b/);
    };

    await assertPlans("before ANALYZE");
    await d1.db.prepare("ANALYZE").run();
    await assertPlans("after ANALYZE");
  });
});
