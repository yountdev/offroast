import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { AASA_PATH } from "../src/lib/apple-app-site-association";
import { sha256 } from "../src/lib/auth/crypto";
import { PURGED_PREFIX, purgedKey } from "../src/lib/auth/purged";
import { createBearerSession } from "../src/lib/auth/sessions";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { setRestEnabled } from "../src/lib/db/rest";
import { resetProviderTokenCache } from "../src/lib/push/apns";
import { addDays } from "../src/shared/dates";
import { bagCreate } from "../src/shared/schemas";
import worker from "../src/worker";
import { localD1 } from "./helpers/d1";
import { createConcurrencyBarrier } from "./helpers/timing";

const { handle } = vi.hoisted(() => ({ handle: vi.fn(async () => new Response("app")) }));
vi.mock("@astrojs/cloudflare/handler", () => ({ handle }));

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

test("nightly runs writeBackup alongside cleanup tasks, sequences prunePurgeList before purgeAccounts, and runs independent tasks concurrently", async () => {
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
  let inFlight = 0;
  let maxInFlight = 0;
  const barrier = createConcurrencyBarrier(4);

  const track = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
    events.push(`${label}:start`);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await barrier.wait();
      return await fn();
    } finally {
      inFlight--;
      events.push(`${label}:done`);
    }
  };

  const trackedDb = new Proxy(d1.db, {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          const stmt = target.prepare(sql);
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
        return (statements: D1PreparedStatement[]) => track("db:batch", () => target.batch(statements));
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const trackedBucket = new Proxy(d1.bucket, {
    get(target, prop) {
      if (prop === "put") {
        return async (key: string, value: unknown, options?: R2PutOptions) => {
          if (key.startsWith(PURGED_PREFIX)) {
            return track("purgeAccounts:ledgerPut", () => target.put(key, value as never, options));
          }
          if (key.startsWith("nightly/")) {
            return track("backup:put", () => target.put(key, value as never, options));
          }
          return target.put(key, value as never, options);
        };
      }
      if (prop === "list") {
        return (options?: R2ListOptions) => {
          if (options?.prefix === PURGED_PREFIX) {
            return track("prunePurgeList:list", () => target.list(options));
          }
          if (options?.prefix?.startsWith("users/")) {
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

  // writeBackup completed alongside the cleanup tasks.
  expect(events).toContain("backup:put:done");
  // prunePurgeList finished before purgeAccounts started.
  expect(events.indexOf("purgeAccounts:select:start")).toBeGreaterThan(events.indexOf("prunePurgeList:list:done"));
  // Multiple independent maintenance tasks overlapped in flight.
  expect(maxInFlight).toBeGreaterThanOrEqual(4);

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
    expect(msg).not.toContain("sessions table unavailable");
    expect(msg).toContain("pruneEvents");
    expect(msg).not.toContain("events table unavailable");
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

test("worker.fetch serves AASA on GET and HEAD without calling Astro, and forwards other methods", async () => {
  handle.mockClear();
  const ctx = { waitUntil: vi.fn() } as never;
  const env = { APPLE_APP_IDS: "ABCDE12345.dev.offroast.app" } as never;

  const getRes = (await worker.fetch(new Request(`https://a.example${AASA_PATH}`) as never, env, ctx)) as Response;
  expect(getRes.status).toBe(200);
  expect(getRes.headers.get("Cache-Control")).toBe("public, max-age=3600");
  expect(await getRes.json()).toEqual({ webcredentials: { apps: ["ABCDE12345.dev.offroast.app"] } });

  const headRes = (await worker.fetch(
    new Request(`https://a.example${AASA_PATH}`, { method: "HEAD" }) as never,
    env,
    ctx,
  )) as Response;
  expect(headRes.status).toBe(200);
  expect(handle).not.toHaveBeenCalled();

  const postRes = (await worker.fetch(
    new Request(`https://a.example${AASA_PATH}`, { method: "POST" }) as never,
    env,
    ctx,
  )) as Response;
  expect(await postRes.text()).toBe("app");
  expect(handle).toHaveBeenCalledOnce();
});

test("the hourly cron dispatches sendRestReminders when APNs is configured and skips when unconfigured", async () => {
  await d1.reset();
  await d1.db.prepare("DELETE FROM devices").run();
  await d1.db.prepare("DELETE FROM users WHERE id > 1").run();

  const today = "2026-12-14";
  const nineAm = Date.parse("2026-12-14T09:00:00-05:00");
  await setRestEnabled(d1.db, OWNER_ID, true);
  const { today: _t, ...input } = bagCreate.parse({
    name: "Hourly Lot",
    roast_level: "light",
    rest_days: 10,
    roast_date: addDays(today, -10),
  });
  await createBag(d1.db, OWNER_ID, input, today);
  const session = await createBearerSession(d1.db, OWNER_ID, "passkey", null);
  const nowIso = new Date().toISOString();
  await d1.db
    .prepare(
      "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
    )
    .bind("dd".repeat(32), await sha256(session.token), nowIso, nowIso)
    .run();

  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----`;

  resetProviderTokenCache();
  const apnsCalls: { url: string; title: string }[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (href.startsWith("https://api.push.apple.com/")) {
      apnsCalls.push({ url: href, title: JSON.parse(init?.body as string).aps.alert.title });
      return new Response(null, { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchMock);
  try {
    const waits: Promise<unknown>[] = [];
    await worker.scheduled(
      { cron: "0 * * * *", scheduledTime: nineAm } as never,
      {
        DB: d1.db,
        BACKUPS: d1.bucket,
        APNS_KEY: pem,
        APNS_KEY_ID: "ABC123DEFG",
        APNS_TEAM_ID: "TEAM123456",
        APNS_TOPIC: "dev.offroast.app",
      } as never,
      { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
    );
    await Promise.all(waits);

    expect(apnsCalls).toEqual([
      { url: `https://api.push.apple.com/3/device/${"dd".repeat(32)}`, title: "Ready: Hourly Lot" },
    ]);
    const completedLogs = logSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(completedLogs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          event: "reminders.completed",
          worker: "offroast",
          devices: 1,
          reminders: 1,
          delivered: 1,
        }),
      ]),
    );

    // Without APNs credentials, the hourly cron logs a skip and makes no outbound request.
    apnsCalls.length = 0;
    logSpy.mockClear();
    const skippedWaits: Promise<unknown>[] = [];
    await worker.scheduled(
      { cron: "0 * * * *", scheduledTime: nineAm } as never,
      { DB: d1.db, BACKUPS: d1.bucket } as never,
      { waitUntil: (p: Promise<unknown>) => void skippedWaits.push(p) } as never,
    );
    await Promise.all(skippedWaits);
    expect(apnsCalls).toEqual([]);
    const skippedLogs = logSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(skippedLogs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          event: "reminders.skipped",
          worker: "offroast",
          reason: "apns_unconfigured",
        }),
      ]),
    );
  } finally {
    vi.unstubAllGlobals();
    logSpy.mockRestore();
  }
});

