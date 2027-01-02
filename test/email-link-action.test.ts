import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { LOGIN_COOKIE, issueLoginToken } from "../src/lib/auth/email-link";
import { handleEmailLinkPage } from "../src/lib/auth/email-link-page";
import { LIMITS } from "../src/lib/limits";
import { localD1 } from "./helpers/d1";

const env = vi.hoisted(
  () =>
    ({
      RP_ID: "coffee.example.com",
      VERIFY_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
    }) as { RP_ID: string; DB: D1Database; VERIFY_LIMITER: RateLimit },
);
const waitUntil = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:workers", () => ({ env, waitUntil }));
vi.mock("astro:actions", () => ({
  defineAction: (action: object) => action,
  ActionError: class ActionError extends Error {
    code: string;
    constructor({ code, message }: { code: string; message?: string }) {
      super(message);
      this.code = code;
    }
  },
}));

import { server } from "../src/actions";

const OWNER = { email: "owner@example.com", purpose: "signin", inviteHash: null } as const;
const NEW_SIGNUP = { email: "new@example.com", purpose: "signup", inviteHash: null } as const;

type Handler<I, O> = { handler: (input: I, ctx: unknown) => Promise<O> };
const checkEmailLink = (
  server.auth.checkEmailLink as unknown as Handler<{ token: string }, { status: string; signup: boolean }>
).handler;
const consumeEmailLink = (
  server.auth.consumeEmailLink as unknown as Handler<
    { token: string; timeZone?: string },
    { ok: true; redirect: string; suggestPasskey: boolean } | { ok: false; reason: string; signup: boolean }
  >
).handler;
const redeemEmailCode = (
  server.auth.redeemEmailCode as unknown as Handler<
    { code: string; timeZone?: string },
    { isNew: boolean; suggestPasskey: boolean }
  >
).handler;

function makeCtx(browser?: string) {
  const jar = new Map<string, string>();
  if (browser) jar.set(LOGIN_COOKIE, browser);
  return {
    request: new Request("https://coffee.example.com/_actions/auth", { headers: { "user-agent": "Safari" } }),
    cookies: {
      get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
      set: (name: string, value: string) => jar.set(name, value),
      delete: (name: string) => jar.delete(name),
    },
    jar,
  };
}

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  await d1.db.batch(
    [
      "DELETE FROM login_tokens",
      "DELETE FROM passkeys",
      "DELETE FROM security_events",
      "DELETE FROM sessions",
      "DELETE FROM settings WHERE user_id = 0",
      "DELETE FROM users WHERE id > 1",
    ].map((sql) => d1.db.prepare(sql)),
  );
});

