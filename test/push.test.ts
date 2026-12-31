import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appleAppSiteAssociation } from "../src/lib/apple-app-site-association";
import { createBearerSession } from "../src/lib/auth/sessions";
import { sha256 } from "../src/lib/auth/crypto";
import { createBag, freezeBag, getBag, listBags, loadCollection, updateBagForAction } from "../src/lib/db/bags";
import { setRestEnabled } from "../src/lib/db/rest";
import { getSettings } from "../src/lib/db/stats";
import { LIMITS } from "../src/lib/limits";
import {
  apnsConfig,
  DEFAULT_APNS_TIMEOUT_MS,
  providerToken,
  resetProviderTokenCache,
  sendAlert,
  type ApnsConfig,
} from "../src/lib/push/apns";
import {
  plannedAlerts,
  planReminders,
  sendRestReminders,
  SUMMARY_AFTER,
  type Reminder,
} from "../src/lib/push/reminders";
import { isHeif } from "../src/lib/scrape-image";
import { addDays, resetDateTimeFormatCaches } from "../src/shared/dates";
import { bagCreate } from "../src/shared/schemas";
import { createConcurrencyBarrier } from "./helpers/timing";
import { localD1 } from "./helpers/d1";
import { OWNER_ID } from "../src/lib/auth/users";

