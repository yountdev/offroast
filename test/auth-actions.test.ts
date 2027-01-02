import { withFakeDate } from "./helpers/timing";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { emailConfirmCode, issueLoginToken, LOGIN_COOKIE, MailLimitError } from "../src/lib/auth/email-link";
import { registerPasskey, registrationOptions } from "../src/lib/auth/passkeys";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { OWNER_ID, SYSTEM_ID } from "../src/lib/auth/users";
import { LIMITS } from "../src/lib/limits";
import {
  callAction,
  makeActionContext,
  makeSession,
  makeStaleSession,
  MockActionError,
} from "./helpers/action-context";
import { authenticator } from "./helpers/authenticator";
import { localD1 } from "./helpers/d1";

const ORIGIN = "https://coffee.example.com";
const RP_ID = "coffee.example.com";
const RP = { origins: [ORIGIN], origin: ORIGIN, rpID: RP_ID, local: false };

const send = vi.hoisted(() => vi.fn(async (_msg: { to: string; subject: string; text: string }) => ({})));
const allow = vi.hoisted(() => async () => ({ success: true }));
const env = vi.hoisted(
  () =>
    ({
      ORIGIN: "https://coffee.example.com",
      RP_ID: "coffee.example.com",
      MAIL_FROM: "coffee@example.com",
      EMAIL: { send } as unknown as SendEmail,
      SIGN_IN_LIMITER: { limit: allow } as RateLimit,
      VERIFY_LIMITER: { limit: allow } as RateLimit,
      EMAIL_LIMITER: { limit: allow } as RateLimit,
    }) as {
      DB: D1Database;
      ORIGIN: string;
      RP_ID: string;
      MAIL_FROM: string;
      EMAIL: SendEmail;
      SIGN_IN_LIMITER: RateLimit;
      VERIFY_LIMITER: RateLimit;
      EMAIL_LIMITER: RateLimit;
    },
);
const waitUntil = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:workers", () => ({ env, waitUntil }));
vi.mock("astro:actions", async () => {
  const { mockAstroActions } = await import("./helpers/action-context");
  return mockAstroActions();
});

import { server } from "../src/actions";

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  send.mockReset().mockResolvedValue({});
  waitUntil.mockReset();
  env.ORIGIN = ORIGIN;
  env.RP_ID = RP_ID;
  env.SIGN_IN_LIMITER = { limit: allow } as RateLimit;
  env.VERIFY_LIMITER = { limit: allow } as RateLimit;
  env.EMAIL_LIMITER = { limit: allow } as RateLimit;

  await d1.db.batch([
    d1.db.prepare("DELETE FROM usage_counters"),
    d1.db.prepare("DELETE FROM login_tokens"),
    d1.db.prepare("DELETE FROM auth_challenges"),
    d1.db.prepare("DELETE FROM passkeys"),
    d1.db.prepare("DELETE FROM devices"),
    d1.db.prepare("DELETE FROM sessions"),
    d1.db.prepare("DELETE FROM security_events"),
    d1.db.prepare("DELETE FROM settings WHERE user_id = ?").bind(SYSTEM_ID),
    d1.db.prepare("DELETE FROM users WHERE id > 1"),
    d1.db
      .prepare("UPDATE users SET email = 'owner@example.com', time_zone = 'UTC', deleting_at = NULL WHERE id = ?")
      .bind(OWNER_ID),
  ]);
});

async function seedPasskey(userId: number, name = "MacBook") {
  const key = authenticator(RP_ID, ORIGIN);
  const opts = await registrationOptions(d1.db, userId, RP);
  const saved = await registerPasskey(d1.db, RP, key.register(opts.challenge), name, userId);
  expect(saved).not.toBeNull();
  return { key, saved: saved! };
}

async function seedSession(userId: number, idHash: string, createdAt = new Date().toISOString()) {
  const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
  await d1.db
    .prepare(
      "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind, label) VALUES (?, ?, 'passkey', ?, ?, 'cookie', 'Mac')",
    )
    .bind(idHash, userId, createdAt, expiresAt)
    .run();
  return makeSession({ idHash, userId, createdAt, expiresAt });
}