test("only the sign-up form, which shows the terms, can start a new account", async () => {
  await d1.db.prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')").run();
  const saved = { ...env };
  Object.assign(env, {
    ORIGIN: "http://localhost:4321",
    RP_ID: "localhost",
    EMAIL_LIMITER: { limit: async () => ({ success: true }) },
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const ask = async (input: object) => {
    waitUntil.mockClear();
    const { handler } = server.auth.requestEmailLink as unknown as Handler<object, { sent: boolean }>;
    const answer = await handler(input, makeCtx());
    await Promise.all(waitUntil.mock.calls.map(([work]) => work));
    return answer;
  };
  const issued = () => d1.db.prepare("SELECT count(*) AS n FROM login_tokens").first<number>("n");
  expect(await ask({ email: "new@example.com" })).toEqual({ sent: true });
  expect(await issued()).toBe(0);
  expect(await ask({ email: "new@example.com", signup: "1" })).toEqual({ sent: true });
  expect(await issued()).toBe(1);
  log.mockRestore();
  Object.assign(env, saved);
});

test("redeemEmailCode returns the same error for wrong, missing and expired codes", async () => {
  const issued = (await issueLoginToken(d1.db, OWNER, "browser-a"))!;
  const wrong = await redeemEmailCode(
    { code: issued.code === "ZZZZZZZZ" ? "YYYYYYYY" : "ZZZZZZZZ" },
    makeCtx("browser-a"),
  ).catch((e) => e);
  const missing = await redeemEmailCode({ code: "ZZZZZZZZ" }, makeCtx("browser-nobody")).catch((e) => e);
  const noCookie = await redeemEmailCode({ code: "ZZZZZZZZ" }, makeCtx(undefined)).catch((e) => e);

  const expiredIssued = (await issueLoginToken(d1.db, OWNER, "browser-expired", Date.now() - 20 * 60_000))!;
  const expired = await redeemEmailCode({ code: expiredIssued.code }, makeCtx("browser-expired")).catch((e) => e);

  for (const err of [wrong, missing, noCookie, expired]) {
    expect(err).toMatchObject({
      code: "UNAUTHORIZED",
      message: "That code didn't work. Check it, or ask for a new one.",
    });
  }

  const ctx = makeCtx("browser-a");
  expect(await redeemEmailCode({ code: issued.code }, ctx)).toEqual({ isNew: false, suggestPasskey: true });
  expect(ctx.jar.has(LOGIN_COOKIE)).toBe(false);
  expect(ctx.jar.size).toBe(1);
});

test("checkEmailLink reports status without consuming the token, and consumeEmailLink signs in once", async () => {
  const { token } = (await issueLoginToken(d1.db, OWNER, "browser-a"))!;

  expect(await checkEmailLink({ token }, makeCtx("browser-b"))).toEqual({ status: "other-browser", signup: false });
  expect(await checkEmailLink({ token }, makeCtx("browser-a"))).toEqual({ status: "same-browser", signup: false });
  expect(await checkEmailLink({ token: "missing" }, makeCtx("browser-a"))).toEqual({
    status: "expired",
    signup: false,
  });

  // Other browser cannot consume.
  expect(await consumeEmailLink({ token }, makeCtx("browser-b"))).toEqual({
    ok: false,
    reason: "expired",
    signup: false,
  });

  // Same browser consumes once and redirects to the queue with a passkey suggestion.
  const ctx = makeCtx("browser-a");
  expect(await consumeEmailLink({ token }, ctx)).toEqual({ ok: true, redirect: "/", suggestPasskey: true });
  expect(ctx.jar.has(LOGIN_COOKIE)).toBe(false);
  expect(ctx.jar.size).toBe(1);

  // Re-checking or re-consuming now reports expired.
  expect(await checkEmailLink({ token }, makeCtx("browser-a"))).toEqual({ status: "expired", signup: false });
  expect(await consumeEmailLink({ token }, makeCtx("browser-a"))).toEqual({
    ok: false,
    reason: "expired",
    signup: false,
  });
});

test("consumeEmailLink reports refused when sign-ups closed after the email went out", async () => {
  const { token } = (await issueLoginToken(d1.db, NEW_SIGNUP, "browser-new"))!;
  expect(await checkEmailLink({ token }, makeCtx("browser-new"))).toEqual({ status: "same-browser", signup: true });
  expect(await consumeEmailLink({ token }, makeCtx("browser-new"))).toEqual({
    ok: false,
    reason: "refused",
    signup: true,
  });
});

test("returning users with a passkey redirect to / without suggesting a passkey", async () => {
  await d1.db
    .prepare(
      "INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind("cred-1", 1, new Uint8Array([1, 2, 3]), 0, "[]", "Mac", "2026-12-23T12:00:00.000Z")
    .run();

  const linkIssued = (await issueLoginToken(d1.db, OWNER, "browser-link"))!;
  expect(await consumeEmailLink({ token: linkIssued.token }, makeCtx("browser-link"))).toEqual({
    ok: true,
    redirect: "/",
    suggestPasskey: false,
  });

  const codeIssued = (await issueLoginToken(d1.db, OWNER, "browser-code"))!;
  expect(await redeemEmailCode({ code: codeIssued.code }, makeCtx("browser-code"))).toEqual({
    isNew: false,
    suggestPasskey: false,
  });
});

test("signup links and codes route directly to / and suggest a passkey toast", async () => {
  await d1.db.prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')").run();

  const linkIssued = (await issueLoginToken(d1.db, NEW_SIGNUP, "browser-signup-link"))!;
  expect(await consumeEmailLink({ token: linkIssued.token }, makeCtx("browser-signup-link"))).toEqual({
    ok: true,
    redirect: "/",
    suggestPasskey: true,
  });

  const codeIssued = (await issueLoginToken(
    d1.db,
    { email: "new2@example.com", purpose: "signup", inviteHash: null },
    "browser-signup-code",
  ))!;
  expect(await redeemEmailCode({ code: codeIssued.code }, makeCtx("browser-signup-code"))).toEqual({
    isNew: true,
    suggestPasskey: true,
  });
});

test("the no-JavaScript form post sends a new sign-up directly to the queue", async () => {
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  await d1.db.prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')").run();
  const { token } = (await issueLoginToken(d1.db, NEW_SIGNUP, "browser-signup-form"))!;
  const astro = {
    ...makeCtx("browser-signup-form"),
    url: new URL("https://coffee.example.com/signup/email"),
    request: new Request("https://coffee.example.com/signup/email", {
      method: "POST",
      body: new URLSearchParams({ t: token }),
    }),
    locals: {},
    redirect: (location: string, status: number) => new Response(null, { status, headers: { location } }),
  };

  const result = await handleEmailLinkPage(astro as never, true);
  vi.unstubAllGlobals();

  const response = "response" in result ? result.response : undefined;
  expect([response?.status, response?.headers.get("location")]).toEqual([303, "/"]);
  expect(astro.jar.has(LOGIN_COOKIE)).toBe(false);
  expect(astro.jar.size).toBe(1);
});

test("the no-JavaScript form post sends a returning member to the queue", async () => {
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  const { token } = (await issueLoginToken(d1.db, OWNER, "browser-form"))!;
  const astro = {
    ...makeCtx("browser-form"),
    url: new URL("https://coffee.example.com/login/email"),
    request: new Request("https://coffee.example.com/login/email", {
      method: "POST",
      body: new URLSearchParams({ t: token }),
    }),
    locals: {},
    redirect: (location: string, status: number) => new Response(null, { status, headers: { location } }),
  };

  const result = await handleEmailLinkPage(astro as never, false);
  vi.unstubAllGlobals();

  const response = "response" in result ? result.response : undefined;
  expect([response?.status, response?.headers.get("location")]).toEqual([303, "/"]);
  expect(astro.jar.has(LOGIN_COOKIE)).toBe(false);
  expect(astro.jar.size).toBe(1);
  const event = await d1.db
    .prepare("SELECT user_id, kind FROM security_events WHERE user_id = ? AND kind = ?")
    .bind(1, "signin_email")
    .first<{ user_id: number; kind: string }>();
  expect(event).toEqual({ user_id: 1, kind: "signin_email" });
});

test("handleEmailLinkPage enforces VERIFY_LIMITER on POST and ignores GET ?t=", async () => {
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  const originalLimiter = env.VERIFY_LIMITER;
  env.VERIFY_LIMITER = { limit: async () => ({ success: false }) } as RateLimit;
  try {
    const postAstro = {
      ...makeCtx("browser-limit"),
      url: new URL("https://coffee.example.com/login/email"),
      request: new Request("https://coffee.example.com/login/email", {
        method: "POST",
        body: new URLSearchParams({ t: "some-token" }),
      }),
      locals: {},
      redirect: (location: string, status: number) => new Response(null, { status, headers: { location } }),
    };
    const postResult = await handleEmailLinkPage(postAstro as never, false);
    expect("response" in postResult && postResult.response.status).toBe(429);

    const getAstro = {
      ...makeCtx("browser-limit"),
      url: new URL("https://coffee.example.com/login/email?t=some-token"),
      request: new Request("https://coffee.example.com/login/email?t=some-token"),
      locals: {},
      response: { headers: new Headers() },
      redirect: (location: string, status: number) => new Response(null, { status, headers: { location } }),
    };
    const getResult = await handleEmailLinkPage(getAstro as never, false);
    expect(getResult).toEqual({ view: "checking", signup: false, preview: false });
  } finally {
    env.VERIFY_LIMITER = originalLimiter;
    vi.unstubAllGlobals();
  }
});

test("sendConfirmCode returns TOO_MANY_REQUESTS when hourly email limit is hit", async () => {
  const saved = { ...env };
  const send = vi.fn(async () => ({}));
  Object.assign(env, {
    ORIGIN: "https://coffee.example.com",
    RP_ID: "coffee.example.com",
    MAIL_FROM: "coffee@example.com",
    EMAIL: { send },
    EMAIL_LIMITER: { limit: async () => ({ success: true }) },
  });
  try {
    const hourKey = `email:0:${new Date().toISOString().slice(0, 13)}`;
    await d1.db
      .prepare(
        "INSERT INTO usage_counters (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      )
      .bind(hourKey, LIMITS.emailsPerHour)
      .run();

    const { handler } = server.auth.sendConfirmCode as unknown as Handler<undefined, { email: string }>;
    const err = await handler(undefined, {
      ...makeCtx("browser-confirm-limit"),
      locals: { session: { userId: 1, idHash: "s1", method: "passkey", recent: true } },
    }).catch((e) => e);

    expect(err).toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(send).not.toHaveBeenCalled();
  } finally {
    await d1.db.prepare("DELETE FROM usage_counters").run();
    Object.assign(env, saved);
  }
});

test("sendConfirmCode logs redacted errors and returns SERVICE_UNAVAILABLE on non-limit failures", async () => {
  const saved = { ...env };
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const realDb = d1.db;
  const failingDb = {
    prepare: (sql: string) => {
      if (sql.includes("usage_counters")) {
        return {
          bind: () => ({
            first: async () => {
              throw Object.assign(new Error("D1 unavailable for owner@example.com"), { code: "D1_ERR" });
            },
          }),
        };
      }
      return realDb.prepare(sql);
    },
    batch: (stmts: D1PreparedStatement[]) => realDb.batch(stmts),
  } as unknown as D1Database;

  Object.assign(env, {
    DB: failingDb,
    ORIGIN: "https://coffee.example.com",
    RP_ID: "coffee.example.com",
    MAIL_FROM: "coffee@example.com",
    EMAIL: { send: vi.fn(async () => ({})) },
    EMAIL_LIMITER: { limit: async () => ({ success: true }) },
  });
  try {
    const { handler } = server.auth.sendConfirmCode as unknown as Handler<undefined, { email: string }>;
    const err = await handler(undefined, {
      ...makeCtx("browser-confirm-d1"),
      locals: { session: { userId: 1, idHash: "s1", method: "passkey", recent: true } },
    }).catch((e) => e);

    expect(err).toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(vi.mocked(errorSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        event: "confirm_code_email_failed",
        errorName: "Error",
        errorCode: "D1_ERR",
        errorMessage: "D1 unavailable for [address]",
      }),
    );
    for (const call of errorSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("owner@example.com");
    }
  } finally {
    errorSpy.mockRestore();
    Object.assign(env, saved);
  }
});

test("handleEmailLinkPage returns 400 for malformed multipart payloads and 413 for oversized payloads", async () => {
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  try {
    const malformedAstro = {
      ...makeCtx("browser-bad"),
      url: new URL("https://coffee.example.com/login/email"),
      request: new Request("https://coffee.example.com/login/email", {
        method: "POST",
        body: "broken multipart",
        headers: { "Content-Type": "multipart/form-data; boundary=broken" },
      }),
      locals: {},
      redirect: (location: string, status: number) => new Response(null, { status, headers: { location } }),
    };
    const malformedResult = await handleEmailLinkPage(malformedAstro as never, false);
    expect("response" in malformedResult && malformedResult.response.status).toBe(400);

    const oversizedAstro = {
      ...makeCtx("browser-big"),
      url: new URL("https://coffee.example.com/login/email"),
      request: new Request("https://coffee.example.com/login/email", {
        method: "POST",
        body: "x".repeat(20 * 1024),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      }),
      locals: {},
      redirect: (location: string, status: number) => new Response(null, { status, headers: { location } }),
    };
    const oversizedResult = await handleEmailLinkPage(oversizedAstro as never, false);
    expect("response" in oversizedResult && oversizedResult.response.status).toBe(413);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("requestEmailLink maps only DbError from whenEmailWorks to SERVICE_UNAVAILABLE and does not leak raw D1 errors", async () => {
  const saved = { ...env };
  const { handler } = server.auth.requestEmailLink as unknown as Handler<object, { sent: boolean }>;
  Object.assign(env, {
    ORIGIN: "http://localhost:4321",
    RP_ID: "localhost",
    EMAIL_LIMITER: { limit: async () => ({ success: true }) },
  });
  try {
    // When email is paused (DbError), it maps to SERVICE_UNAVAILABLE.
    await d1.db
      .prepare(
        "INSERT INTO settings (user_id, key, value) VALUES (0, 'email_paused_until', '2099-01-01T00:00:00.000Z')",
      )
      .run();
    const pausedErr = await handler({ email: "owner@example.com" }, makeCtx()).catch((e) => e);
    expect(pausedErr).toMatchObject({
      code: "SERVICE_UNAVAILABLE",
      message: expect.stringContaining("sent all the emails"),
    });

    // When D1 throws a raw error, it is logged as server.error and sanitized to INTERNAL_SERVER_ERROR without leaking err.message.
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const rawD1Error = new Error("D1_ERROR: SQLITE_CORRUPT internal table details");
    env.DB = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            throw rawD1Error;
          },
        }),
      }),
    } as unknown as D1Database;
    try {
      const rawErr = await handler({ email: "owner@example.com" }, makeCtx()).catch((e) => e);
      expect(rawErr).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong. Try again in a moment.",
      });
      expect(rawErr.message).not.toContain("SQLITE_CORRUPT");
      expect(errSpy).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(errSpy.mock.calls[0]?.[0]))).toMatchObject({
        event: "server.error",
        errorName: "Error",
      });
    } finally {
      errSpy.mockRestore();
    }
  } finally {
    Object.assign(env, saved);
  }
});
