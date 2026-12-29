import { withFakeDate } from "./helpers/timing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBag } from "../src/lib/db/bags";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { OWNER_ID, SYSTEM_ID } from "../src/lib/auth/users";
import { LIMITS } from "../src/lib/limits";
import { bagCreate } from "../src/shared/schemas";
import {
  callAction,
  makeActionContext,
  makeSession,
  makeStaleSession,
  MockActionError,
} from "./helpers/action-context";
import { localD1 } from "./helpers/d1";

const send = vi.hoisted(() => vi.fn(async (_msg: { to: string; subject: string; text: string }) => ({})));
const env = vi.hoisted(
  () =>
    ({
      ORIGIN: "https://coffee.example.com",
      MAIL_FROM: "coffee@example.com",
      EMAIL: { send } as unknown as SendEmail,
    }) as {
      DB: D1Database;
      ORIGIN: string;
      MAIL_FROM: string;
      EMAIL: SendEmail;
    },
);
const waitUntil = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:workers", () => ({ env, waitUntil }));
vi.mock("astro:actions", async () => {
  const { mockAstroActions } = await import("./helpers/action-context");
  return mockAstroActions();
});

import { account, needsRecentSignIn } from "../src/actions/account";

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  send.mockReset().mockResolvedValue({});
  waitUntil.mockReset();
  await d1.reset();
  await d1.db.batch([
    d1.db.prepare("DELETE FROM login_tokens"),
    d1.db.prepare("DELETE FROM sessions"),
    d1.db.prepare("DELETE FROM devices"),
    d1.db.prepare("DELETE FROM security_events"),
    d1.db.prepare("DELETE FROM settings WHERE user_id = ?").bind(SYSTEM_ID),
    d1.db.prepare("DELETE FROM users WHERE id > 1"),
    d1.db
      .prepare("UPDATE users SET email = 'owner@example.com', time_zone = 'UTC', deleting_at = NULL WHERE id = ?")
      .bind(OWNER_ID),
  ]);
});

