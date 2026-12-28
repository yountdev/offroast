import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { PURGED_PREFIX, purgedKey } from "../src/lib/auth/purged";
import worker from "../src/worker";
import { localD1 } from "./helpers/d1";

vi.mock("@astrojs/cloudflare/handler", () => ({ handle: vi.fn() }));

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());

test("the nightly job purges accounts and forgets old purge list entries", async () => {
  await d1.db
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (2, 'b@example.com', X'02', '', '', '2026-12-20')",
    )
    .run();
  await d1.bucket.put(PURGED_PREFIX + "a".repeat(64), "2026-12-17");
  const waits: Promise<unknown>[] = [];
  // Far enough ahead that the entry above has expired.
  const scheduledTime = Date.now() + 101 * 86_400_000;
  await worker.scheduled(
    { cron: "0 8 * * *", scheduledTime } as never,
    { DB: d1.db, BACKUPS: d1.bucket } as never,
    { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
  );
  await Promise.all(waits);
  expect(await d1.db.prepare("SELECT id FROM users WHERE id = 2").first()).toBeNull();
  const keys = (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects.map((o) => o.key);
  expect(keys).toEqual([await purgedKey(new Uint8Array([2]))]);
});

test("the nightly job checks the off-site backup, and the hourly one doesn't", async () => {
  const send = vi.fn(async () => ({}));
  const run = async (cron: string, night: number) => {
    const waits: Promise<unknown>[] = [];
    const env = {
      DB: d1.db,
      BACKUPS: d1.bucket,
      EMAIL: { send },
      MAIL_FROM: "a@example.com",
      ORIGIN: "https://a.example",
      OFFSITE: "1",
    };
    await worker.scheduled(
      { cron, scheduledTime: Date.now() + night * 86_400_000 } as never,
      env as never,
      { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
    );
    await Promise.all(waits);
  };
  const failures = () =>
    d1.db
      .prepare("SELECT json_extract(value, '$.failures') AS n FROM settings WHERE key = 'offsite_watchdog'")
      .first<number>("n");
  await run("0 * * * *", 0);
  expect(await failures()).toBeNull();
  // No key is set, so the check fails. The second night in a row emails the owner.
  await run("0 8 * * *", 0);
  expect(await failures()).toBe(1);
  await run("0 8 * * *", 1);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ subject: "Off Roast's off-site backup needs attention" }),
  );
});

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("nightly runs writeBackup first, sequences prunePurgeList before purgeAccounts, and runs independent tasks concurrently", async () => {
  await d1.reset();
  for (const { key } of (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects) await d1.bucket.delete(key);
  await d1.db.prepare("DELETE FROM users WHERE id > 1").run();
  await d1.db.batch([
    d1.db.prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (2, 'u2@example.com', X'02', '', '', '2026-12-20')",
    ),
    d1.db.prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (3, 'u3@example.com', X'03', '', '', '2026-12-20')",
    ),
    d1.db.prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (4, 'u4@example.com', X'04', '', '', '2026-12-20')",
    ),
    d1.db.prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (5, 'u5@example.com', X'05', '', '', '2026-12-20')",
    ),
  ]);
  await d1.bucket.put(PURGED_PREFIX + "b".repeat(64), "2026-12-17");

  const events: string[] = [];
  let backupDone = false;
  let maintenanceStart = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  let cumulativeTaskMs = 0;
  const LATENCY_MS = 60;

  const track = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = Date.now();
    events.push(`${label}:start`);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await delay(LATENCY_MS);
      return await fn();
    } finally {
      inFlight--;
      cumulativeTaskMs += Date.now() - t0;
      events.push(`${label}:done`);
    }
  };

  const trackedDb = new Proxy(d1.db, {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          const stmt = target.prepare(sql);
          if (!backupDone) return stmt;
          const wrapStmt = (s: D1PreparedStatement): D1PreparedStatement =>
            new Proxy(s, {
              get(t, p) {
                if (p === "bind") return (...args: unknown[]) => wrapStmt(t.bind(...args));
                if (p === "run" && sql.startsWith("DELETE FROM ")) {
                  return () => track(`db:${sql.slice(12, sql.indexOf(" ", 12))}`, () => t.run());
                }
                if (p === "all" && sql.includes("FROM users WHERE id > ? AND deleting_at <=")) {
                  return () => track("purgeAccounts:select", () => t.all());
                }
                if (p === "all" && sql.includes("FROM deleted_bags WHERE deleted_at <")) {
                  return () => track("purgeDeletedBags:select", () => t.all());
                }
                const v = Reflect.get(t, p);
                return typeof v === "function" ? v.bind(t) : v;
              },
            });
          return wrapStmt(stmt);
        };
      }
      if (prop === "batch") {
        return (statements: D1PreparedStatement[]) => {
          if (!backupDone) return target.batch(statements);
          return track("db:batch", () => target.batch(statements));
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const trackedBucket = new Proxy(d1.bucket, {
    get(target, prop) {
      if (prop === "put") {
        return async (key: string, value: unknown, options?: R2PutOptions) => {
          if (backupDone && key.startsWith(PURGED_PREFIX)) {
            return track("purgeAccounts:ledgerPut", () => target.put(key, value as never, options));
          }
          const res = await target.put(key, value as never, options);
          if (key.startsWith("nightly/")) {
            backupDone = true;
            maintenanceStart = Date.now();
            events.push("backup:done");
          }
          return res;
        };
      }
      if (prop === "list") {
        return (options?: R2ListOptions) => {
          if (backupDone && options?.prefix === PURGED_PREFIX) {
            return track("prunePurgeList:list", () => target.list(options));
          }
          if (backupDone && options?.prefix?.startsWith("users/")) {
            return track("purgeAccounts:list", () => target.list(options));
          }
          return target.list(options);
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const waits: Promise<unknown>[] = [];
  const scheduledTime = Date.now() + 101 * 86_400_000;
  await worker.scheduled(
    { cron: "0 8 * * *", scheduledTime } as never,
    { DB: trackedDb, BACKUPS: trackedBucket } as never,
    { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
  );
  await Promise.all(waits);
  const maintenanceElapsedMs = Date.now() - maintenanceStart;

  // writeBackup finished before any maintenance task started.
  const backupIdx = events.indexOf("backup:done");
  expect(backupIdx).toBe(0);
  // prunePurgeList finished before purgeAccounts started.
  expect(events.indexOf("prunePurgeList:list:done")).toBeGreaterThan(backupIdx);
  expect(events.indexOf("purgeAccounts:select:start")).toBeGreaterThan(events.indexOf("prunePurgeList:list:done"));
  // Multiple independent maintenance tasks overlapped in flight.
  expect(maxInFlight).toBeGreaterThanOrEqual(4);
  // Wall-clock maintenance time is well below the sum of individual task durations (serial baseline).
  expect(maintenanceElapsedMs).toBeLessThan(cumulativeTaskMs * 0.75);

  // All 4 expired accounts were purged and only their new ledger entries remain.
  expect((await d1.db.prepare("SELECT id FROM users WHERE id > 1").all()).results).toEqual([]);
  const keys = (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects.map((o) => o.key).sort();
  const expectedKeys = (await Promise.all([2, 3, 4, 5].map((id) => purgedKey(new Uint8Array([id]))))).sort();
  expect(keys).toEqual(expectedKeys);
});

test("nightly isolates task failures, logs every failed task, throws a summary error, and still runs checkOffsite", async () => {
  await d1.reset();
  for (const { key } of (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects) await d1.bucket.delete(key);
  await d1.db.prepare("DELETE FROM users WHERE id > 1").run();
  await d1.db.batch([
    d1.db.prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (2, 'fail@example.com', X'02', '', '', '2026-12-20')",
    ),
    d1.db.prepare(
      "INSERT INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (1, 'bags', '99', '2020-01-01T00:00:00.000Z')",
    ),
  ]);

  const failingDb = new Proxy(d1.db, {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          if (sql.includes("DELETE FROM sessions WHERE expires_at")) {
            throw new Error("sessions table unavailable");
          }
          const stmt = target.prepare(sql);
          const wrapStmt = (s: D1PreparedStatement): D1PreparedStatement =>
            new Proxy(s, {
              get(t, p) {
                if (p === "bind") return (...args: unknown[]) => wrapStmt(t.bind(...args));
                if (p === "run" && sql.includes("DELETE FROM security_events")) {
                  return async () => {
                    throw new Error("events table unavailable");
                  };
                }
                const v = Reflect.get(t, p);
                return typeof v === "function" ? v.bind(t) : v;
              },
            });
          return wrapStmt(stmt);
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const waits: Promise<unknown>[] = [];
    const scheduledTime = Date.now() + 101 * 86_400_000;
    await worker.scheduled(
      { cron: "0 8 * * *", scheduledTime } as never,
      { DB: failingDb, BACKUPS: d1.bucket } as never,
      { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
    );
    const [nightlyResult, offsiteResult] = await Promise.allSettled(waits);

    expect(nightlyResult.status).toBe("rejected");
    const msg = nightlyResult.status === "rejected" ? String((nightlyResult.reason as Error).message) : "";
    expect(msg).toContain("pruneSessions");
    expect(msg).toContain("sessions table unavailable");
    expect(msg).toContain("pruneEvents");
    expect(msg).toContain("events table unavailable");
    const entries = errSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "error",
          event: "nightly.task_failed",
          worker: "offroast",
          jobId: expect.any(String),
          task: "pruneSessions",
          errorMessage: "sessions table unavailable",
        }),
        expect.objectContaining({
          level: "error",
          event: "nightly.task_failed",
          worker: "offroast",
          jobId: expect.any(String),
          task: "pruneEvents",
          errorMessage: "events table unavailable",
        }),
      ]),
    );
    expect(entries[0]?.jobId).toBe(entries[1]?.jobId);

    // checkOffsite ran in its own ctx.waitUntil and was not blocked by nightly's failure.
    expect(offsiteResult.status).toBe("fulfilled");

    // Independent maintenance tasks still completed despite the two failures.
    expect(await d1.db.prepare("SELECT id FROM users WHERE id = 2").first()).toBeNull();
    expect(await d1.db.prepare("SELECT count(*) AS n FROM tombstones").first<number>("n")).toBe(0);
  } finally {
    errSpy.mockRestore();
  }
});
