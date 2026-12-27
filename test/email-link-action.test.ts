import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { LOGIN_COOKIE, issueLoginToken } from "../src/lib/auth/email-link";
import { localD1 } from "./helpers/d1";

const env = vi.hoisted(() => ({ RP_ID: "coffee.example.com" }) as { RP_ID: string; DB: D1Database });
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
    { ok: true; redirect: string } | { ok: false; reason: string; signup: boolean }
  >
).handler;
const redeemEmailCode = (
  server.auth.redeemEmailCode as unknown as Handler<{ code: string; timeZone?: string }, { isNew: boolean }>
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
  expect(await redeemEmailCode({ code: issued.code }, ctx)).toEqual({ isNew: false });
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

  // Same browser consumes once and redirects.
  const ctx = makeCtx("browser-a");
  expect(await consumeEmailLink({ token }, ctx)).toEqual({ ok: true, redirect: "/settings/account?from=email" });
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
