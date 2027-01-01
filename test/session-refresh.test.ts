import type { AstroCookies } from "astro";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type ApiEnv, handleApi } from "../src/lib/api/v1";
import { sha256 } from "../src/lib/auth/crypto";
import {
  createBearerSession,
  createSession,
  readBearerSession,
  readSession,
  SESSION_COOKIE,
} from "../src/lib/auth/sessions";
import { DAY, iso } from "../src/lib/auth/time";
import { OWNER_ID } from "../src/lib/auth/users";
import { dataContext } from "../src/lib/data-context";
import { localD1 } from "./helpers/d1";
import { withFakeDate } from "./helpers/timing";

const T0 = Date.parse("2026-12-10T12:00:00Z");

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  await d1.reset();
  await d1.db.batch([d1.db.prepare("DELETE FROM devices"), d1.db.prepare("DELETE FROM sessions")]);
});

function deferredGate<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeCookies(initial?: Record<string, string>) {
  const store = new Map<string, { value: string; options?: Record<string, unknown> }>();
  if (initial) {
    for (const [k, v] of Object.entries(initial)) store.set(k, { value: v });
  }
  const cookies = {
    get: (name: string) => {
      const entry = store.get(name);
      return entry ? { value: entry.value } : undefined;
    },
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      store.set(name, { value, options });
    },
    delete: (name: string) => {
      store.delete(name);
    },
  } as unknown as AstroCookies;
  return { cookies, store };
}

/** Wraps a D1Database so `UPDATE sessions` statements pause on `beforeRun` or fail with `failWith`. */
function gatedSessionUpdateDb(
  base: D1Database,
  options: { gate?: Promise<void>; failWith?: Error; onUpdateStarted?: () => void; onUpdateDone?: () => void },
): D1Database {
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop !== "prepare") return Reflect.get(target, prop, receiver);
      return (sql: string) => {
        const stmt = target.prepare(sql);
        if (!sql.trimStart().startsWith("UPDATE sessions")) return stmt;
        return new Proxy(stmt, {
          get(stmtTarget, stmtProp, stmtReceiver) {
            if (stmtProp === "bind") {
              return (...values: unknown[]) => {
                const bound = stmtTarget.bind(...values);
                return new Proxy(bound, {
                  get(boundTarget, boundProp, boundReceiver) {
                    if (boundProp !== "run") return Reflect.get(boundTarget, boundProp, boundReceiver);
                    return async () => {
                      options.onUpdateStarted?.();
                      if (options.gate) await options.gate;
                      if (options.failWith) throw options.failWith;
                      const result = await boundTarget.run();
                      options.onUpdateDone?.();
                      return result;
                    };
                  },
                });
              };
            }
            return Reflect.get(stmtTarget, stmtProp, stmtReceiver);
          },
        });
      };
    },
  });
}

function makeApiEnv(db: D1Database): ApiEnv {
  return {
    DB: db,
    BACKUPS: d1.bucket,
    EMAIL: { send: vi.fn() } as unknown as SendEmail,
    ORIGIN: "https://offroast.example",
    RP_ID: "localhost",
    SIGN_IN_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
    EMAIL_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
    VERIFY_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
    MAIL_FROM: "app@example.com",
    APPLE_APP_IDS: "TEAM.app",
  };
}

