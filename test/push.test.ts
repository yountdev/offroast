import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appleAppSiteAssociation } from "../src/lib/apple-app-site-association";
import { createBearerSession } from "../src/lib/auth/sessions";
import { sha256 } from "../src/lib/auth/crypto";
import { createBag, getBag } from "../src/lib/db/bags";
import { setRestEnabled } from "../src/lib/db/rest";
import { apnsConfig, providerToken, resetProviderTokenCache, sendAlert, type ApnsConfig } from "../src/lib/push/apns";
import { alertsFor, planReminders, sendRestReminders, SUMMARY_AFTER, type Reminder } from "../src/lib/push/reminders";
import { isHeif } from "../src/lib/scrape-image";
import { addDays } from "../src/shared/dates";
import { bagCreate } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";
import { OWNER_ID } from "../src/lib/auth/users";

const TODAY = "2026-12-14";
const NINE_AM = Date.parse("2026-12-14T09:00:00-05:00");
let config: ApnsConfig;
let publicKey: CryptoKey;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----`;
  config = { key: pem, keyId: "ABC123DEFG", teamId: "TEAM123456", topic: "dev.offroast.app" };
  publicKey = pair.publicKey;
});
beforeEach(() => resetProviderTokenCache());

const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

describe("APNs", () => {
  it("needs all four settings", () => {
    expect(apnsConfig({ APNS_KEY: "k", APNS_KEY_ID: "i", APNS_TEAM_ID: "t" })).toBeNull();
    expect(apnsConfig({ APNS_KEY: "k", APNS_KEY_ID: "i", APNS_TEAM_ID: "t", APNS_TOPIC: "b" })).toEqual({ key: "k", keyId: "i", teamId: "t", topic: "b" });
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
    const res = await sendAlert(config, { token: "aa", environment: "sandbox" }, { title: "T", body: "B", data: { bag_id: 4 }, collapseId: "c" }, fetcher);
    expect(res).toEqual({ ok: true });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.sandbox.push.apple.com/3/device/aa");
    const headers = init.headers as Record<string, string>;
    expect(headers["apns-topic"]).toBe("dev.offroast.app");
    expect(headers["apns-collapse-id"]).toBe("c");
    expect(JSON.parse(init.body as string)).toEqual({ aps: { alert: { title: "T", body: "B" }, sound: "default" }, bag_id: 4 });

    const gone = vi.fn(async () => Response.json({ reason: "Unregistered" }, { status: 410 }));
    expect(await sendAlert(config, { token: "aa", environment: "production" }, { title: "T", body: "B" }, gone)).toMatchObject({ ok: false, unregistered: true });
    const throttled = vi.fn(async () => Response.json({ reason: "TooManyRequests" }, { status: 429 }));
    expect(await sendAlert(config, { token: "aa", environment: "production" }, { title: "T", body: "B" }, throttled)).toMatchObject({ ok: false, unregistered: false });
  });
});

describe("planning rest reminders", () => {
  const window = { ready: 30, peak_start: 40, peak_end: 60, source: "level" as const };
  const bag = (id: number, state: string, stage: string, alert: string | null) =>
    ({ id, name: `Bag ${id}`, state, days_rested: 45, roaster: { name: "Shoebox" }, rest: { window, stage, alert } }) as never;

  it("picks one reminder per bag and skips ones already sent", () => {
    const plan = planReminders(
      [bag(1, "sealed", "ready", null), bag(2, "sealed", "peak", "freeze"), bag(3, "open", "fading", "fading"), bag(4, "frozen", "peak", null), bag(5, "open", "ready", null)],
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
    const many: Reminder[] = Array.from({ length: SUMMARY_AFTER + 1 }, (_, i) => ({ bag_id: i, kind: "ready", title: `t${i}`, body: "b" }));
    expect(alertsFor(many)).toHaveLength(1);
    expect(alertsFor(many.slice(0, SUMMARY_AFTER))).toHaveLength(SUMMARY_AFTER);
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
    const { today: _t, ...input } = bagCreate.parse({ name: "Lot 9", roast_level: "light", rest_days: 10, roast_date: addDays(TODAY, -10) });
    const created = await createBag(db, OWNER_ID, input, TODAY);
    expect((await getBag(db, OWNER_ID, created.id, TODAY)).rest?.stage).toBe("ready");

    const { token } = await createBearerSession(db, OWNER_ID, "passkey", null);
    const now = new Date().toISOString();
    const hash = await sha256(token);
    await db.batch(
      ["aa", "bb"].map((t) =>
        db.prepare("INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)").bind(t.repeat(32), hash, now, now),
      ),
    );

    const fetcher = vi.fn(async (url: string) => (url.includes("bbbb") ? Response.json({ reason: "BadDeviceToken" }, { status: 400 }) : new Response(null)));
    const first = await sendRestReminders(db, config, NINE_AM, fetcher as unknown as typeof fetch);
    expect(first).toEqual({ devices: 2, reminders: 1, delivered: 1 });
    expect((await db.prepare("SELECT token FROM devices").all<{ token: string }>()).results.map((r) => r.token)).toEqual(["aa".repeat(32)]);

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
      const { today: _t, ...input } = bagCreate.parse({ name, roast_level: "light", rest_days: 10, roast_date: addDays(TODAY, -10) });
      ids.push((await createBag(db, OWNER_ID, input, TODAY)).id);
    }
    const { token } = await createBearerSession(db, OWNER_ID, "passkey", null);
    const now = new Date().toISOString();
    await db
      .prepare("INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)")
      .bind("cc".repeat(32), await sha256(token), now, now)
      .run();

    const failSecond = vi.fn(async (_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>)["apns-collapse-id"] === `rest-${ids[1]}` ? new Response(null, { status: 500 }) : new Response(null),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendRestReminders(db, config, NINE_AM, failSecond as unknown as typeof fetch)).toMatchObject({ reminders: 2, delivered: 1 });
    const sent = await db.prepare("SELECT bag_id FROM notifications_sent").all<{ bag_id: number }>();
    expect(sent.results.map((r) => r.bag_id)).toEqual([ids[0]]);

    const retry = await sendRestReminders(db, config, NINE_AM, vi.fn(async () => new Response(null)) as unknown as typeof fetch);
    expect(retry).toMatchObject({ reminders: 1, delivered: 1 });
    vi.restoreAllMocks();
  });

  it("reminds each user about their own bags, at 9 AM where they are", async () => {
    const db = d1.db;
    await d1.reset();
    const other = 2;
    await db.batch([
      db.prepare("DELETE FROM devices"),
      db.prepare("INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES (?, 'b@example.com', X'02', 'Asia/Tokyo', '', '')").bind(other),
    ]);
    const now = new Date().toISOString();
    for (const [userId, name, token] of [[OWNER_ID, "Mine", "aa"], [other, "Theirs", "bb"]] as const) {
      await setRestEnabled(db, userId, true);
      const { today: _t, ...input } = bagCreate.parse({ name, roast_level: "light", rest_days: 10, roast_date: addDays(TODAY, -10) });
      await createBag(db, userId, input, TODAY);
      const session = await createBearerSession(db, userId, "passkey", null);
      await db
        .prepare("INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, ?, ?)")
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