describe("needsRecentSignIn()", () => {
  it("returns the session when signed in within 15 minutes and throws FORBIDDEN when stale", () => {
    const recent = makeSession();
    expect(needsRecentSignIn(makeActionContext({ session: recent }).ctx)).toBe(recent);

    const staleCtx = makeActionContext({ session: makeStaleSession() }).ctx;
    let thrown: unknown;
    try {
      needsRecentSignIn(staleCtx);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(MockActionError);
    expect(thrown).toMatchObject({ code: "FORBIDDEN", message: "Confirm it's you first." });
  });
});

describe("account actions", () => {
  it("checkRecent succeeds for a recent session and rejects a stale session", async () => {
    const recent = makeActionContext({ session: makeSession() });
    expect(await callAction(account.checkRecent, undefined, recent.ctx)).toEqual({ ok: true });

    const stale = makeActionContext({ session: makeStaleSession() });
    await expect(callAction(account.checkRecent, undefined, stale.ctx)).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Confirm it's you first.",
    });
  });

  it("exportSummary returns bag buckets and section counts for the signed-in user", async () => {
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        name: "Ethiopia",
        roaster: "Sey",
        origin: "Ethiopia",
        state: "open",
        roast_date: "2026-12-01",
      }),
      "2026-12-05",
    );

    const { ctx } = makeActionContext();
    const summary = await callAction<{
      bags: { state: string; roast_date: string | null; count: number }[];
      counts: { roasters: number; origins: number; tags: number; orders: number };
    }>(account.exportSummary, undefined, ctx);

    expect(summary.bags).toEqual([{ state: "open", roast_date: "2026-12-01", count: 1 }]);
    expect(summary.counts).toMatchObject({ roasters: 1, origins: 1, orders: 0 });
  });

  it("importDemoBags imports bags and enforces beforeWrite() limits", async () => {
    await withFakeDate(Date.now(), async () => {
      const { ctx } = makeActionContext();
      const sampleBag = {
        key: "demo-1",
        name: "Demo Coffee",
        state: "open" as const,
        roaster: "Demo Roaster",
        origin: "Colombia",
        roast_date: "2026-12-01",
        opened_on: "2026-12-05",
        emptied_on: null,
        tags: [],
        notes: [],
        freezes: [],
      };
      const imported = await callAction<{ bags: { id: number; key: string; photo: boolean }[] }>(
        account.importDemoBags,
        { bags: [sampleBag] },
        ctx,
      );
      expect(imported.bags).toHaveLength(1);
      expect(imported.bags[0]).toMatchObject({ key: "demo-1" });

      // Exceed hourly write limit and verify DbError -> ActionError translation.
      const hourKey = `write:${OWNER_ID}:${new Date().toISOString().slice(0, 13)}`;
      await d1.db
        .prepare(
          "INSERT INTO usage_counters (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        )
        .bind(hourKey, LIMITS.writesPerHour)
        .run();

      await expect(callAction(account.importDemoBags, { bags: [sampleBag] }, ctx)).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
      });
    });
  });

  it("setTimeZone updates valid IANA zones and translates invalid zones to BAD_REQUEST", async () => {
    const { ctx } = makeActionContext();
    expect(await callAction(account.setTimeZone, { timeZone: "America/Los_Angeles" }, ctx)).toEqual({
      timeZone: "America/Los_Angeles",
    });

    const stored = await d1.db
      .prepare("SELECT time_zone FROM users WHERE id = ?")
      .bind(OWNER_ID)
      .first<string>("time_zone");
    expect(stored).toBe("America/Los_Angeles");

    await expect(callAction(account.setTimeZone, { timeZone: "Not/A_Zone" }, ctx)).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Pick a time zone from the list.",
    });
  });

  it("requestEmailChange and confirmEmailChange enforce step-up, send code via waitUntil, and move the email", async () => {
    const stale = makeActionContext({ session: makeStaleSession() });
    await expect(
      callAction(account.requestEmailChange, { email: "next@example.com" }, stale.ctx),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const session = makeSession({ idHash: "current-session" });
    await d1.db
      .prepare(
        "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind, label) VALUES (?, ?, 'passkey', ?, ?, 'cookie', 'Mac'), (?, ?, 'passkey', ?, ?, 'cookie', 'Phone')",
      )
      .bind(
        session.idHash,
        OWNER_ID,
        session.createdAt,
        session.expiresAt,
        "other-session",
        OWNER_ID,
        session.createdAt,
        session.expiresAt,
      )
      .run();

    const { ctx, flushWaitUntil } = makeActionContext({ session, waitUntil });

    await expect(callAction(account.requestEmailChange, { email: "not-an-email" }, ctx)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(callAction(account.requestEmailChange, { email: "owner@example.com" }, ctx)).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(await callAction(account.requestEmailChange, { email: "next@example.com" }, ctx)).toEqual({ ok: true });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushWaitUntil();

    expect(send).toHaveBeenCalledTimes(1);
    const codeMatch = /\b([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}|[2-9A-HJ-NP-Z]{8})\b/.exec(send.mock.calls[0][0].text);
    expect(codeMatch).toBeTruthy();

    await expect(callAction(account.confirmEmailChange, { code: "ZZZZZZZZ" }, ctx)).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "That code didn't match. Check it and try again.",
    });

    send.mockClear();
    expect(await callAction(account.confirmEmailChange, { code: codeMatch![1] }, ctx)).toEqual({
      email: "next@example.com",
    });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushWaitUntil();

    // Old and new addresses both received notices, and the other session was ended.
    expect(send).toHaveBeenCalledTimes(2);
    const remaining = await d1.db
      .prepare("SELECT id_hash FROM sessions WHERE user_id = ?")
      .bind(OWNER_ID)
      .all<{ id_hash: string }>();
    expect(remaining.results.map((r) => r.id_hash)).toEqual([session.idHash]);
  });

  it("endSession deletes an existing session and throws NOT_FOUND when missing", async () => {
    const now = new Date().toISOString();
    const exp = new Date(Date.now() + 86_400_000).toISOString();
    await d1.db
      .prepare(
        "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind, label) VALUES ('sess-1', ?, 'passkey', ?, ?, 'cookie', 'Phone')",
      )
      .bind(OWNER_ID, now, exp)
      .run();

    const { ctx } = makeActionContext();
    expect(await callAction(account.endSession, { id: "sess-1" }, ctx)).toEqual({ ok: true });

    await expect(callAction(account.endSession, { id: "sess-1" }, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "That device is already signed out.",
    });
  });

  it("delete enforces step-up, validates email, clears session cookie, and schedules notices via waitUntil", async () => {
    const stale = makeActionContext({ session: makeStaleSession() });
    await expect(callAction(account.delete, { email: "owner@example.com" }, stale.ctx)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    const { ctx, jar, deleted, flushWaitUntil } = makeActionContext({
      cookies: { [SESSION_COOKIE]: "live-session-token" },
      session: makeSession({ timeZone: "America/Chicago" }),
      waitUntil,
    });

    await expect(callAction(account.delete, { email: "wrong@example.com" }, ctx)).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "That doesn't match your account's email.",
    });
    expect(jar.has(SESSION_COOKIE)).toBe(true);

    const res = await callAction<{ deletingAt: string; timeZone: string }>(
      account.delete,
      { email: "owner@example.com" },
      ctx,
    );
    expect(res.timeZone).toBe("America/Chicago");
    expect(Date.parse(res.deletingAt)).toBeGreaterThan(Date.now());
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(deleted.has(SESSION_COOKIE)).toBe(true);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushWaitUntil();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keep cancels scheduled deletion with waitUntil and throws NOT_FOUND when not deleting", async () => {
    const { ctx, flushWaitUntil } = makeActionContext({ waitUntil });

    await expect(callAction(account.keep, undefined, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "It's too late to keep this account.",
    });

    await d1.db
      .prepare("UPDATE users SET deleting_at = ? WHERE id = ?")
      .bind(new Date(Date.now() + 7 * 86_400_000).toISOString(), OWNER_ID)
      .run();

    expect(await callAction(account.keep, undefined, ctx)).toEqual({ ok: true });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushWaitUntil();

    const deletingAt = await d1.db
      .prepare("SELECT deleting_at FROM users WHERE id = ?")
      .bind(OWNER_ID)
      .first<string | null>("deleting_at");
    expect(deletingAt).toBeNull();
  });
});