describe("session refresh deferral", () => {
  it("readSession returns immediately with renewed cookie when defer is provided, and updates D1 in background", async () => {
    const { cookies, store } = makeCookies();
    await createSession(d1.db, cookies, OWNER_ID, "passkey", "Browser", T0);
    const id = store.get(SESSION_COOKIE)!.value;
    const idHash = await sha256(id);

    const gate = deferredGate();
    let updateDone = false;
    const db = gatedSessionUpdateDb(d1.db, {
      gate: gate.promise,
      onUpdateDone: () => {
        updateDone = true;
      },
    });

    const deferred: Promise<unknown>[] = [];
    const now = T0 + 2 * DAY;
    const expectedExpiry = iso(now + 30 * DAY);

    const session = await readSession(db, cookies, false, now, (work) => deferred.push(work));

    expect(session).not.toBeNull();
    expect(session!.expiresAt).toBe(expectedExpiry);
    expect(store.get(SESSION_COOKIE)?.options?.expires).toEqual(new Date(expectedExpiry));
    expect(deferred).toHaveLength(1);
    expect(updateDone).toBe(false);

    // D1 still has the original expiry until the deferred write completes.
    const beforeRow = await d1.db
      .prepare("SELECT expires_at FROM sessions WHERE id_hash = ?")
      .bind(idHash)
      .first<{ expires_at: string }>();
    expect(beforeRow?.expires_at).toBe(iso(T0 + 30 * DAY));

    gate.resolve();
    await Promise.all(deferred);
    expect(updateDone).toBe(true);

    const afterRow = await d1.db
      .prepare("SELECT expires_at FROM sessions WHERE id_hash = ?")
      .bind(idHash)
      .first<{ expires_at: string }>();
    expect(afterRow?.expires_at).toBe(expectedExpiry);
  });

  it("readSession awaits the D1 UPDATE synchronously when defer is omitted", async () => {
    const { cookies } = makeCookies();
    await createSession(d1.db, cookies, OWNER_ID, "passkey", "Browser", T0);

    const gate = deferredGate();
    let updateStarted = false;
    let resolved = false;
    const db = gatedSessionUpdateDb(d1.db, {
      gate: gate.promise,
      onUpdateStarted: () => {
        updateStarted = true;
      },
    });

    const now = T0 + 2 * DAY;
    const pending = readSession(db, cookies, false, now).then((s) => {
      resolved = true;
      return s;
    });

    // Wait a tick so SELECT finishes and UPDATE starts.
    await vi.waitFor(() => expect(updateStarted).toBe(true));
    expect(resolved).toBe(false);

    gate.resolve();
    const session = await pending;
    expect(resolved).toBe(true);
    expect(session?.expiresAt).toBe(iso(now + 30 * DAY));
  });

  it("readBearerSession returns immediately when defer is provided and awaits synchronously when omitted", async () => {
    const { token } = await createBearerSession(d1.db, OWNER_ID, "passkey", "iPhone", T0);
    const req = new Request("https://offroast.example/api/v1/bags", {
      headers: { Authorization: `Bearer ${token}` },
    });

    // Deferred path
    const deferredGate1 = deferredGate();
    let deferredUpdateDone = false;
    const deferredDb = gatedSessionUpdateDb(d1.db, {
      gate: deferredGate1.promise,
      onUpdateDone: () => {
        deferredUpdateDone = true;
      },
    });
    const deferred: Promise<unknown>[] = [];
    const now1 = T0 + 2 * DAY;
    const session1 = await readBearerSession(deferredDb, req, now1, (work) => deferred.push(work));
    expect(session1?.expiresAt).toBe(iso(now1 + 90 * DAY));
    expect(deferred).toHaveLength(1);
    expect(deferredUpdateDone).toBe(false);

    deferredGate1.resolve();
    await Promise.all(deferred);
    expect(deferredUpdateDone).toBe(true);

    // Synchronous fallback path
    const syncGate = deferredGate();
    let syncUpdateStarted = false;
    let syncResolved = false;
    const syncDb = gatedSessionUpdateDb(d1.db, {
      gate: syncGate.promise,
      onUpdateStarted: () => {
        syncUpdateStarted = true;
      },
    });
    const now2 = T0 + 4 * DAY;
    const pending = readBearerSession(syncDb, req, now2).then((s) => {
      syncResolved = true;
      return s;
    });
    await vi.waitFor(() => expect(syncUpdateStarted).toBe(true));
    expect(syncResolved).toBe(false);

    syncGate.resolve();
    const session2 = await pending;
    expect(syncResolved).toBe(true);
    expect(session2?.expiresAt).toBe(iso(now2 + 90 * DAY));
  });

  it("out-of-order deferred UPDATEs never overwrite a newer expires_at in D1", async () => {
    const { token } = await createBearerSession(d1.db, OWNER_ID, "passkey", "iPhone", T0);
    const idHash = await sha256(token);
    const req = new Request("https://offroast.example/api/v1/bags", {
      headers: { Authorization: `Bearer ${token}` },
    });

    const olderGate = deferredGate();
    const newerGate = deferredGate();
    const olderDeferred: Promise<unknown>[] = [];
    const newerDeferred: Promise<unknown>[] = [];

    const olderNow = T0 + 2 * DAY;
    const newerNow = T0 + 3 * DAY;

    // Both requests read the same stale row and schedule deferred UPDATEs.
    await readBearerSession(gatedSessionUpdateDb(d1.db, { gate: olderGate.promise }), req, olderNow, (work) =>
      olderDeferred.push(work),
    );
    await readBearerSession(gatedSessionUpdateDb(d1.db, { gate: newerGate.promise }), req, newerNow, (work) =>
      newerDeferred.push(work),
    );

    // Newer write lands first, then older write lands out of order.
    newerGate.resolve();
    await Promise.all(newerDeferred);
    olderGate.resolve();
    await Promise.all(olderDeferred);

    const row = await d1.db
      .prepare("SELECT expires_at FROM sessions WHERE id_hash = ?")
      .bind(idHash)
      .first<{ expires_at: string }>();
    expect(row?.expires_at).toBe(iso(newerNow + 90 * DAY));
  });

  it("handleApi returns HTTP 200 with extended expires_at while deferred D1 UPDATE is pending", async () => {
    const { token } = await createBearerSession(d1.db, OWNER_ID, "passkey", "iPhone", T0);
    const idHash = await sha256(token);

    const gate = deferredGate();
    let updateDone = false;
    const db = gatedSessionUpdateDb(d1.db, {
      gate: gate.promise,
      onUpdateDone: () => {
        updateDone = true;
      },
    });
    const apiEnv = makeApiEnv(db);
    const deferred: Promise<unknown>[] = [];
    const now = T0 + 2 * DAY;
    const expectedExpiry = iso(now + 90 * DAY);

    await withFakeDate(now, async () => {
      const res = await handleApi(
        new Request("https://offroast.example/api/v1/auth/session", {
          headers: { Authorization: `Bearer ${token}` },
        }),
        apiEnv,
        (userId, tz) => dataContext(apiEnv, userId, tz),
        (work) => deferred.push(work),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        method: "passkey",
        expires_at: expectedExpiry,
      });
      expect(deferred).toHaveLength(1);
      expect(updateDone).toBe(false);
    });

    gate.resolve();
    await Promise.all(deferred);
    expect(updateDone).toBe(true);

    const row = await d1.db
      .prepare("SELECT expires_at FROM sessions WHERE id_hash = ?")
      .bind(idHash)
      .first<{ expires_at: string }>();
    expect(row?.expires_at).toBe(expectedExpiry);
  });

  it("handleApi succeeds with HTTP 200 and logs a structured warning when the deferred D1 UPDATE fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { token } = await createBearerSession(d1.db, OWNER_ID, "passkey", "iPhone", T0);

    const gate = deferredGate();
    const db = gatedSessionUpdateDb(d1.db, {
      gate: gate.promise,
      failWith: Object.assign(new Error("D1_ERROR: SQLITE_BUSY"), { code: "D1_ERROR" }),
    });
    const apiEnv = makeApiEnv(db);
    const deferred: Promise<unknown>[] = [];
    const now = T0 + 2 * DAY;

    try {
      await withFakeDate(now, async () => {
        const res = await handleApi(
          new Request("https://offroast.example/api/v1/auth/session", {
            headers: { Authorization: `Bearer ${token}` },
          }),
          apiEnv,
          (userId, tz) => dataContext(apiEnv, userId, tz),
          (work) => deferred.push(work),
        );

        expect(res.status).toBe(200);
        expect(deferred).toHaveLength(1);
      });

      gate.resolve();
      await expect(deferred[0]).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalledOnce();
      const entry = JSON.parse(String(warnSpy.mock.calls[0][0])) as Record<string, unknown>;
      expect(entry).toMatchObject({
        level: "warn",
        event: "auth.session_refresh_failed",
        kind: "bearer",
        errorName: "Error",
        errorCode: "D1_ERROR",
        errorMessage: "D1_ERROR: SQLITE_BUSY",
      });
    } finally {
      warnSpy.mockRestore();
    }
  });
});