describe("emailConfirmCode()", () => {
  it("issues a signin token and emails a confirmation code when rp.local is false", async () => {
    const sent = await emailConfirmCode(env, RP, "owner@example.com", "browser-1");
    expect(sent).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].to).toBe("owner@example.com");

    const row = await d1.db
      .prepare("SELECT email, purpose FROM login_tokens WHERE email = 'owner@example.com'")
      .first<{ email: string; purpose: string }>();
    expect(row).toEqual({ email: "owner@example.com", purpose: "signin" });
  });

  it("logs the code to console without emailing when rp.local is true", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const sent = await emailConfirmCode(env, { ...RP, local: true }, "owner@example.com", "browser-local");
      expect(sent).toBe(true);
      expect(send).not.toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledTimes(1);
      const entry = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(entry).toMatchObject({
        level: "info",
        event: "auth.local_signin_code",
        code: expect.stringMatching(/^[2-9A-HJ-NP-Z]{8}$/),
        message: expect.stringMatching(/^Sign-in code: [2-9A-HJ-NP-Z]{8}$/),
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it("returns false when the per-address hourly limit is reached", async () => {
    const now = Date.parse("2026-12-20T12:00:00Z");
    for (let i = 0; i < 5; i++) {
      await issueLoginToken(d1.db, { email: "owner@example.com", purpose: "signin", inviteHash: null }, `b-${i}`, now);
    }
    const sent = await emailConfirmCode(env, RP, "owner@example.com", "b-over", now);
    expect(sent).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("throws MailLimitError when the hourly email limit is exhausted", async () => {
    const now = Date.parse("2026-12-20T12:00:00Z");
    const hourKey = `email:${SYSTEM_ID}:${new Date(now).toISOString().slice(0, 13)}`;
    await d1.db
      .prepare("INSERT INTO usage_counters (key, value) VALUES (?, ?)")
      .bind(hourKey, LIMITS.emailsPerHour)
      .run();

    await expect(emailConfirmCode(env, RP, "owner@example.com", "b-quota", now)).rejects.toBeInstanceOf(MailLimitError);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("passkey sign-in and step-up actions", () => {
  it("signInOptions respects SIGN_IN_LIMITER and returns WebAuthn options", async () => {
    const { ctx } = makeActionContext({ session: null });
    const opts = await callAction<PublicKeyCredentialRequestOptionsJSON>(server.auth.signInOptions, undefined, ctx);
    expect(opts.challenge).toBeTruthy();
    expect(opts.rpId).toBe(RP_ID);

    env.SIGN_IN_LIMITER = { limit: async () => ({ success: false }) } as RateLimit;
    await expect(callAction(server.auth.signInOptions, undefined, ctx)).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
  });

  it("signIn verifies a passkey, sets session cookie, records event, and rejects invalid assertions or rate limits", async () => {
    const { key } = await seedPasskey(OWNER_ID);
    const { ctx, jar } = makeActionContext({ session: null });

    const opts = await callAction<PublicKeyCredentialRequestOptionsJSON>(server.auth.signInOptions, undefined, ctx);
    const bad = await callAction(server.auth.signIn, { response: key.signIn("wrong-challenge") }, ctx).catch((e) => e);
    expect(bad).toBeInstanceOf(MockActionError);
    expect(bad).toMatchObject({ code: "UNAUTHORIZED" });

    expect(await callAction(server.auth.signIn, { response: key.signIn(opts.challenge) }, ctx)).toEqual({ ok: true });
    expect(jar.get(SESSION_COOKIE)).toBeTruthy();

    const event = await d1.db
      .prepare("SELECT kind FROM security_events WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<string>("kind");
    expect(event).toBe("signin_passkey");

    env.VERIFY_LIMITER = { limit: async () => ({ success: false }) } as RateLimit;
    await expect(callAction(server.auth.signIn, { response: key.signIn(opts.challenge) }, ctx)).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
  });

  it("confirm verifies the signed-in user's passkey and replaces the session", async () => {
    await d1.db
      .prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'other@example.com', X'0102', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
      )
      .run();
    const { key: ownerKey } = await seedPasskey(OWNER_ID, "Owner Key");
    const { key: otherKey } = await seedPasskey(2, "Other Key");

    const oldSession = await seedSession(
      OWNER_ID,
      "old-session-hash",
      new Date(Date.now() - 20 * 60_000).toISOString(),
    );
    const { ctx, jar } = makeActionContext({ session: oldSession });

    // Another user's passkey is rejected.
    const optsForOther = await callAction<PublicKeyCredentialRequestOptionsJSON>(
      server.auth.signInOptions,
      undefined,
      ctx,
    );
    await expect(
      callAction(server.auth.confirm, { response: otherKey.signIn(optsForOther.challenge) }, ctx),
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "That passkey didn't work. Try again.",
    });

    // Signed-in user's passkey succeeds and replaces the old session.
    const opts = await callAction<PublicKeyCredentialRequestOptionsJSON>(server.auth.signInOptions, undefined, ctx);
    expect(await callAction(server.auth.confirm, { response: ownerKey.signIn(opts.challenge) }, ctx)).toEqual({
      ok: true,
    });
    expect(jar.get(SESSION_COOKIE)).toBeTruthy();

    const oldRow = await d1.db.prepare("SELECT id_hash FROM sessions WHERE id_hash = 'old-session-hash'").first();
    expect(oldRow).toBeNull();
    const newCount = await d1.db
      .prepare("SELECT count(*) AS n FROM sessions WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<number>("n");
    expect(newCount).toBe(1);
  });

  it("sendConfirmCode emails a code, sets LOGIN_COOKIE, and maps MailLimitError, delivery failure, and per-address limit", async () => {
    await withFakeDate(Date.now(), async () => {
      const session = await seedSession(OWNER_ID, "stepup-sess");
      const { ctx, jar } = makeActionContext({ session });

      expect(await callAction(server.auth.sendConfirmCode, undefined, ctx)).toEqual({ email: "owner@example.com" });
      expect(jar.get(LOGIN_COOKIE)).toBeTruthy();
      expect(send).toHaveBeenCalledTimes(1);

      // Delivery failure -> SERVICE_UNAVAILABLE
      send.mockRejectedValueOnce(new Error("smtp down"));
      await expect(callAction(server.auth.sendConfirmCode, undefined, ctx)).rejects.toMatchObject({
        code: "SERVICE_UNAVAILABLE",
        message: "The code couldn't be sent. Try again in a minute.",
      });

      // MailLimitError -> TOO_MANY_REQUESTS
      const hourKey = `email:${SYSTEM_ID}:${new Date().toISOString().slice(0, 13)}`;
      await d1.db
        .prepare(
          "INSERT INTO usage_counters (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        )
        .bind(hourKey, LIMITS.emailsPerHour)
        .run();
      await expect(callAction(server.auth.sendConfirmCode, undefined, ctx)).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
        message: "Off Roast can't send you another code right now. Use a passkey, or try again in a few hours.",
      });

      // Per-address hourly limit (sent === false) -> TOO_MANY_REQUESTS
      await d1.db.prepare("DELETE FROM usage_counters").run();
      for (let i = 0; i < 5; i++) {
        await issueLoginToken(d1.db, { email: "owner@example.com", purpose: "signin", inviteHash: null }, `lim-${i}`);
      }
      await expect(callAction(server.auth.sendConfirmCode, undefined, ctx)).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
        message: "Too many codes sent. Try again later.",
      });

      // EMAIL_LIMITER rejection -> TOO_MANY_REQUESTS
      env.EMAIL_LIMITER = { limit: async () => ({ success: false }) } as RateLimit;
      await expect(callAction(server.auth.sendConfirmCode, undefined, ctx)).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
      });
    });
  });

  it("sendConfirmCode queries only users.email and skips sessions and security_events", async () => {
    const session = await seedSession(OWNER_ID, "stepup-narrow-sess");
    const { ctx } = makeActionContext({ session });
    const executedSql: string[] = [];
    const realDb = d1.db;

    interface RecordedStmt extends D1PreparedStatement {
      readonly _sql: string;
      readonly _raw: D1PreparedStatement;
    }

    const wrapStmt = (sql: string, raw: D1PreparedStatement): RecordedStmt =>
      ({
        _sql: sql,
        _raw: raw,
        bind(...values: unknown[]) {
          return wrapStmt(sql, raw.bind(...values));
        },
        first<T = unknown>(colName?: string) {
          executedSql.push(sql);
          return (colName === undefined ? raw.first<T>() : raw.first<T>(colName)) as Promise<T | null>;
        },
        run<T = Record<string, unknown>>() {
          executedSql.push(sql);
          return raw.run<T>();
        },
        all<T = Record<string, unknown>>() {
          executedSql.push(sql);
          return raw.all<T>();
        },
        raw<T = unknown[]>(options?: { columnNames?: boolean }) {
          executedSql.push(sql);
          return options ? raw.raw<T>(options as { columnNames: true }) : raw.raw<T>();
        },
      }) as unknown as RecordedStmt;

    env.DB = {
      prepare: (sql: string) => wrapStmt(sql, realDb.prepare(sql)),
      batch: <T = unknown>(statements: D1PreparedStatement[]) => {
        const wrapped = statements as RecordedStmt[];
        for (const s of wrapped) executedSql.push(s._sql);
        return realDb.batch<T>(wrapped.map((s) => s._raw));
      },
      exec: (sql: string) => {
        executedSql.push(sql);
        return realDb.exec(sql);
      },
      withSession: realDb.withSession?.bind(realDb),
      dump: realDb.dump?.bind(realDb),
    } as D1Database;

    try {
      expect(await callAction(server.auth.sendConfirmCode, undefined, ctx)).toEqual({ email: "owner@example.com" });
    } finally {
      env.DB = realDb;
    }

    expect(executedSql.filter((sql) => /\bFROM\s+(sessions|security_events|orders)\b/i.test(sql))).toEqual([]);
    expect(executedSql).toContain("SELECT email FROM users WHERE id = ?");
  });

  it("confirmCode handles wrong, expired, cross-user, and valid codes with session replacement", async () => {
    await d1.db
      .prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'other@example.com', X'0102', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
      )
      .run();

    const oldSession = await seedSession(OWNER_ID, "old-email-stepup");
    const issued = (await issueLoginToken(
      d1.db,
      { email: "owner@example.com", purpose: "signin", inviteHash: null },
      "browser-confirm",
    ))!;

    const { ctx, jar, deleted } = makeActionContext({
      session: oldSession,
      cookies: { [LOGIN_COOKIE]: "browser-confirm" },
    });

    // Wrong code
    await expect(
      callAction(server.auth.confirmCode, { code: issued.code === "ZZZZZZZZ" ? "YYYYYYYY" : "ZZZZZZZZ" }, ctx),
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "That code didn't match. Check it and try again.",
    });

    // Expired / missing browser cookie
    const noCookie = makeActionContext({ session: oldSession });
    await expect(callAction(server.auth.confirmCode, { code: issued.code }, noCookie.ctx)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "That code expired or had too many tries. Ask for a new one.",
    });

    // Another user's code
    const otherIssued = (await issueLoginToken(
      d1.db,
      { email: "other@example.com", purpose: "signin", inviteHash: null },
      "browser-other",
    ))!;
    const crossUser = makeActionContext({
      session: oldSession,
      cookies: { [LOGIN_COOKIE]: "browser-other" },
    });
    await expect(callAction(server.auth.confirmCode, { code: otherIssued.code }, crossUser.ctx)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "That code expired or had too many tries. Ask for a new one.",
    });

    // Valid code clears LOGIN_COOKIE and replaces session with method = 'email'
    expect(await callAction(server.auth.confirmCode, { code: issued.code }, ctx)).toEqual({ ok: true });
    expect(deleted.has(LOGIN_COOKIE)).toBe(true);
    expect(jar.get(SESSION_COOKIE)).toBeTruthy();

    const sessions = await d1.db
      .prepare("SELECT id_hash, method FROM sessions WHERE user_id = ?")
      .bind(OWNER_ID)
      .all<{ id_hash: string; method: string }>();
    expect(sessions.results).toHaveLength(1);
    expect(sessions.results[0].id_hash).not.toBe("old-email-stepup");
    expect(sessions.results[0].method).toBe("email");
  });
});