const TODAY = "2026-12-14";
const NINE_AM = Date.parse("2026-12-14T09:00:00-05:00");
let config: ApnsConfig;
let publicKey: CryptoKey;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----`;
  config = { key: pem, keyId: "ABC123DEFG", teamId: "TEAM123456", topic: "dev.offroast.app" };
  publicKey = pair.publicKey;
});
beforeEach(() => resetProviderTokenCache());

const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

describe("APNs", () => {
  it("needs all four settings", () => {
    expect(apnsConfig({ APNS_KEY: "k", APNS_KEY_ID: "i", APNS_TEAM_ID: "t" })).toBeNull();
    expect(apnsConfig({ APNS_KEY: "k", APNS_KEY_ID: "i", APNS_TEAM_ID: "t", APNS_TOPIC: "b" })).toEqual({
      key: "k",
      keyId: "i",
      teamId: "t",
      topic: "b",
    });
  });

  it("signs an ES256 provider token Apple can verify, and reuses it", async () => {
    const jwt = await providerToken(config, 1_700_000_000_000);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(new TextDecoder().decode(fromB64url(header)))).toEqual({ alg: "ES256", kid: "ABC123DEFG" });
    expect(JSON.parse(new TextDecoder().decode(fromB64url(claims)))).toEqual({ iss: "TEAM123456", iat: 1_700_000_000 });
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      fromB64url(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    );
    expect(ok).toBe(true);
    expect(await providerToken(config, 1_700_000_000_000 + 10 * 60_000)).toBe(jwt);
    expect(await providerToken(config, 1_700_000_000_000 + 55 * 60_000)).not.toBe(jwt);
  });

  it("posts the alert to the device's environment and spots dead tokens", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 200 }));
    const res = await sendAlert(
      config,
      { token: "aa", environment: "sandbox" },
      { title: "T", body: "B", data: { bag_id: 4 }, collapseId: "c" },
      fetcher,
    );
    expect(res).toEqual({ ok: true });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.sandbox.push.apple.com/3/device/aa");
    const headers = init.headers as Record<string, string>;
    expect(headers["apns-topic"]).toBe("dev.offroast.app");
    expect(headers["apns-collapse-id"]).toBe("c");
    expect(JSON.parse(init.body as string)).toEqual({
      aps: { alert: { title: "T", body: "B" }, sound: "default" },
      bag_id: 4,
    });

    const gone = vi.fn(async () => Response.json({ reason: "Unregistered" }, { status: 410 }));
    expect(
      await sendAlert(config, { token: "aa", environment: "production" }, { title: "T", body: "B" }, gone),
    ).toMatchObject({ ok: false, unregistered: true });
    const throttled = vi.fn(async () => Response.json({ reason: "TooManyRequests" }, { status: 429 }));
    expect(
      await sendAlert(config, { token: "aa", environment: "production" }, { title: "T", body: "B" }, throttled),
    ).toMatchObject({ ok: false, unregistered: false });
  });

  it("coalesces concurrent cold-start providerToken calls and clears in-flight state on error or reset", async () => {
    const importSpy = vi.spyOn(crypto.subtle, "importKey");
    const signSpy = vi.spyOn(crypto.subtle, "sign");
    try {
      const ts = 1_700_000_000_000;
      const tokens = await Promise.all([
        providerToken(config, ts),
        providerToken(config, ts),
        providerToken(config, ts),
        providerToken(config, ts),
      ]);
      expect(new Set(tokens).size).toBe(1);
      expect(importSpy).toHaveBeenCalledTimes(1);
      expect(signSpy).toHaveBeenCalledTimes(1);

      // Error clears in-flight promise so subsequent valid calls succeed.
      resetProviderTokenCache();
      await expect(providerToken({ ...config, key: "not-valid-pem" }, ts)).rejects.toThrow();
      const recovered = await providerToken(config, ts);
      expect(recovered.split(".")).toHaveLength(3);

      // Reset clears cached and in-flight state so a fresh token is signed.
      resetProviderTokenCache();
      const fresh = await providerToken(config, ts + 1000);
      expect(fresh).not.toBe(recovered);
    } finally {
      importSpy.mockRestore();
      signSpy.mockRestore();
    }
  });

  it("passes an AbortSignal timeout to fetcher and aborts stalled requests", async () => {
    const fast = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(null, { status: 200 });
    });
    expect(DEFAULT_APNS_TIMEOUT_MS).toBeGreaterThan(0);
    await sendAlert(
      config,
      { token: "aa", environment: "production" },
      { title: "T", body: "B" },
      fast as unknown as typeof fetch,
    );

    const stalled = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
        }),
    );
    await expect(
      sendAlert(
        config,
        { token: "aa", environment: "production" },
        { title: "T", body: "B" },
        stalled as unknown as typeof fetch,
        25,
      ),
    ).rejects.toThrow();
  });

  it("cancels res.body on 200 OK responses before returning", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("ok"));
      },
      cancel() {
        cancelled = true;
      },
    });
    const cancelSpy = vi.spyOn(stream, "cancel");
    const fetcher = vi.fn(async () => new Response(stream, { status: 200 }));
    const res = await sendAlert(
      config,
      { token: "aa", environment: "production" },
      { title: "T", body: "B" },
      fetcher as unknown as typeof fetch,
    );
    expect(res).toEqual({ ok: true });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(cancelled).toBe(true);
  });

  it("invalidates cached JWT and retries once on 403 ExpiredProviderToken or InvalidProviderToken", async () => {
    for (const reason of ["ExpiredProviderToken", "InvalidProviderToken"] as const) {
      resetProviderTokenCache();
      const stale = await providerToken(config);
      const authHeaders: string[] = [];
      let calls = 0;
      const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
        calls++;
        authHeaders.push((init?.headers as Record<string, string> | undefined)?.authorization ?? "");
        if (calls === 1) return Response.json({ reason }, { status: 403 });
        return new Response(null, { status: 200 });
      });

      const res = await sendAlert(
        config,
        { token: "aa", environment: "production" },
        { title: "T", body: "B" },
        fetcher as unknown as typeof fetch,
      );
      expect(res).toEqual({ ok: true });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(authHeaders[0]).toBe(`bearer ${stale}`);
      expect(authHeaders[1]).not.toBe(`bearer ${stale}`);
      // Fresh token is now cached for subsequent requests.
      expect(`bearer ${await providerToken(config)}`).toBe(authHeaders[1]);
    }

    // Caps retries at 1 when the retry also returns 403 ExpiredProviderToken.
    resetProviderTokenCache();
    const alwaysExpired = vi.fn(async () => Response.json({ reason: "ExpiredProviderToken" }, { status: 403 }));
    const failed = await sendAlert(
      config,
      { token: "aa", environment: "production" },
      { title: "T", body: "B" },
      alwaysExpired as unknown as typeof fetch,
    );
    expect(failed).toEqual({ ok: false, status: 403, reason: "ExpiredProviderToken", unregistered: false });
    expect(alwaysExpired).toHaveBeenCalledTimes(2);

    // Non-token-refresh 403 reasons do not retry.
    resetProviderTokenCache();
    const other403 = vi.fn(async () => Response.json({ reason: "BadCertificate" }, { status: 403 }));
    const rejected = await sendAlert(
      config,
      { token: "aa", environment: "production" },
      { title: "T", body: "B" },
      other403 as unknown as typeof fetch,
    );
    expect(rejected).toEqual({ ok: false, status: 403, reason: "BadCertificate", unregistered: false });
    expect(other403).toHaveBeenCalledTimes(1);
  });
});

describe("planning rest reminders", () => {
  const window = { ready: 30, peak_start: 40, peak_end: 60, source: "level" as const };
  const bag = (id: number, state: string, stage: string, alert: string | null) =>
    ({
      id,
      name: `Bag ${id}`,
      state,
      days_rested: 45,
      roaster: { name: "Shoebox" },
      rest: { window, stage, alert },
    }) as never;

  it("picks one reminder per bag and skips ones already sent", () => {
    const plan = planReminders(
      [
        bag(1, "sealed", "ready", null),
        bag(2, "sealed", "peak", "freeze"),
        bag(3, "open", "fading", "fading"),
        bag(4, "frozen", "peak", null),
        bag(5, "open", "ready", null),
      ],
      new Set(["3:fading"]),
    );
    expect(plan.map((r) => [r.bag_id, r.kind])).toEqual([
      [1, "ready"],
      [2, "freeze"],
    ]);
    expect(plan[0].title).toBe("Ready: Shoebox Bag 1");
  });

  it("uses composed titles for nameless bags and avoids duplicating roaster fallback", () => {
    const nameless = {
      id: 10,
      name: "",
      state: "sealed",
      days_rested: 45,
      roaster: { name: "Shoebox" },
      origin: { name: "Kenya" },
      processing: [{ name: "Washed" }],
      varietals: [{ name: "SL28" }],
      rest: { window, stage: "ready", alert: null },
    } as never;
    const roasterOnly = {
      id: 11,
      name: "",
      state: "sealed",
      days_rested: 45,
      roaster: { name: "Shoebox" },
      origin: null,
      processing: [],
      varietals: [],
      rest: { window, stage: "ready", alert: null },
    } as never;
    const plan = planReminders([nameless, roasterOnly], new Set(), false);
    expect(plan.map((r) => r.title)).toEqual(["Ready: Shoebox Washed Kenya SL28", "Ready: Shoebox"]);
  });

  it("rolls a busy day into one summary", () => {
    const many: Reminder[] = Array.from({ length: SUMMARY_AFTER + 1 }, (_, i) => ({
      bag_id: i,
      kind: "ready",
      title: `t${i}`,
      body: "b",
    }));
    expect(plannedAlerts(many)).toHaveLength(1);
    expect(plannedAlerts(many.slice(0, SUMMARY_AFTER))).toHaveLength(SUMMARY_AFTER);
  });
});

describe("sending rest reminders", () => {
  let d1: Awaited<ReturnType<typeof localD1>>;
  beforeAll(async () => {
    d1 = await localD1();
  }, 60_000);
  afterAll(() => d1?.dispose());

  it("pushes once per bag to signed-in devices and forgets dead tokens", async () => {
    const db = d1.db;
    await d1.reset();
    await setRestEnabled(db, OWNER_ID, true);
    const { today: _t, ...input } = bagCreate.parse({
      name: "Lot 9",
      roast_level: "light",
      rest_days: 10,
      roast_date: addDays(TODAY, -10),
    });
    const created = await createBag(db, OWNER_ID, input, TODAY);
    expect((await getBag(db, OWNER_ID, created.id, TODAY)).rest?.stage).toBe("ready");

    const { token } = await createBearerSession(db, OWNER_ID, "passkey", null);
    const now = new Date().toISOString();
    const hash = await sha256(token);
    await db.batch(
      ["aa", "bb"].map((t) =>
        db
          .prepare(
            "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
          )
          .bind(t.repeat(32), hash, now, now),
      ),
    );

    const fetcher = vi.fn(async (url: string) =>
      url.includes("bbbb") ? Response.json({ reason: "BadDeviceToken" }, { status: 400 }) : new Response(null),
    );
    const first = await sendRestReminders(db, config, NINE_AM, fetcher as unknown as typeof fetch);
    expect(first).toEqual({
      devices: 2,
      reminders: 1,
      delivered: 1,
      invalidTimeZones: 0,
      failedUsers: 0,
      failedDeliveries: 0,
      unregisteredDevices: 1,
      persistFailures: 0,
    });
    expect(
      (await db.prepare("SELECT token FROM devices").all<{ token: string }>()).results.map((r) => r.token),
    ).toEqual(["aa".repeat(32)]);

    const again = await sendRestReminders(db, config, NINE_AM, fetcher as unknown as typeof fetch);
    expect(again.reminders).toBe(0);
  });
  it("records only the reminders that reached a device, so failed ones go out again", async () => {
    const db = d1.db;
    await d1.reset();
    await setRestEnabled(db, OWNER_ID, true);
    await db.prepare("DELETE FROM devices").run();
    const ids: number[] = [];
    for (const name of ["Lot 1", "Lot 2"]) {
      const { today: _t, ...input } = bagCreate.parse({
        name,
        roast_level: "light",
        rest_days: 10,
        roast_date: addDays(TODAY, -10),
      });
      ids.push((await createBag(db, OWNER_ID, input, TODAY)).id);
    }
    const { token } = await createBearerSession(db, OWNER_ID, "passkey", null);
    const now = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
      )
      .bind("cc".repeat(32), await sha256(token), now, now)
      .run();

    const failSecond = vi.fn(async (_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>)["apns-collapse-id"] === `rest-${ids[1]}`
        ? new Response(null, { status: 500 })
        : new Response(null),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendRestReminders(db, config, NINE_AM, failSecond as unknown as typeof fetch)).toMatchObject({
      reminders: 2,
      delivered: 1,
    });
    const sent = await db.prepare("SELECT bag_id FROM notifications_sent").all<{ bag_id: number }>();
    expect(sent.results.map((r) => r.bag_id)).toEqual([ids[0]]);

    const retry = await sendRestReminders(
      db,
      config,
      NINE_AM,
      vi.fn(async () => new Response(null)) as unknown as typeof fetch,
    );
    expect(retry).toMatchObject({ reminders: 1, delivered: 1 });
    vi.restoreAllMocks();
  });

  it("reminds each user about their own bags, at 9 AM where they are", async () => {
    const db = d1.db;
    await d1.reset();
    const other = 2;
    await db.batch([
      db.prepare("DELETE FROM devices"),
      db
        .prepare(
          "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (?, 'b@example.com', X'02', 'Asia/Tokyo', '', '')",
        )
        .bind(other),
    ]);
    const now = new Date().toISOString();
    for (const [userId, name, token] of [
      [OWNER_ID, "Mine", "aa"],
      [other, "Theirs", "bb"],
    ] as const) {
      await setRestEnabled(db, userId, true);
      const { today: _t, ...input } = bagCreate.parse({
        name,
        roast_level: "light",
        rest_days: 10,
        roast_date: addDays(TODAY, -10),
      });
      await createBag(db, userId, input, TODAY);
      const session = await createBearerSession(db, userId, "passkey", null);
      await db
        .prepare(
          "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
        )
        .bind(token.repeat(32), await sha256(session.token), now, now)
        .run();
    }
    const sent = async (at: string) => {
      const out: string[] = [];
      await sendRestReminders(db, config, Date.parse(at), (async (url: string, init: RequestInit) => {
        out.push(`${url.slice(-2)} ${JSON.parse(init.body as string).aps.alert.title}`);
        return new Response(null);
      }) as unknown as typeof fetch);
      return out;
    };
    expect(await sent("2026-12-14T09:00:00+09:00")).toEqual(["bb Ready: Theirs"]);
    expect(await sent("2026-12-14T12:00:00Z")).toEqual([]);
    expect(await sent("2026-12-14T09:00:00-05:00")).toEqual(["aa Ready: Mine"]);
  });

  it("skips rows with invalid or empty time zones without aborting reminders for valid users", async () => {
    const db = d1.db;
    await d1.reset();
    await db.batch([
      db.prepare("DELETE FROM devices"),
      db.prepare("DELETE FROM users WHERE id != ?").bind(OWNER_ID),
      db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (2, 'bad@example.com', X'02', 'Mars/Olympus_Mons', '', '')",
      ),
      db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (3, 'empty@example.com', X'03', '', '', '')",
      ),
    ]);
    const now = new Date().toISOString();
    for (const [userId, name, token] of [
      [OWNER_ID, "Valid Lot", "aa"],
      [2, "Bad Zone Lot", "bb"],
      [3, "Empty Zone Lot", "cc"],
    ] as const) {
      await setRestEnabled(db, userId, true);
      const { today: _t, ...input } = bagCreate.parse({
        name,
        roast_level: "light",
        rest_days: 10,
        roast_date: addDays(TODAY, -10),
      });
      await createBag(db, userId, input, TODAY);
      const session = await createBearerSession(db, userId, "passkey", null);
      await db
        .prepare(
          "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
        )
        .bind(token.repeat(32), await sha256(session.token), now, now)
        .run();
    }

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const sentTitles: string[] = [];
    try {
      const totals = await sendRestReminders(db, config, NINE_AM, (async (_url: string, init: RequestInit) => {
        sentTitles.push(JSON.parse(init.body as string).aps.alert.title);
        return new Response(null);
      }) as unknown as typeof fetch);

      expect(totals).toEqual({
        devices: 1,
        reminders: 1,
        delivered: 1,
        invalidTimeZones: 2,
        failedUsers: 0,
        failedDeliveries: 0,
        unregisteredDevices: 0,
        persistFailures: 0,
      });
      expect(sentTitles).toEqual(["Ready: Valid Lot"]);
      const entries = errSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            level: "error",
            event: "invalid_time_zone_for_rest_reminders",
            timeZone: "Mars/Olympus_Mons",
          }),
          expect.objectContaining({
            level: "error",
            event: "invalid_time_zone_for_rest_reminders",
            timeZone: "",
          }),
        ]),
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  it("filters loadCollection('active') to sealed and open bags and skips duplicate getSettings in reminders", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await setRestEnabled(db, OWNER_ID, true);
    await db
      .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'coffee_name_enabled', '0')")
      .bind(OWNER_ID)
      .run();

    const mk = (overrides: Record<string, unknown>) => {
      const { today: _t, ...input } = bagCreate.parse({
        roast_level: "light",
        rest_days: 10,
        roast_date: addDays(TODAY, -10),
        ...overrides,
      });
      return input;
    };
    const sealed = await createBag(db, OWNER_ID, mk({ name: "Sealed Lot", origin: "Kenya", state: "sealed" }), TODAY);
    const open = await createBag(db, OWNER_ID, mk({ name: "Open Lot", origin: "Ethiopia", state: "open" }), TODAY);
    const frozen = await createBag(
      db,
      OWNER_ID,
      mk({ name: "Frozen Lot", origin: "Colombia", state: "sealed" }),
      TODAY,
    );
    await freezeBag(db, OWNER_ID, frozen.id, TODAY);
    const empty = await createBag(db, OWNER_ID, mk({ name: "Empty Lot", origin: "Peru", state: "open" }), TODAY);
    await updateBagForAction(db, OWNER_ID, { id: empty.id, state: "empty" }, TODAY);

    const active = await loadCollection(db, OWNER_ID, TODAY, "active");
    expect(active.bags.map((b) => b.id).sort((a, b) => a - b)).toEqual([sealed.id, open.id].sort((a, b) => a - b));
    expect(active.settings.coffee_name_enabled).toBe(false);

    const session = await createBearerSession(db, OWNER_ID, "passkey", null);
    const now = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
      )
      .bind("aa".repeat(32), await sha256(session.token), now, now)
      .run();

    const sqlLog: string[] = [];
    const trackedDb = new Proxy(db, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            sqlLog.push(sql);
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const titles: string[] = [];
    const res = await sendRestReminders(trackedDb, config, NINE_AM, (async (_url: string, init: RequestInit) => {
      titles.push(JSON.parse(init.body as string).aps.alert.title);
      return new Response(null);
    }) as unknown as typeof fetch);
    expect(res).toEqual({
      devices: 1,
      reminders: 1,
      delivered: 1,
      invalidTimeZones: 0,
      failedUsers: 0,
      failedDeliveries: 0,
      unregisteredDevices: 0,
      persistFailures: 0,
    });
    // coffee_name_enabled = false came from loadCollection settings, so title uses origin ("Kenya") instead of "Sealed Lot".
    expect(titles).toEqual(["Ready: Kenya"]);
    // Active-only SQL filter is applied and settings is queried only once (inside loadCollection, no duplicate getSettings).
    expect(sqlLog.some((s) => s.includes("b.state IN ('sealed', 'open')"))).toBe(true);
    expect(sqlLog.filter((s) => s.includes("FROM settings WHERE user_id = ?"))).toHaveLength(1);
  });

  it("bounds concurrency across users and devices, stops on unregistered devices, isolates stalls, and batches deletes", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await db.prepare("DELETE FROM users WHERE id != ?").bind(OWNER_ID).run();

    const userIds = [OWNER_ID, 2, 3, 4, 5, 6];
    const now = new Date().toISOString();
    await db.batch(
      userIds
        .slice(1)
        .map((id) =>
          db
            .prepare(
              "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (?, ?, ?, 'America/New_York', '', '')",
            )
            .bind(id, `u${id}@example.com`, new Uint8Array([id])),
        ),
    );
    const roastDate = addDays(TODAY, -10);
    const setupStmts: D1PreparedStatement[] = [];
    for (const userId of userIds) {
      setupStmts.push(
        db
          .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'rest_enabled', '1')")
          .bind(userId),
      );
      for (const n of [1, 2]) {
        setupStmts.push(
          db
            .prepare(
              "INSERT INTO bags (user_id, name, state, amount_g, roast_date, roast_level, rest_days) VALUES (?, ?, 'sealed', 250, ?, 'light', 10)",
            )
            .bind(userId, `U${userId} Bag ${n}`, roastDate),
        );
      }
      const session = await createBearerSession(db, userId, "passkey", null);
      const hash = await sha256(session.token);
      for (const d of ["a", "b"]) {
        setupStmts.push(
          db
            .prepare(
              "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
            )
            .bind(`${d}${userId}`.padEnd(64, "0"), hash, now, now),
        );
      }
    }
    await db.batch(setupStmts);

    let inFlight = 0;
    let maxInFlight = 0;
    const callsByToken = new Map<string, number>();
    const deadTokens = new Set([`a2`.padEnd(64, "0"), `a3`.padEnd(64, "0"), `b4`.padEnd(64, "0")]);
    const stalledToken = `a1`.padEnd(64, "0");

    const sqlLog: string[] = [];
    const trackedDb = new Proxy(db, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            sqlLog.push(sql);
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const barrier = createConcurrencyBarrier(2);
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        const token = url.slice(url.lastIndexOf("/") + 1);
        callsByToken.set(token, (callsByToken.get(token) ?? 0) + 1);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          if (token === stalledToken) {
            barrier.enter();
            try {
              return await new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
              });
            } finally {
              barrier.leave();
            }
          }
          await barrier.wait();
          if (deadTokens.has(token)) return Response.json({ reason: "Unregistered" }, { status: 410 });
          return new Response(null, { status: 200 });
        } finally {
          inFlight--;
        }
      });

      const res = await sendRestReminders(trackedDb, config, NINE_AM, fetcher as unknown as typeof fetch, {
        userConcurrency: 3,
        apnsConcurrency: 4,
        timeoutMs: 40,
      });

      expect(res.devices).toBe(12);
      expect(res.reminders).toBe(12);
      // 12 devices total: 1 stalled (0 delivered), 3 dead (0 delivered), 8 healthy * 2 alerts = 16 delivered.
      expect(res.delivered).toBe(16);
      // Concurrency was actually used and never exceeded apnsConcurrency.
      expect(maxInFlight).toBeGreaterThan(1);
      expect(maxInFlight).toBeLessThanOrEqual(4);
      // Each dead device stopped after its first alert instead of receiving the second alert.
      for (const tok of deadTokens) expect(callsByToken.get(tok)).toBe(1);
      // Dead tokens were deleted with one DELETE ... IN (...) per user, never one statement per token.
      const deleteSqls = sqlLog.filter((s) => s.startsWith("DELETE FROM devices"));
      expect(deleteSqls.length).toBeGreaterThan(0);
      expect(deleteSqls.length).toBeLessThanOrEqual(deadTokens.size);
      for (const sql of deleteSqls) expect(sql.startsWith("DELETE FROM devices WHERE token IN (")).toBe(true);
      const remaining = (await db.prepare("SELECT token FROM devices").all<{ token: string }>()).results.map(
        (r) => r.token,
      );
      for (const tok of deadTokens) expect(remaining).not.toContain(tok);
      expect(remaining).toHaveLength(9);
      // User 1's other healthy device (b1) delivered both reminders even though a1 stalled.
      const sentRows = await db
        .prepare("SELECT user_id, bag_id FROM notifications_sent")
        .all<{ user_id: number; bag_id: number }>();
      expect(sentRows.results).toHaveLength(12);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("keeps stalled-only-device reminders unsent for retry and isolates per-user failures", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await db.prepare("DELETE FROM users WHERE id != ?").bind(OWNER_ID).run();

    const now = new Date().toISOString();
    const roastDate = addDays(TODAY, -10);
    await db.batch([
      db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (2, 'u2@example.com', X'02', 'America/New_York', '', '')",
      ),
      db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (3, 'u3@example.com', X'03', 'America/New_York', '', '')",
      ),
    ]);
    const setup: D1PreparedStatement[] = [];
    for (const userId of [OWNER_ID, 2, 3]) {
      setup.push(
        db
          .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'rest_enabled', '1')")
          .bind(userId),
        db
          .prepare(
            "INSERT INTO bags (user_id, name, state, amount_g, roast_date, roast_level, rest_days) VALUES (?, ?, 'sealed', 250, ?, 'light', 10)",
          )
          .bind(userId, `Lot ${userId}`, roastDate),
      );
      const session = await createBearerSession(db, userId, "passkey", null);
      setup.push(
        db
          .prepare(
            "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
          )
          .bind(`d${userId}`.padEnd(64, "a"), await sha256(session.token), now, now),
      );
    }
    await db.batch(setup);

    // Fail D1 lookup for user 2; stall APNs for user 1; succeed for user 3.
    const failingDb = new Proxy(db, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            const stmt = target.prepare(sql);
            if (!sql.includes("FROM notifications_sent WHERE user_id = ?")) return stmt;
            return new Proxy(stmt, {
              get(sTarget, sProp) {
                if (sProp === "bind") {
                  return (...vals: unknown[]) => {
                    const bound = sTarget.bind(...vals);
                    if (vals[0] === 2) {
                      return new Proxy(bound, {
                        get(bTarget, bProp) {
                          if (bProp === "all") return () => Promise.reject(new Error("simulated D1 error"));
                          const v = Reflect.get(bTarget, bProp);
                          return typeof v === "function" ? v.bind(bTarget) : v;
                        },
                      });
                    }
                    return bound;
                  };
                }
                const v = Reflect.get(sTarget, sProp);
                return typeof v === "function" ? v.bind(sTarget) : v;
              },
            });
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const stalledToken = "d1".padEnd(64, "a");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith(`/${stalledToken}`)) {
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
          });
        }
        return new Response(null, { status: 200 });
      });

      const res = await sendRestReminders(failingDb, config, NINE_AM, fetcher as unknown as typeof fetch, {
        timeoutMs: 30,
      });
      expect(res).toEqual({
        devices: 3,
        reminders: 2,
        delivered: 1,
        invalidTimeZones: 0,
        failedUsers: 1,
        failedDeliveries: 1,
        unregisteredDevices: 0,
        persistFailures: 0,
      });
      // Only user 3's reminder was recorded; user 1's stalled reminder stays unsent for retry.
      const sent = (await db.prepare("SELECT user_id FROM notifications_sent").all<{ user_id: number }>()).results.map(
        (r) => r.user_id,
      );
      expect(sent).toEqual([3]);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("skips invalid time zones without blocking other users and counts invalidTimeZones", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await db.prepare("DELETE FROM users WHERE id != ?").bind(OWNER_ID).run();

    const now = new Date().toISOString();
    const roastDate = addDays(TODAY, -10);
    const badToken = "bad0".repeat(16);
    const goodToken = "good".repeat(16);
    await db
      .prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (2, 'bad-tz@example.com', X'02', 'Mars/Olympus_Mons', '', '')",
      )
      .run();
    const setup: D1PreparedStatement[] = [];
    for (const [userId, name, tok] of [
      [OWNER_ID, "Valid Lot", goodToken],
      [2, "Bad TZ Lot", badToken],
    ] as const) {
      setup.push(
        db
          .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'rest_enabled', '1')")
          .bind(userId),
        db
          .prepare(
            "INSERT INTO bags (user_id, name, state, amount_g, roast_date, roast_level, rest_days) VALUES (?, ?, 'sealed', 250, ?, 'light', 10)",
          )
          .bind(userId, name, roastDate),
      );
      const session = await createBearerSession(db, userId, "passkey", null);
      setup.push(
        db
          .prepare(
            "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
          )
          .bind(tok, await sha256(session.token), now, now),
      );
    }
    await db.batch(setup);

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const sentUrls: string[] = [];
      const fetcher = vi.fn(async (url: string) => {
        sentUrls.push(url);
        return new Response(null, { status: 200 });
      });

      const res = await sendRestReminders(db, config, NINE_AM, fetcher as unknown as typeof fetch);
      expect(res).toEqual({
        devices: 1,
        reminders: 1,
        delivered: 1,
        invalidTimeZones: 1,
        failedUsers: 0,
        failedDeliveries: 0,
        unregisteredDevices: 0,
        persistFailures: 0,
      });
      expect(sentUrls).toEqual([`https://api.push.apple.com/3/device/${goodToken}`]);
      const logged = JSON.stringify(errSpy.mock.calls);
      expect(logged).toContain("Mars/Olympus_Mons");
      expect(logged).not.toContain(badToken);
      expect(logged).not.toContain("bad-tz@example.com");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("retries transient db.batch failures and persists notifications_sent and dead device deletes", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await setRestEnabled(db, OWNER_ID, true);
    const { today: _t, ...input } = bagCreate.parse({
      name: "Retry Lot",
      roast_level: "light",
      rest_days: 10,
      roast_date: addDays(TODAY, -10),
    });
    const bag = await createBag(db, OWNER_ID, input, TODAY);

    const { token } = await createBearerSession(db, OWNER_ID, "passkey", null);
    const now = new Date().toISOString();
    const hash = await sha256(token);
    const liveTok = "11".repeat(32);
    const deadTok = "22".repeat(32);
    await db.batch(
      [liveTok, deadTok].map((t) =>
        db
          .prepare(
            "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
          )
          .bind(t, hash, now, now),
      ),
    );

    let batchCalls = 0;
    const flakyDb = new Proxy(db, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            batchCalls++;
            // Fail the first write batch (after loadCollection's read batch).
            if (batchCalls === 2) throw new Error("transient D1 overload");
            return target.batch(stmts);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const fetcher = vi.fn(async (url: string) =>
      url.endsWith(`/${deadTok}`) ? Response.json({ reason: "Unregistered" }, { status: 410 }) : new Response(null),
    );
    const res = await sendRestReminders(flakyDb, config, NINE_AM, fetcher as unknown as typeof fetch, {
      persistAttempts: 3,
      persistRetryDelayMs: 5,
    });
    expect(res).toEqual({
      devices: 2,
      reminders: 1,
      delivered: 1,
      invalidTimeZones: 0,
      failedUsers: 0,
      failedDeliveries: 0,
      unregisteredDevices: 1,
      persistFailures: 0,
    });
    expect(batchCalls).toBe(3);
    const sent = (
      await db.prepare("SELECT bag_id, kind FROM notifications_sent").all<{ bag_id: number; kind: string }>()
    ).results;
    expect(sent).toEqual([{ bag_id: bag.id, kind: "ready" }]);
    const remaining = (await db.prepare("SELECT token FROM devices").all<{ token: string }>()).results.map(
      (r) => r.token,
    );
    expect(remaining).toEqual([liveTok]);
  });

  it("logs unpersisted reminder keys and preserves delivered counts on permanent db.batch failure", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await setRestEnabled(db, OWNER_ID, true);
    const { today: _t, ...input } = bagCreate.parse({
      name: "Permanent Fail Lot",
      roast_level: "light",
      rest_days: 10,
      roast_date: addDays(TODAY, -10),
    });
    const bag = await createBag(db, OWNER_ID, input, TODAY);

    const { token } = await createBearerSession(db, OWNER_ID, "passkey", null);
    const now = new Date().toISOString();
    const hash = await sha256(token);
    const liveTok = "33".repeat(32);
    const deadTok = "44".repeat(32);
    await db.batch(
      [liveTok, deadTok].map((t) =>
        db
          .prepare(
            "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
          )
          .bind(t, hash, now, now),
      ),
    );

    let writeBatchAttempts = 0;
    let totalBatchCalls = 0;
    const brokenWriteDb = new Proxy(db, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            totalBatchCalls++;
            // First batch is loadCollection read; subsequent batches are post-delivery writes.
            if (totalBatchCalls >= 2) {
              writeBatchAttempts++;
              throw new Error("D1 unavailable");
            }
            return target.batch(stmts);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const fetcher = vi.fn(async (url: string) =>
        url.endsWith(`/${deadTok}`) ? Response.json({ reason: "Unregistered" }, { status: 410 }) : new Response(null),
      );
      const res = await sendRestReminders(brokenWriteDb, config, NINE_AM, fetcher as unknown as typeof fetch, {
        persistAttempts: 3,
        persistRetryDelayMs: 5,
      });
      expect(res).toEqual({
        devices: 2,
        reminders: 1,
        delivered: 1,
        invalidTimeZones: 0,
        failedUsers: 0,
        failedDeliveries: 0,
        unregisteredDevices: 1,
        persistFailures: 1,
      });
      expect(writeBatchAttempts).toBe(3);
      const logged = JSON.stringify(errSpy.mock.calls);
      expect(logged).toContain(`${bag.id}:ready`);
      expect(logged).not.toContain(liveTok);
      expect(logged).not.toContain(deadTok);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("benchmark: bounded concurrency + active queries outperform serial baseline on latency and D1 reads", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await db.prepare("DELETE FROM users WHERE id != ?").bind(OWNER_ID).run();

    const userCount = 8;
    const userIds = Array.from({ length: userCount }, (_, i) => i + 1);
    const now = new Date().toISOString();
    const roastReady = addDays(TODAY, -10);
    const roastOld = addDays(TODAY, -40);
    const roastFrozen = addDays(TODAY, -20);

    await db.batch(
      userIds
        .slice(1)
        .map((id) =>
          db
            .prepare(
              "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (?, ?, ?, 'America/New_York', '', '')",
            )
            .bind(id, `bench${id}@example.com`, new Uint8Array([id])),
        ),
    );
    const setupStmts: D1PreparedStatement[] = [];
    for (const userId of userIds) {
      setupStmts.push(
        db
          .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'rest_enabled', '1')")
          .bind(userId),
      );
      // 1 active ready bag + 4 empty + 2 frozen historical bags per user
      setupStmts.push(
        db
          .prepare(
            "INSERT INTO bags (user_id, name, state, amount_g, roast_date, roast_level, rest_days) VALUES (?, ?, 'sealed', 250, ?, 'light', 10)",
          )
          .bind(userId, `Ready ${userId}`, roastReady),
      );
      for (let i = 0; i < 4; i++) {
        setupStmts.push(
          db
            .prepare(
              "INSERT INTO bags (user_id, name, state, amount_g, roast_date, roast_level, rest_days, opened_on, emptied_on) VALUES (?, ?, 'empty', 250, ?, 'light', 10, ?, ?)",
            )
            .bind(userId, `Empty ${userId}-${i}`, roastOld, roastOld, TODAY),
        );
      }
      for (let i = 0; i < 2; i++) {
        setupStmts.push(
          db
            .prepare(
              "INSERT INTO bags (user_id, name, state, amount_g, roast_date, roast_level, rest_days) VALUES (?, ?, 'frozen', 250, ?, 'light', 10)",
            )
            .bind(userId, `Frozen ${userId}-${i}`, roastFrozen),
        );
      }
      const session = await createBearerSession(db, userId, "passkey", null);
      const hash = await sha256(session.token);
      for (const d of ["a", "b"]) {
        setupStmts.push(
          db
            .prepare(
              "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
            )
            .bind(`${d}${userId}`.padEnd(64, "f"), hash, now, now),
        );
      }
    }
    await db.batch(setupStmts);

    const measure = async (
      run: (trackedDb: D1Database, fetcher: typeof fetch) => Promise<unknown>,
      targetInFlight: number,
    ) => {
      let prepareCount = 0;
      let bagRowsRead = 0;
      let inFlight = 0;
      let maxInFlight = 0;
      const bagStmtSet = new WeakSet<D1PreparedStatement>();
      const barrier = createConcurrencyBarrier(targetInFlight);

      const gatedFetcher = (async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          await barrier.wait();
          return new Response(null, { status: 200 });
        } finally {
          inFlight--;
        }
      }) as unknown as typeof fetch;

      const trackedDb = new Proxy(db, {
        get(target, prop) {
          if (prop === "prepare") {
            return (sql: string) => {
              prepareCount++;
              const isBagSelect = sql.trimStart().startsWith("SELECT b.id, b.name, b.state");
              const stmt = target.prepare(sql);
              if (isBagSelect) bagStmtSet.add(stmt);
              return new Proxy(stmt, {
                get(sTarget, sProp) {
                  if (sProp === "bind") {
                    return (...vals: unknown[]) => {
                      const bound = sTarget.bind(...vals);
                      if (isBagSelect) bagStmtSet.add(bound);
                      return bound;
                    };
                  }
                  const sVal = Reflect.get(sTarget, sProp);
                  return typeof sVal === "function" ? sVal.bind(sTarget) : sVal;
                },
              });
            };
          }
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const results = await target.batch(stmts);
              stmts.forEach((s, i) => {
                if (bagStmtSet.has(s)) bagRowsRead += results[i]?.results?.length ?? 0;
              });
              return results;
            };
          }
          const value = Reflect.get(target, prop);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      await run(trackedDb, gatedFetcher);
      return { prepareCount, bagRowsRead, maxInFlight };
    };

    // Serial baseline: mirrors the previous serial user + device loops, listBags({}, today), and separate getSettings().
    const serial = await measure(async (tdb, fetcher) => {
      const { results } = await tdb
        .prepare(
          "SELECT s.user_id, u.time_zone, d.token, d.environment FROM devices d JOIN sessions s ON s.id_hash = d.session_hash JOIN users u ON u.id = s.user_id WHERE s.expires_at > ?",
        )
        .bind(new Date(NINE_AM).toISOString())
        .all<{ user_id: number; time_zone: string; token: string; environment: "sandbox" | "production" }>();
      for (const [userId, own] of Map.groupBy(results, (d) => d.user_id)) {
        const [bags, sentRows, settings] = await Promise.all([
          listBags(tdb, userId, {}, TODAY),
          tdb
            .prepare("SELECT bag_id, kind FROM notifications_sent WHERE user_id = ?")
            .bind(userId)
            .all<{ bag_id: number; kind: "ready" | "freeze" | "fading" }>(),
          getSettings(tdb, userId),
        ]);
        const reminders = planReminders(
          bags,
          new Set(sentRows.results.map((r) => `${r.bag_id}:${r.kind}`)),
          settings.coffee_name_enabled,
        );
        for (const device of own) {
          for (const { alert } of plannedAlerts(reminders)) {
            await sendAlert(config, device, alert, fetcher);
          }
        }
        await tdb.batch(
          reminders.map((r) =>
            tdb
              .prepare(
                "INSERT OR IGNORE INTO notifications_sent (user_id, bag_id, kind, sent_on) SELECT user_id, id, ?, ? FROM bags WHERE user_id = ? AND id = ?",
              )
              .bind(r.kind, TODAY, userId, r.bag_id),
          ),
        );
      }
    }, 1);

    await db.prepare("DELETE FROM notifications_sent").run();
    resetProviderTokenCache();

    const concurrent = await measure((tdb, fetcher) => sendRestReminders(tdb, config, NINE_AM, fetcher), 5);

    expect(concurrent.bagRowsRead).toBe(userCount);
    expect(serial.bagRowsRead).toBe(userCount * 7);
    expect(concurrent.prepareCount).toBeLessThan(serial.prepareCount);
    expect(serial.maxInFlight).toBe(1);
    expect(concurrent.maxInFlight).toBeGreaterThan(1);
    expect(concurrent.maxInFlight).toBeLessThanOrEqual(5);
  }, 15_000);

  it("caches Intl.DateTimeFormat per unique time zone across devices, users, and runs", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await db.prepare("DELETE FROM users WHERE id != ?").bind(OWNER_ID).run();

    const now = new Date().toISOString();
    const roastDate = addDays(TODAY, -10);
    await db.batch([
      db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (2, 'ny2@example.com', X'02', 'America/New_York', '', '')",
      ),
      db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (3, 'la1@example.com', X'03', 'America/Los_Angeles', '', '')",
      ),
      db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (4, 'la2@example.com', X'04', 'America/Los_Angeles', '', '')",
      ),
      db.prepare(
        "INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (5, 'bad@example.com', X'05', 'Mars/Olympus_Mons', '', '')",
      ),
    ]);

    const setup: D1PreparedStatement[] = [];
    for (const userId of [OWNER_ID, 2, 3, 4, 5]) {
      setup.push(
        db
          .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'rest_enabled', '1')")
          .bind(userId),
        db
          .prepare(
            "INSERT INTO bags (user_id, name, state, amount_g, roast_date, roast_level, rest_days) VALUES (?, ?, 'sealed', 250, ?, 'light', 10)",
          )
          .bind(userId, `Lot ${userId}`, roastDate),
      );
      const session = await createBearerSession(db, userId, "passkey", null);
      const hash = await sha256(session.token);
      for (const suffix of ["a", "b"]) {
        setup.push(
          db
            .prepare(
              "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
            )
            .bind(`${suffix}${userId}`.padEnd(64, "c"), hash, now, now),
        );
      }
    }
    await db.batch(setup);

    resetDateTimeFormatCaches();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const dtfSpy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      const fetcher = vi.fn(async () => new Response(null, { status: 200 }));
      const first = await sendRestReminders(db, config, NINE_AM, fetcher as unknown as typeof fetch);
      expect(first).toMatchObject({ devices: 4, reminders: 2, delivered: 4, invalidTimeZones: 2 });

      const callsFor = (tz: string, locale: string) =>
        dtfSpy.mock.calls.filter(
          ([loc, opts]) => loc === locale && (opts as Intl.DateTimeFormatOptions | undefined)?.timeZone === tz,
        ).length;

      // 4 devices across 2 NY users -> 1 hour formatter + 1 date formatter.
      expect(callsFor("America/New_York", "en-US")).toBe(1);
      expect(callsFor("America/New_York", "en-CA")).toBe(1);
      // 4 devices across 2 LA users (not 9 AM) -> 1 hour formatter, 0 date formatters.
      expect(callsFor("America/Los_Angeles", "en-US")).toBe(1);
      expect(callsFor("America/Los_Angeles", "en-CA")).toBe(0);
      // Invalid zone is never cached, so both devices attempt construction and fail with RangeError.
      expect(callsFor("Mars/Olympus_Mons", "en-US")).toBe(2);

      // A second run reuses all valid cached formatters without constructing new ones.
      const second = await sendRestReminders(db, config, NINE_AM, fetcher as unknown as typeof fetch);
      expect(second).toMatchObject({ devices: 4, reminders: 0, delivered: 0, invalidTimeZones: 2 });
      expect(callsFor("America/New_York", "en-US")).toBe(1);
      expect(callsFor("America/New_York", "en-CA")).toBe(1);
      expect(callsFor("America/Los_Angeles", "en-US")).toBe(1);
      expect(callsFor("Mars/Olympus_Mons", "en-US")).toBe(4);
    } finally {
      dtfSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it("defensively caps legacy per-user devices to the most recently seen rows", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await setRestEnabled(db, OWNER_ID, true);
    const { today: _t, ...input } = bagCreate.parse({
      name: "Capped Lot",
      roast_level: "light",
      rest_days: 10,
      roast_date: addDays(TODAY, -10),
    });
    await createBag(db, OWNER_ID, input, TODAY);

    const session = await createBearerSession(db, OWNER_ID, "passkey", null);
    const hash = await sha256(session.token);
    const totalDevices = LIMITS.devicesPerUser + 5;
    const baseMs = Date.parse("2026-12-14T00:00:00.000Z");
    const tokens = Array.from({ length: totalDevices }, (_, i) => `c${i.toString(16).padStart(63, "0")}`);
    await db.batch(
      tokens.map((tok, i) => {
        const ts = new Date(baseMs + i * 1000).toISOString();
        return db
          .prepare(
            "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)",
          )
          .bind(tok, hash, ts, ts);
      }),
    );

    const targeted: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      targeted.push(url.slice(url.lastIndexOf("/") + 1));
      return new Response(null, { status: 200 });
    });

    const res = await sendRestReminders(db, config, NINE_AM, fetcher as unknown as typeof fetch);
    expect(res).toEqual({
      devices: LIMITS.devicesPerUser,
      reminders: 1,
      delivered: LIMITS.devicesPerUser,
      invalidTimeZones: 0,
      failedUsers: 0,
      failedDeliveries: 0,
      unregisteredDevices: 0,
      persistFailures: 0,
    });
    expect(targeted.sort()).toEqual(tokens.slice(totalDevices - LIMITS.devicesPerUser).sort());
  });

  it("chunks unregistered device deletes over 100 tokens alongside notifications_sent inserts", async () => {
    const db = d1.db;
    await d1.reset();
    await db.prepare("DELETE FROM devices").run();
    await setRestEnabled(db, OWNER_ID, true);
    const { today: _t, ...input } = bagCreate.parse({
      name: "Chunked Cleanup Lot",
      roast_level: "light",
      rest_days: 10,
      roast_date: addDays(TODAY, -10),
    });
    const bag = await createBag(db, OWNER_ID, input, TODAY);

    const session = await createBearerSession(db, OWNER_ID, "passkey", null);
    const hash = await sha256(session.token);
    const now = new Date().toISOString();
    const healthyToken = "f".repeat(64);
    const deadTokens = Array.from({ length: 105 }, (_, i) => (i + 1).toString(16).padStart(64, "0"));

    // Insert 106 devices in batches.
    const insertStmts = [healthyToken, ...deadTokens].map((tok) =>
      db
        .prepare(
          "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'sandbox', ?, ?, ?)",
        )
        .bind(tok, hash, now, now),
    );
    await db.batch(insertStmts);

    const deleteSqls: string[] = [];
    const trackedDb = new Proxy(db, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (sql.startsWith("DELETE FROM devices WHERE token IN (")) deleteSqls.push(sql);
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const fetcher = vi.fn(async (url: string) =>
      url.endsWith(`/${healthyToken}`)
        ? new Response(null, { status: 200 })
        : Response.json({ reason: "BadDeviceToken" }, { status: 400 }),
    );

    const res = await sendRestReminders(trackedDb, config, NINE_AM, fetcher as unknown as typeof fetch, {
      persistAttempts: 1,
      persistRetryDelayMs: 0,
      maxDevicesPerUser: 150,
    });
    expect(res).toEqual({
      devices: 106,
      reminders: 1,
      delivered: 1,
      invalidTimeZones: 0,
      failedUsers: 0,
      failedDeliveries: 0,
      unregisteredDevices: 105,
      persistFailures: 0,
    });

    // 105 tokens split into chunks of at most 50 -> 50, 50, 5.
    const chunkSizes = deleteSqls.map((sql) => (sql.match(/\?/g) ?? []).length);
    expect(chunkSizes).toEqual([50, 50, 5]);

    const remaining = (await db.prepare("SELECT token FROM devices").all<{ token: string }>()).results.map(
      (r) => r.token,
    );
    expect(remaining).toEqual([healthyToken]);

    const sent = (
      await db.prepare("SELECT bag_id, kind FROM notifications_sent").all<{ bag_id: number; kind: string }>()
    ).results;
    expect(sent).toEqual([{ bag_id: bag.id, kind: "ready" }]);
  });
});

describe("app site association", () => {
  it("lists valid app ids and is missing without any", async () => {
    expect(appleAppSiteAssociation(undefined).status).toBe(404);
    const res = appleAppSiteAssociation("ABCDE12345.dev.offroast.app, bogus");
    expect(await res.json()).toEqual({ webcredentials: { apps: ["ABCDE12345.dev.offroast.app"] } });
  });
});

describe("HEIC detection", () => {
  it("knows HEIC by type or by its ftyp brand, and leaves AVIF alone", () => {
    const ftyp = (brand: string) => new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftyp" + brand)]).buffer;
    expect(isHeif(ftyp("heic"))).toBe(true);
    expect(isHeif(new ArrayBuffer(0), "image/heif")).toBe(true);
    expect(isHeif(ftyp("avif"), "image/avif")).toBe(false);
    expect(isHeif(new Uint8Array([0xff, 0xd8, 0xff]).buffer, "image/jpeg")).toBe(false);
  });
});
