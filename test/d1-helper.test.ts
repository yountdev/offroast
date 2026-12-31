import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { assertResetCoversSchema, localD1, resetBindings } from "./helpers/d1";

const EMPTY_AFTER_RESET_TABLES = [
  "auth_challenges",
  "bag_notes",
  "bag_tags",
  "bags",
  "deleted_bags",
  "deleted_notes",
  "devices",
  "freezes",
  "invites",
  "login_tokens",
  "notifications_sent",
  "orders",
  "origins",
  "passkeys",
  "roasters",
  "security_events",
  "sellers",
  "sessions",
  "subscriptions",
  "tags",
  "tombstones",
  "usage_counters",
] as const;

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());

describe("d1 helper reset and isolation", () => {
  test("d1.reset() clears all 24 tables, restores baseline users and settings, and empties R2 bucket", async () => {
    const { db, bucket } = d1;
    const now = "2026-12-10T12:00:00.000Z";

    const baseline = db.prepare(
      "SELECT id, created_at, verified_at, hex(webauthn_user_id) AS credential FROM users ORDER BY id",
    );
    const original = (await baseline.all()).results;
    await db.batch([
      db.prepare("UPDATE users SET created_at = ?, verified_at = ?, webauthn_user_id = randomblob(32)").bind(now, now),
      db
        .prepare(
          "UPDATE users SET email = 'mutated@example.com', time_zone = 'UTC', last_seen_at = ?, deleting_at = ? WHERE id = 1",
        )
        .bind(now, now),
      db
        .prepare(
          "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'extra@example.com', X'02', ?, ?)",
        )
        .bind(now, now),
      // Seed rows into all 21 non-baseline tables plus settings and tombstones.
      db.prepare("INSERT INTO roasters (id, user_id, name) VALUES (10, 1, 'Sey')"),
      db.prepare("INSERT INTO origins (id, user_id, name) VALUES (10, 1, 'Kenya')"),
      db.prepare("INSERT INTO sellers (id, user_id, name) VALUES (10, 1, 'Airworks')"),
      db.prepare("INSERT INTO tags (id, user_id, kind, name) VALUES (10, 1, 'tasting_note', 'Plum')"),
      db.prepare(
        "INSERT INTO subscriptions (id, user_id, seller_id, bags_per_box, price_cents) VALUES (10, 1, 10, 2, 4000)",
      ),
      db.prepare(
        "INSERT INTO orders (id, user_id, seller_id, subscription_id, ordered_on, total_cents) VALUES (10, 1, 10, 10, '2026-12-01', 4000)",
      ),
      db.prepare(
        "INSERT INTO bags (id, user_id, name, state, roaster_id, origin_id, order_id) VALUES (10, 1, 'Lot', 'sealed', 10, 10, 10)",
      ),
      db.prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (1, 10, 10, 0)"),
      db.prepare(
        "INSERT INTO freezes (user_id, bag_id, started_on, state_before) VALUES (1, 10, '2026-12-02', 'sealed')",
      ),
      db.prepare("INSERT INTO bag_notes (user_id, bag_id, body) VALUES (1, 10, 'Juicy')"),
      db.prepare(
        "INSERT INTO notifications_sent (user_id, bag_id, kind, sent_on) VALUES (1, 10, 'ready', '2026-12-03')",
      ),
      db
        .prepare("INSERT INTO deleted_bags (id, user_id, bag_id, bag, deleted_at) VALUES (10, 1, 99, '{}', ?)")
        .bind(now),
      db
        .prepare("INSERT INTO deleted_notes (user_id, deleted_bag_id, body, created_at) VALUES (1, 10, 'Old', ?)")
        .bind(now),
      db.prepare("INSERT INTO usage_counters (key, value) VALUES ('email:day:2026-12-10', 5)"),
      db.prepare("INSERT INTO invites (code_hash, created_at) VALUES ('hash-1', ?)").bind(now),
      db.prepare("INSERT INTO security_events (user_id, kind, created_at) VALUES (1, 'signin', ?)").bind(now),
      db
        .prepare(
          "INSERT INTO auth_challenges (id, user_id, kind, challenge, expires_at) VALUES ('ch-1', 1, 'authenticate', 'c', ?)",
        )
        .bind(now),
      db
        .prepare("INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('pk-1', 1, X'01', 'Key', ?)")
        .bind(now),
      db
        .prepare(
          "INSERT INTO login_tokens (token_hash, user_id, email, purpose, created_at, expires_at) VALUES ('lt-1', 1, 'owner@example.com', 'signin', ?, ?)",
        )
        .bind(now, now),
      db
        .prepare(
          "INSERT INTO sessions (id_hash, user_id, method, kind, created_at, expires_at) VALUES ('sess-1', 1, 'email', 'bearer', ?, ?)",
        )
        .bind(now, now),
      db
        .prepare(
          "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES ('dev-1', 'sandbox', 'sess-1', ?, ?)",
        )
        .bind(now, now),
      db.prepare("UPDATE settings SET value = '999' WHERE user_id = 1 AND key = 'weekly_grams'"),
      db.prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')"),
      db.prepare("INSERT INTO settings (user_id, key, value) VALUES (2, 'weekly_grams', '150')"),
      db.prepare("INSERT INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (1, 'bags', '999', ?)").bind(now),
    ]);

    // Populate R2 bucket with multiple objects across prefixes.
    await Promise.all([
      bucket.put("images/bags/1.jpg", "img1"),
      bucket.put("purged/abc", "2026-12-10"),
      bucket.put("nightly/backup.json", "{}"),
    ]);
    expect((await bucket.list()).objects).toHaveLength(3);

    // Run full reset.
    await d1.reset();

    // Every non-baseline table (including tombstones) must be empty.
    for (const table of EMPTY_AFTER_RESET_TABLES) {
      const row = await db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>();
      expect(row?.n, `expected ${table} to be empty after reset`).toBe(0);
    }

    // Baseline users (id = 0 and id = 1) must be restored to defaults.
    expect((await baseline.all()).results).toEqual(original);
    const users = (
      await db.prepare("SELECT id, email, time_zone, last_seen_at, deleting_at FROM users ORDER BY id").all<{
        id: number;
        email: string;
        time_zone: string;
        last_seen_at: string | null;
        deleting_at: string | null;
      }>()
    ).results;
    expect(users).toEqual([
      { id: 0, email: "system", time_zone: "America/New_York", last_seen_at: null, deleting_at: null },
      { id: 1, email: "owner@example.com", time_zone: "America/New_York", last_seen_at: null, deleting_at: null },
    ]);

    // Baseline settings must be restored to migration defaults.
    const settings = (
      await db
        .prepare("SELECT user_id, key, value FROM settings ORDER BY user_id, key")
        .all<{ user_id: number; key: string; value: string }>()
    ).results;
    expect(settings).toEqual([
      { user_id: 1, key: "other_threshold", value: "2" },
      { user_id: 1, key: "weekly_grams", value: "200" },
    ]);

    // R2 bucket must be empty.
    expect((await bucket.list()).objects).toEqual([]);
  });

  test("schema-drift check passes on current schema and fails if an uncovered table is added", async () => {
    await expect(assertResetCoversSchema(d1.db)).resolves.toBeUndefined();

    const isolated = await localD1({ isolated: true });
    try {
      await isolated.db.prepare("CREATE TABLE uncovered_drift_test (id INTEGER PRIMARY KEY)").run();
      await expect(assertResetCoversSchema(isolated.db)).rejects.toThrow("uncovered_drift_test");
    } finally {
      await isolated.dispose();
    }
  });

  test("localD1({ isolated: true }) does not leak state or ANALYZE stats into the shared worker DB", async () => {
    const isolated = await localD1({ isolated: true });
    try {
      await isolated.db.prepare("INSERT INTO roasters (user_id, name) VALUES (1, 'Isolated Only')").run();
      await isolated.db.prepare("ANALYZE").run();

      const sharedCount = await d1.db.prepare("SELECT count(*) AS n FROM roasters").first<{ n: number }>();
      expect(sharedCount?.n).toBe(0);

      const statTable = await d1.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_stat1'")
        .first<{ name: string }>();
      expect(statTable).toBeNull();
    } finally {
      await isolated.dispose();
    }
  });

  test("dirty-tracked R2 resets skip bucket.list when clean and clear objects after put or multipart upload", async () => {
    // Ensure clean starting state.
    await d1.reset();

    const listSpy = vi.spyOn(d1.bucket, "list");
    try {
      // Clean reset should skip bucket.list completely.
      await d1.reset();
      expect(listSpy).not.toHaveBeenCalled();

      // A put write marks R2 dirty; reset lists and clears it, then returns to clean.
      await d1.bucket.put("images/bags/dirty.jpg", "bytes");
      await d1.reset();
      expect(listSpy).toHaveBeenCalledTimes(1);

      // A subsequent reset with no writes skips bucket.list again.
      listSpy.mockClear();
      await d1.reset();
      expect(listSpy).not.toHaveBeenCalled();

      // Confirm the object was actually deleted (read-only list does not mark dirty).
      expect((await d1.bucket.list()).objects).toEqual([]);
      listSpy.mockClear();
      await d1.reset();
      expect(listSpy).not.toHaveBeenCalled();

      // A multipart upload also marks R2 dirty and is cleared on reset.
      const upload = await d1.bucket.createMultipartUpload("nightly/multipart.bin");
      const part = await upload.uploadPart(1, "part-data");
      await upload.complete([part]);

      listSpy.mockClear();
      await d1.reset();
      expect(listSpy).toHaveBeenCalledTimes(1);
      expect((await d1.bucket.list()).objects).toEqual([]);

      // Direct resetBindings(db, bucket) (used by e2e) always calls bucket.list even when clean.
      listSpy.mockClear();
      await resetBindings(d1.db, d1.bucket);
      expect(listSpy).toHaveBeenCalledTimes(1);
    } finally {
      listSpy.mockRestore();
    }
  });
});