describe("passkey management and sign-out actions", () => {
  it("supports registerOptions, register, passkeys, renamePasskey, and deletePasskey", async () => {
    const stale = makeActionContext({ session: makeStaleSession() });
    await expect(callAction(server.auth.registerOptions, undefined, stale.ctx)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    const session = await seedSession(OWNER_ID, "pk-session");
    const { ctx, flushWaitUntil } = makeActionContext({ session, waitUntil });

    const regOpts = await callAction<PublicKeyCredentialCreationOptionsJSON>(
      server.auth.registerOptions,
      undefined,
      ctx,
    );
    expect(regOpts.challenge).toBeTruthy();

    const key = authenticator(RP_ID, ORIGIN);

    // Invalid registration -> BAD_REQUEST
    await expect(
      callAction(server.auth.register, { name: "Bad", response: key.register("wrong-challenge") }, ctx),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "That passkey couldn't be saved. Try again.",
    });

    // Valid registration -> returns passkey, records event, schedules notice via waitUntil
    const registered = await callAction<{ id: string; name: string }>(
      server.auth.register,
      { name: "Laptop", response: key.register(regOpts.challenge) },
      ctx,
    );
    expect(registered).toMatchObject({ id: key.id, name: "Laptop" });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushWaitUntil();
    expect(send).toHaveBeenCalledTimes(1);

    // passkeys lists the signed-in user's passkeys
    const listed = await callAction<{ id: string; name: string }[]>(server.auth.passkeys, undefined, ctx);
    expect(listed.map((p) => p.id)).toEqual([key.id]);

    // renamePasskey
    expect(await callAction(server.auth.renamePasskey, { id: key.id, name: "Work Mac" }, ctx)).toEqual({ ok: true });
    await expect(callAction(server.auth.renamePasskey, { id: "missing", name: "X" }, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // deletePasskey enforces step-up, handles NOT_FOUND, deletes key, and calls waitUntil
    await expect(callAction(server.auth.deletePasskey, { id: key.id }, stale.ctx)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(callAction(server.auth.deletePasskey, { id: "missing" }, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    send.mockClear();
    expect(await callAction(server.auth.deletePasskey, { id: key.id }, ctx)).toEqual({ ok: true });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flushWaitUntil();
    expect(send).toHaveBeenCalledTimes(1);

    expect(await callAction<unknown[]>(server.auth.passkeys, undefined, ctx)).toEqual([]);
  });

  it("signOut removes only the current session and clears SESSION_COOKIE", async () => {
    const s1 = await seedSession(OWNER_ID, "sess-1");
    await seedSession(OWNER_ID, "sess-2");

    const { ctx, jar, deleted } = makeActionContext({
      session: s1,
      cookies: { [SESSION_COOKIE]: "token-1" },
    });

    expect(await callAction(server.auth.signOut, undefined, ctx)).toEqual({ ok: true });
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(deleted.has(SESSION_COOKIE)).toBe(true);

    const remaining = await d1.db
      .prepare("SELECT id_hash FROM sessions WHERE user_id = ?")
      .bind(OWNER_ID)
      .all<{ id_hash: string }>();
    expect(remaining.results.map((r) => r.id_hash)).toEqual(["sess-2"]);
  });

  it("signOutEverywhere removes all sessions for the user and clears SESSION_COOKIE", async () => {
    const s1 = await seedSession(OWNER_ID, "sess-a");
    await seedSession(OWNER_ID, "sess-b");

    const { ctx, jar, deleted } = makeActionContext({
      session: s1,
      cookies: { [SESSION_COOKIE]: "token-a" },
    });

    expect(await callAction(server.auth.signOutEverywhere, undefined, ctx)).toEqual({ ok: true });
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(deleted.has(SESSION_COOKIE)).toBe(true);

    const remaining = await d1.db
      .prepare("SELECT count(*) AS n FROM sessions WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<number>("n");
    expect(remaining).toBe(0);
  });
});