test("nightly notifies the operator when expired accounts are purged", async () => {
  await d1.reset();
  for (const { key } of (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects) await d1.bucket.delete(key);
  await d1.db.prepare("DELETE FROM users WHERE id > 1").run();

  const notifications: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === "https://api.day.app/push") {
      notifications.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      return new Response(null, { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${String(url)}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  try {
    const runNightly = async () => {
      const waits: Promise<unknown>[] = [];
      const scheduledTime = Date.now() + 101 * 86_400_000;
      await worker.scheduled(
        { cron: "0 8 * * *", scheduledTime } as never,
        {
          DB: d1.db,
          BACKUPS: d1.bucket,
          BARK_URL: "https://api.day.app/test-key",
          ORIGIN: "https://a.example",
        } as never,
        { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
      );
      await Promise.all(waits);
    };

    // Single purged account uses singular wording.
    await d1.db
      .prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (2, 'one@example.com', X'02', '', '', '2026-12-20')",
      )
      .run();
    await runNightly();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      title: "Accounts purged",
      body: "Removed 1 expired account after the 7-day grace period.",
      group: "accounts",
    });

    // Multiple purged accounts use plural wording.
    await d1.db.batch([
      d1.db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (3, 'two@example.com', X'03', '', '', '2026-12-20')",
      ),
      d1.db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (4, 'three@example.com', X'04', '', '', '2026-12-20')",
      ),
    ]);
    await runNightly();
    expect(notifications).toHaveLength(2);
    expect(notifications[1]).toMatchObject({
      title: "Accounts purged",
      body: "Removed 2 expired accounts after the 7-day grace period.",
      group: "accounts",
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

test("checkOffsite alerts both email and notifyOperator, ignores notifyOperator errors, and throws on email failure", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const runTwoNights = async (send: ReturnType<typeof vi.fn>) => {
    await d1.reset();
    const env = {
      DB: d1.db,
      BACKUPS: d1.bucket,
      EMAIL: { send },
      MAIL_FROM: "a@example.com",
      ORIGIN: "https://a.example",
      OFFSITE: "1",
      BARK_URL: "https://api.day.app/test-key",
    };
    const base = Date.now() + 200 * 86_400_000;
    for (const night of [0, 1]) {
      const waits: Promise<unknown>[] = [];
      await worker.scheduled(
        { cron: "0 8 * * *", scheduledTime: base + night * 86_400_000 } as never,
        env as never,
        { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
      );
      await Promise.all(waits);
    }
  };

  try {
    // 1. Both email and Bark succeed.
    const alerts: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url) === "https://api.day.app/push") {
          alerts.push(JSON.parse(init?.body as string) as Record<string, unknown>);
          return new Response(null, { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${String(url)}`);
      }),
    );
    const sendOk = vi.fn(async () => ({}));
    await runTwoNights(sendOk);
    expect(sendOk).toHaveBeenCalledOnce();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      title: "Off Roast's off-site backup needs attention",
      group: "backups",
      level: "timeSensitive",
      url: "https://dash.cloudflare.com/",
    });

    // 2. notifyOperator failure is ignored when email succeeds.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("unavailable", { status: 500 })),
    );
    const sendStillOk = vi.fn(async () => ({}));
    await runTwoNights(sendStillOk);
    expect(sendStillOk).toHaveBeenCalledOnce();

    // 3. Email failure still throws even when notifyOperator succeeds, and logs structured offsite.job_failed with jobId.
    errSpy.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200 })),
    );
    const sendFail = vi.fn(async () => {
      throw new Error("smtp down for owner@example.com");
    });
    await expect(runTwoNights(sendFail)).rejects.toThrow("smtp down for owner@example.com");
    const failEntries = errSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    const jobFailed = failEntries.find((entry) => entry.event === "offsite.job_failed");
    expect(jobFailed).toMatchObject({
      level: "error",
      event: "offsite.job_failed",
      worker: "offroast",
      jobId: expect.any(String),
      cron: "0 8 * * *",
      errorName: "Error",
      errorMessage: "smtp down for [address]",
    });
    const lastCheckFailed = failEntries.filter((entry) => entry.event === "offsite.check_failed").at(-1);
    expect(jobFailed?.jobId).toBe(lastCheckFailed?.jobId);
  } finally {
    vi.unstubAllGlobals();
    errSpy.mockRestore();
  }
});

test("reminders() logs structured error with jobId and redacts APNS_KEY before rethrowing on D1 failure", async () => {
  await d1.reset();
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const apnsSecret = "apns_literal_secret_987";
  const failingDb = new Proxy(d1.db, {
    get(target, prop) {
      if (prop === "prepare") {
        return () => ({
          bind: () => ({
            all: async () => {
              throw new Error(`D1 devices query failed with ${apnsSecret}`);
            },
          }),
        });
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  try {
    const waits: Promise<unknown>[] = [];
    await worker.scheduled(
      { cron: "0 * * * *", scheduledTime: Date.parse("2026-12-14T14:00:00Z") } as never,
      {
        DB: failingDb,
        BACKUPS: d1.bucket,
        APNS_KEY: apnsSecret,
        APNS_KEY_ID: "ABC123DEFG",
        APNS_TEAM_ID: "TEAM123456",
        APNS_TOPIC: "dev.offroast.app",
      } as never,
      { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
    );
    await expect(Promise.all(waits)).rejects.toThrow("D1 devices query failed");

    expect(errSpy).toHaveBeenCalledOnce();
    const raw = String(errSpy.mock.calls[0]?.[0]);
    expect(raw).not.toContain(apnsSecret);
    expect(JSON.parse(raw)).toMatchObject({
      level: "error",
      event: "reminders.failed",
      worker: "offroast",
      jobId: expect.any(String),
      cron: "0 * * * *",
      errorName: "Error",
      errorMessage: "D1 devices query failed with [redacted]",
    });
  } finally {
    errSpy.mockRestore();
  }
});

test("nightly runs all seven cleanup tasks and alerts the operator when writeBackup fails", async () => {
  await d1.reset();
  for (const { key } of (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects) await d1.bucket.delete(key);
  await d1.db.prepare("DELETE FROM users WHERE id > 1").run();
  await d1.db.prepare("UPDATE users SET email = 'owner@example.com' WHERE id = 1").run();
  await d1.db.batch([
    d1.db.prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (2, 'member@example.com', X'02', '', '', '2026-12-20')",
    ),
    d1.db.prepare(
      "INSERT INTO tombstones (user_id, tbl, row_key, deleted_at) VALUES (1, 'bags', '42', '2020-01-01T00:00:00.000Z')",
    ),
    d1.db.prepare(
      "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind) VALUES ('expired-sess', 1, 'email', '2020-01-01T00:00:00.000Z', '2020-01-02T00:00:00.000Z', 'cookie')",
    ),
    d1.db.prepare(
      "INSERT INTO security_events (user_id, kind, label, created_at) VALUES (1, 'signin_email', null, '2020-01-01T00:00:00.000Z')",
    ),
    d1.db.prepare(
      "INSERT INTO login_tokens (token_hash, email, purpose, created_at, expires_at) VALUES ('old-tok', 'member@example.com', 'signin', '2020-01-01T00:00:00.000Z', '2020-01-01T00:15:00.000Z')",
    ),
    d1.db.prepare("INSERT INTO usage_counters (key, value) VALUES ('write:1:2020-01-01T00', 5)"),
    d1.db.prepare(
      "INSERT INTO deleted_bags (bag_id, user_id, deleted_at, bag) VALUES (1, 1, '2020-01-01T00:00:00.000Z', '{\"name\":\"Secret Bag\"}')",
    ),
  ]);
  await d1.bucket.put(PURGED_PREFIX + "c".repeat(64), "2020-01-01");

  const failingBucket = new Proxy(d1.bucket, {
    get(target, prop) {
      if (prop === "put") {
        return async (key: string, value: unknown, options?: R2PutOptions) => {
          if (key.startsWith("nightly/")) throw new Error("R2 backup write failed");
          return target.put(key, value as never, options);
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const pushCalls: Record<string, unknown>[] = [];
  const fetchSpy = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.body) pushCalls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return new Response("{}", { status: 200 });
  });
  const send = vi.fn(async (_msg: { to: string; subject: string; text: string }) => ({}));
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchSpy);
  try {
    const waits: Promise<unknown>[] = [];
    const scheduledTime = Date.now() + 101 * 86_400_000;
    await worker.scheduled(
      { cron: "0 8 * * *", scheduledTime } as never,
      {
        DB: d1.db,
        BACKUPS: failingBucket,
        BARK_URL: "https://api.day.app/test-key",
        ORIGIN: "https://offroast.app",
        EMAIL: { send },
        MAIL_FROM: "hello@offroast.app",
      } as never,
      { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never,
    );
    const [nightlyResult] = await Promise.allSettled(waits);

    expect(nightlyResult.status).toBe("rejected");
    const msg = nightlyResult.status === "rejected" ? String((nightlyResult.reason as Error).message) : "";
    expect(msg).toContain("writeBackup");
    expect(msg).not.toContain("R2 backup write failed");

    // All 7 cleanup tasks still executed despite writeBackup failing.
    expect(await d1.db.prepare("SELECT count(*) AS n FROM tombstones").first<number>("n")).toBe(0);
    expect(await d1.db.prepare("SELECT count(*) AS n FROM sessions").first<number>("n")).toBe(0);
    expect(await d1.db.prepare("SELECT count(*) AS n FROM security_events").first<number>("n")).toBe(0);
    expect(await d1.db.prepare("SELECT count(*) AS n FROM login_tokens").first<number>("n")).toBe(0);
    expect(
      await d1.db
        .prepare("SELECT count(*) AS n FROM usage_counters WHERE key = 'write:1:2020-01-01T00'")
        .first<number>("n"),
    ).toBe(0);
    expect(await d1.db.prepare("SELECT count(*) AS n FROM deleted_bags").first<number>("n")).toBe(0);
    expect(await d1.db.prepare("SELECT id FROM users WHERE id = 2").first()).toBeNull();
    const ledgerKeys = (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects.map((o) => o.key);
    expect(ledgerKeys).toEqual([await purgedKey(new Uint8Array([2]))]);

    // Operator alert was sent via notifyOperator without personal data.
    const failurePush = pushCalls.find((p) => p.title === "Off Roast nightly maintenance failed");
    expect(failurePush).toBeDefined();
    expect(String(failurePush!.body)).toContain("writeBackup");
    expect(failurePush).toMatchObject({
      group: "maintenance",
      level: "timeSensitive",
      url: "https://dash.cloudflare.com/",
    });
    expect(JSON.stringify(failurePush)).not.toContain("member@example.com");
    expect(JSON.stringify(failurePush)).not.toContain("Secret Bag");

    // Owner email was also sent when EMAIL/MAIL_FROM are configured.
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "owner@example.com",
        subject: "Off Roast nightly maintenance failed",
      }),
    );
  } finally {
    vi.unstubAllGlobals();
    errSpy.mockRestore();
  }
});
