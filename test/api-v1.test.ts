import { LIMITS } from "../src/lib/limits";
import { MAX_BACKUP_BYTES } from "../src/shared/backup";
import { serveBagImageFast } from "../src/lib/bag-image-cache";
import { storeBagImageBytes } from "../src/lib/scrape-image";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleApi, type ApiEnv } from "../src/lib/api/v1";
import { createBearerSession, SESSION_COOKIE } from "../src/lib/auth/sessions";
import { sha256 } from "../src/lib/auth/crypto";
import { dataContext } from "../src/lib/data-context";
import { hashInvite, OWNER_ID, SYSTEM_ID } from "../src/lib/auth/users";
import { authenticator } from "./helpers/authenticator";
import { localD1 } from "./helpers/d1";
import { backdateSyncRows, withFakeDate } from "./helpers/timing";

let d1: Awaited<ReturnType<typeof localD1>>;
let env: ApiEnv;
let token: string;
const deferred: Promise<unknown>[] = [];
const settle = () => Promise.all(deferred.splice(0));

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 8, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
const HEIC = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypheic"), 0, 0, 0, 0]);

beforeAll(async () => {
  d1 = await localD1();
  env = {
    DB: d1.db,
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
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  await d1.reset();
  await d1.db.batch([
    d1.db.prepare("DELETE FROM devices"),
    d1.db.prepare("DELETE FROM sessions"),
    d1.db.prepare("DELETE FROM login_tokens"),
  ]);
  token = (await createBearerSession(d1.db, OWNER_ID, "passkey", "Test iPhone")).token;
});

function api(path: string, init: RequestInit & { json?: unknown; auth?: string | null } = {}) {
  const { json, auth = token, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (auth) headers.set("Authorization", `Bearer ${auth}`);
  if (json !== undefined) headers.set("Content-Type", "application/json");
  const request = new Request(`https://offroast.example/api/v1${path}`, {
    ...rest,
    headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  return handleApi(
    request,
    env,
    (userId) => dataContext(env, userId),
    (work) => deferred.push(work),
  );
}

describe("api v1 auth", () => {
  it("says its version without a token", async () => {
    const res = await api("", { auth: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: 1 });
  });

  it("refuses data without a bearer token, and refuses a cookie session's id", async () => {
    const none = await api("/bags", { auth: null });
    expect(none.status).toBe(401);
    expect(none.headers.get("WWW-Authenticate")).toContain("Bearer");
    expect(await none.json()).toEqual({ error: { code: "UNAUTHORIZED", message: "Sign in again." } });

    const cookieId = "c".repeat(43);
    await d1.db
      .prepare(
        "INSERT INTO sessions (id_hash, method, created_at, expires_at, kind) VALUES (?, 'passkey', ?, ?, 'cookie')",
      )
      .bind(await sha256(cookieId), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString())
      .run();
    expect((await api("/bags", { auth: cookieId })).status).toBe(401);
  });

  it("signs in by emailed code with no cookie, then signs out", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const asked = await api("/auth/email", { method: "POST", auth: null, json: { email: "Owner@Example.com" } });
    const { request } = (await asked.json()) as { request: string };
    await settle();
    const entry = JSON.parse(String(log.mock.calls.at(-1)?.[0])) as { code: string; message: string };
    expect(entry.message).toContain(`Sign-in code: ${entry.code}`);
    const code = entry.code;
    log.mockRestore();
    expect(request.length).toBeGreaterThan(20);
    expect(code).toMatch(/^[0-9A-Z]{8}$/);

    const wrong = await api("/auth/email/verify", { method: "POST", auth: null, json: { request, code: "AAAAAAAA" } });
    expect(wrong.status).toBe(401);
    // Someone without an account never gets a code, and must not be told apart.
    const { request: nobody } = (await (
      await api("/auth/email", { method: "POST", auth: null, json: { email: "someone@else.com" } })
    ).json()) as { request: string };
    await settle();
    const none = await api("/auth/email/verify", {
      method: "POST",
      auth: null,
      json: { request: nobody, code: "AAAAAAAA" },
    });
    expect([none.status, await none.json()]).toEqual([wrong.status, await wrong.json()]);

    const ok = await api("/auth/email/verify", {
      method: "POST",
      auth: null,
      json: { request, code, device: "iPhone" },
    });
    expect(ok.status).toBe(201);
    const session = (await ok.json()) as { token: string; expires_at: string };
    expect((await api("/auth/session", { auth: session.token })).status).toBe(200);

    expect((await api("/auth/signout", { method: "POST", auth: session.token })).status).toBe(204);
    expect((await api("/auth/session", { auth: session.token })).status).toBe(401);
  });

  it("sends no email until an app is set up", async () => {
    const { APPLE_APP_IDS } = env;
    env.APPLE_APP_IDS = undefined;
    const res = await api("/auth/email", { method: "POST", auth: null, json: { email: "owner@example.com" } });
    env.APPLE_APP_IDS = APPLE_APP_IDS;
    expect(res.status).toBe(404);
    expect(deferred).toHaveLength(0);
  });

  it("answers any email the same way and only mails addresses with an account", async () => {
    const res = await api("/auth/email", { method: "POST", auth: null, json: { email: "someone@else.com" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("request");
    await settle();
    const { n } = (await d1.db.prepare("SELECT COUNT(*) AS n FROM login_tokens").first<{ n: number }>())!;
    expect(n).toBe(0);
  });
});

describe("api v1 passkeys", () => {
  it("registers a passkey, logs the audit event, queues a notice, and rejects invalid attestation", async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    const origEmail = env.EMAIL;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    env.EMAIL = { send: vi.fn(async (mail) => void sent.push(mail)) } as unknown as SendEmail;
    try {
      const optsRes = await api("/auth/passkeys/options", { method: "POST" });
      expect(optsRes.status).toBe(200);
      const opts = (await optsRes.json()) as { challenge: string; rp: { id: string } };
      expect(opts.challenge).toBeTruthy();
      expect(opts.rp.id).toBe(env.RP_ID);

      const key = authenticator(env.RP_ID, env.ORIGIN);
      const createdRes = await api("/auth/passkeys", {
        method: "POST",
        json: { name: "MacBook Pro", response: key.register(opts.challenge) },
      });
      expect(createdRes.status).toBe(201);
      const passkey = (await createdRes.json()) as {
        id: string;
        name: string;
        createdAt: string;
        lastUsedAt: string | null;
      };
      expect(passkey).toEqual({
        id: key.id,
        name: "MacBook Pro",
        createdAt: expect.any(String),
        lastUsedAt: null,
      });

      const event = await d1.db
        .prepare("SELECT kind, label FROM security_events WHERE user_id = ? AND kind = 'passkey_added'")
        .bind(OWNER_ID)
        .first<{ kind: string; label: string | null }>();
      expect(event).toEqual({ kind: "passkey_added", label: "MacBook Pro" });

      expect(deferred).toHaveLength(1);
      await settle();
      expect(sent).toHaveLength(1);
      expect(sent[0]!.to).toBe("owner@example.com");

      // Invalid attestation (wrong challenge / bad payload) returns 400 and queues no notice.
      const badOpts = (await (await api("/auth/passkeys/options", { method: "POST" })).json()) as { challenge: string };
      const badKey = authenticator(env.RP_ID, "https://wrong.example");
      const badRes = await api("/auth/passkeys", {
        method: "POST",
        json: { name: "Bad Key", response: badKey.register(badOpts.challenge) },
      });
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
      expect(deferred).toHaveLength(0);
    } finally {
      env.EMAIL = origEmail;
      warn.mockRestore();
    }
  });

  it("authenticates with a registered passkey, rejects bad assertions, and enforces rate limiters", async () => {
    const origSignInLimiter = env.SIGN_IN_LIMITER;
    const origVerifyLimiter = env.VERIFY_LIMITER;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const regOpts = (await (await api("/auth/passkeys/options", { method: "POST" })).json()) as { challenge: string };
      const key = authenticator(env.RP_ID, env.ORIGIN);
      expect(
        (
          await api("/auth/passkeys", {
            method: "POST",
            json: { name: "iPhone", response: key.register(regOpts.challenge) },
          })
        ).status,
      ).toBe(201);
      await settle();

      const authOptsRes = await api("/auth/passkey/options", { method: "POST", auth: null });
      expect(authOptsRes.status).toBe(200);
      const authOpts = (await authOptsRes.json()) as { challenge: string; rpId: string };
      expect(authOpts.challenge).toBeTruthy();
      expect(authOpts.rpId).toBe(env.RP_ID);

      const signedInRes = await api("/auth/passkey", {
        method: "POST",
        auth: null,
        json: { response: key.signIn(authOpts.challenge), device: "iPhone 17" },
      });
      expect(signedInRes.status).toBe(201);
      const session = (await signedInRes.json()) as { token: string; expires_at: string };
      expect(session.token.length).toBeGreaterThan(20);

      const sessionInfo = await api("/auth/session", { auth: session.token });
      expect(sessionInfo.status).toBe(200);
      expect(await sessionInfo.json()).toMatchObject({ method: "passkey" });

      const signinEvent = await d1.db
        .prepare("SELECT kind, label FROM security_events WHERE user_id = ? AND kind = 'signin_passkey'")
        .bind(OWNER_ID)
        .first<{ kind: string; label: string | null }>();
      expect(signinEvent).toEqual({ kind: "signin_passkey", label: "iPhone 17" });

      // Bad assertion (wrong origin/challenge) returns 401.
      const badOpts = (await (await api("/auth/passkey/options", { method: "POST", auth: null })).json()) as {
        challenge: string;
      };
      const badRes = await api("/auth/passkey", {
        method: "POST",
        auth: null,
        json: { response: key.signIn(`${badOpts.challenge}-wrong`) },
      });
      expect(badRes.status).toBe(401);
      expect(await badRes.json()).toMatchObject({ error: { code: "UNAUTHORIZED" } });

      // SIGN_IN_LIMITER returning { success: false } blocks /auth/passkey/options with 429.
      env.SIGN_IN_LIMITER = { limit: async () => ({ success: false }) } as RateLimit;
      const limitedOpts = await api("/auth/passkey/options", { method: "POST", auth: null });
      expect(limitedOpts.status).toBe(429);
      expect(await limitedOpts.json()).toMatchObject({ error: { code: "TOO_MANY_REQUESTS" } });

      // VERIFY_LIMITER returning { success: false } blocks /auth/passkey with 429.
      env.VERIFY_LIMITER = { limit: async () => ({ success: false }) } as RateLimit;
      const limitedVerify = await api("/auth/passkey", {
        method: "POST",
        auth: null,
        json: { response: key.signIn(badOpts.challenge) },
      });
      expect(limitedVerify.status).toBe(429);
      expect(await limitedVerify.json()).toMatchObject({ error: { code: "TOO_MANY_REQUESTS" } });
    } finally {
      env.SIGN_IN_LIMITER = origSignInLimiter;
      env.VERIFY_LIMITER = origVerifyLimiter;
      warn.mockRestore();
    }
  });
});

describe("api v1 export", () => {
  it("downloads the member's data as the website does, and takes the same choices", async () => {
    const added = await api("/bags", { method: "POST", json: { name: "Lot 7" } });
    expect(added.status).toBe(201);
    const res = await api("/export");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename=".+\.json"$/);
    expect(await res.text()).toContain("Lot 7");

    const bad = await api("/export?from=yesterday");
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: { code: "BAD_REQUEST", message: 'Use a YYYY-MM-DD date for "from".' } });
  });

  it("needs a recent sign-in", async () => {
    await d1.db.prepare("UPDATE sessions SET created_at = '2026-01-01T00:00:00.000Z'").run();
    const res = await api("/export");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  });
});

describe("api v1 accounts", () => {
  const open = (mode: string) =>
    d1.db.prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', ?)").bind(mode).run();
  const ask = (json: Record<string, unknown>) => api("/auth/email", { method: "POST", auth: null, json });
  const tokens = () => d1.db.prepare("SELECT count(*) AS n FROM login_tokens").first("n");
  afterEach(async () => {
    vi.restoreAllMocks();
    env.TURNSTILE_SITE_KEY = undefined;
    env.TURNSTILE_SECRET_KEY = undefined;
    await d1.db.batch(
      ["DELETE FROM settings WHERE user_id = 0", "DELETE FROM invites", "DELETE FROM users WHERE id > 1"].map((sql) =>
        d1.db.prepare(sql),
      ),
    );
  });

  /** Asks for a code, then returns it from the local log, or null if none was sent. */
  async function signUp(json: Record<string, unknown>) {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { request } = (await (await ask(json)).json()) as { request: string };
    await settle();
    const line = log.mock.calls.map((call) => String(call[0])).find((text) => text.includes("auth.local_signin_code"));
    log.mockRestore();
    return line ? { request, code: (JSON.parse(line) as { code: string }).code } : null;
  }

  const verify = (json: { request: string; code: string }) =>
    api("/auth/email/verify", { method: "POST", auth: null, json });

  it("doesn't create one unless the app says it showed the sign-up screen", async () => {
    await open("open");
    for (const extra of [{}, { signup: false }]) {
      expect((await ask({ email: "someone@else.com", ...extra })).status).toBe(200);
    }
    await settle();
    expect(await tokens()).toBe(0);
  });

  it("creates one after an emailed code while sign-ups are open", async () => {
    await open("open");
    const sent = await signUp({ email: "New@Else.com", signup: true });
    const res = await verify(sent!);
    expect(res.status).toBe(201);
    const { token: session } = (await res.json()) as { token: string };
    expect(await (await api("/account", { auth: session })).json()).toMatchObject({ email: "new@else.com" });
  });

  it("needs a valid invite when sign-ups are by invite", async () => {
    await open("invite");
    await d1.db
      .prepare("INSERT INTO invites (code_hash, max_uses, created_at) VALUES (?, 1, '')")
      .bind(await hashInvite("ABCD-2345"))
      .run();
    expect(await signUp({ email: "a@else.com", signup: true, invite: "WRONG-999" })).toBeNull();
    const sent = await signUp({ email: "a@else.com", signup: true, invite: "abcd2345" });
    expect((await verify(sent!)).status).toBe(201);
    expect(await d1.db.prepare("SELECT uses FROM invites").first("uses")).toBe(1);
  });

  it("sends nothing while sign-ups are closed", async () => {
    expect((await ask({ email: "someone@else.com", signup: true })).status).toBe(200);
    await settle();
    expect(await tokens()).toBe(0);
  });

  it("refuses a sign-up that fails the spam check, without looking at the address", async () => {
    await open("open");
    env.TURNSTILE_SECRET_KEY = "secret";
    const check = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ success: false }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const extra of [{}, { turnstile_token: "bad" }]) {
      for (const email of ["owner@example.com", "someone@else.com"]) {
        expect((await ask({ email, signup: true, ...extra })).status).toBe(403);
      }
    }
    expect(check).toHaveBeenCalledTimes(2);
    expect(deferred).toHaveLength(0);
  });

  it("lets a sign-up through with a token from this site's form", async () => {
    await open("open");
    env.TURNSTILE_SECRET_KEY = "secret";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ success: true, action: "sign-in", hostname: "offroast.example" }),
    );
    expect(await signUp({ email: "new@else.com", signup: true, turnstile_token: "good" })).not.toBeNull();
  });

  it("refuses sign-ups while they're paused, and says so", async () => {
    await open("open");
    const later = new Date(Date.now() + 3_600_000).toISOString();
    await d1.db
      .prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'email_quota', ?)")
      .bind(JSON.stringify({ quota: 1000, sent: 750, resets_at: later }))
      .run();
    expect((await ask({ email: "new@else.com", signup: true })).status).toBe(503);
    expect(deferred).toHaveLength(0);
    expect(await (await api("/auth/signup", { auth: null })).json()).toMatchObject({ paused: true });
  });

  it("answers nothing about sign-up until an app is set up", async () => {
    const { APPLE_APP_IDS } = env;
    env.APPLE_APP_IDS = undefined;
    const res = await api("/auth/signup", { auth: null });
    env.APPLE_APP_IDS = APPLE_APP_IDS;
    expect(res.status).toBe(404);
  });

  it("tells an app how to show sign-up", async () => {
    await open("invite");
    expect(await (await api("/auth/signup", { auth: null })).json()).toEqual({
      mode: "invite",
      paused: false,
      paused_until: null,
      site_key: null,
    });

    env.TURNSTILE_SITE_KEY = "site-key-123";
    expect(await (await api("/auth/signup", { auth: null })).json()).toMatchObject({ site_key: null });

    env.TURNSTILE_SECRET_KEY = "secret-key-456";
    expect(await (await api("/auth/signup", { auth: null })).json()).toMatchObject({ site_key: "site-key-123" });
  });

  it("returns 503 with no deferred work when email sending is paused", async () => {
    const later = new Date(Date.now() + 3_600_000).toISOString();
    await d1.db
      .prepare("INSERT INTO settings (user_id, key, value) VALUES (?, 'email_paused_until', ?)")
      .bind(SYSTEM_ID, later)
      .run();
    const res = await ask({ email: "owner@example.com" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "SERVICE_UNAVAILABLE" } });
    expect(deferred).toHaveLength(0);
  });

  it("returns 429 with no deferred work when EMAIL_LIMITER rejects a request", async () => {
    const origLimiter = env.EMAIL_LIMITER;
    env.EMAIL_LIMITER = { limit: async () => ({ success: false }) } as RateLimit;
    try {
      const res = await ask({ email: "owner@example.com" });
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ error: { code: "TOO_MANY_REQUESTS" } });
      expect(deferred).toHaveLength(0);
    } finally {
      env.EMAIL_LIMITER = origLimiter;
    }
  });
});

describe("api v1 account management", () => {
  it("updates a valid IANA time zone and rejects invalid ones", async () => {
    const ok = await api("/account", { method: "PATCH", json: { time_zone: "Asia/Tokyo" } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ time_zone: "Asia/Tokyo" });
    expect(await d1.db.prepare("SELECT time_zone FROM users WHERE id = ?").bind(OWNER_ID).first("time_zone")).toBe(
      "Asia/Tokyo",
    );

    const bad = await api("/account", { method: "PATCH", json: { time_zone: "Mars/Olympus" } });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
  });

  it("returns 404 from POST /account/keep when deletion is not scheduled", async () => {
    const res = await api("/account/keep", { method: "POST" });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(deferred).toHaveLength(0);
  });

  it("requests and verifies an email change, rejecting invalid, duplicate, and wrong-code inputs", async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    const origEmail = env.EMAIL;
    env.EMAIL = { send: vi.fn(async (mail) => void sent.push(mail)) } as unknown as SendEmail;
    try {
      const invalid = await api("/account/email", { method: "POST", json: { email: "not-an-email" } });
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });

      const duplicate = await api("/account/email", { method: "POST", json: { email: "owner@example.com" } });
      expect(duplicate.status).toBe(409);
      expect(await duplicate.json()).toMatchObject({ error: { code: "CONFLICT" } });

      const noPending = await api("/account/email/verify", { method: "POST", json: { code: "AAAAAAAA" } });
      expect(noPending.status).toBe(400);
      expect(await noPending.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });

      const requested = await api("/account/email", { method: "POST", json: { email: "NewOwner@Example.com" } });
      expect(requested.status).toBe(204);
      expect(deferred).toHaveLength(1);
      await settle();
      expect(sent).toHaveLength(1);
      expect(sent[0]!.to).toBe("newowner@example.com");
      const code = /\n([2-9A-Z]{8})\n/.exec(sent[0]!.text)![1];

      const wrong = await api("/account/email/verify", { method: "POST", json: { code: "WRONGWRO" } });
      expect(wrong.status).toBe(400);
      expect(await wrong.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });

      const confirmed = await api("/account/email/verify", { method: "POST", json: { code } });
      expect(confirmed.status).toBe(200);
      expect(await confirmed.json()).toEqual({ email: "newowner@example.com" });
      expect(await d1.db.prepare("SELECT email FROM users WHERE id = ?").bind(OWNER_ID).first("email")).toBe(
        "newowner@example.com",
      );
      expect(deferred).toHaveLength(1);
      await settle();
      expect(
        sent
          .slice(1)
          .map((m) => m.to)
          .sort(),
      ).toEqual(["newowner@example.com", "owner@example.com"]);
    } finally {
      env.EMAIL = origEmail;
    }
  });

  it("revokes an owned session by id and returns 404 for an unknown session id", async () => {
    const other = await createBearerSession(d1.db, OWNER_ID, "email", "iPad");
    const otherId = await sha256(other.token);

    expect((await api("/auth/session", { auth: other.token })).status).toBe(200);

    const revoked = await api(`/account/sessions/${otherId}`, { method: "DELETE" });
    expect(revoked.status).toBe(204);
    expect((await api("/auth/session", { auth: other.token })).status).toBe(401);
    expect((await api("/auth/session")).status).toBe(200);

    const missing = await api("/account/sessions/nonexistent-session-id", { method: "DELETE" });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });
});

describe("api v1 email limit", () => {
  it("answers the same for a member and a stranger who ask over and over, and only emails the member", async () => {
    const send = vi.fn(async () => ({}));
    const quiet = (["log", "warn"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const start = Date.now();
    const saved = { ...env };
    let hits: number[] = [];
    // What cloudflare.config.ts sets up: 5 a minute.
    const limit = async () => {
      hits = [...hits.filter((t) => t > Date.now() - 60_000), Date.now()];
      return { success: hits.length <= 5 };
    };
    Object.assign(env, { RP_ID: "offroast.example", EMAIL: { send }, EMAIL_LIMITER: { limit } });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const run = async (email: string) => {
        hits = [];
        await d1.db.batch(
          [
            "DELETE FROM login_tokens",
            "DELETE FROM usage_counters",
            "DELETE FROM settings WHERE user_id = 0",
            "INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')",
          ].map((sql) => d1.db.prepare(sql)),
        );
        const statuses: number[] = [];
        let refused = "";
        for (let i = 0; i < 160; i++) {
          vi.setSystemTime(start + i * 6000);
          const res = await api("/auth/email", { method: "POST", auth: null, json: { email } });
          statuses.push(res.status);
          if (res.status === 429) refused = await res.text();
          await settle();
        }
        const value = await d1.db
          .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'email_quota'")
          .first<string>("value");
        return { sent: value ? JSON.parse(value).sent : 0, seen: { statuses, refused } };
      };
      const member = await run("owner@example.com");
      const stranger = await run("someone@else.com");
      expect(stranger.seen).toEqual(member.seen);
      expect([member.sent, stranger.sent]).toEqual([5, 0]);
      expect(member.seen.refused).toContain("Too many tries from your network");
      expect(send).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
      Object.assign(env, saved);
      quiet.forEach((spy) => {
        spy.mockRestore();
      });
      await d1.db.prepare("DELETE FROM settings WHERE user_id = 0").run();
    }
  }, 30_000);
});

describe("api v1 bags", () => {
  it("creates, reads, updates and deletes a bag as plain JSON", async () => {
    const created = await api("/bags", {
      method: "POST",
      json: { name: "Kamwangi", roaster: "Onyx", roast_date: "2026-12-01" },
    });
    expect(created.status).toBe(201);
    const bag = (await created.json()) as { id: number; name: string; roaster: { name: string } };
    expect(bag.roaster.name).toBe("Onyx");

    const got = await api(`/bags/${bag.id}`, { headers: { "X-Client-Date": "2026-12-11" } });
    expect(((await got.json()) as { days_rested: number }).days_rested).toBe(10);

    const patched = await api(`/bags/${bag.id}`, { method: "PATCH", json: { name: "Kamwangi AA" } });
    expect(((await patched.json()) as { name: string }).name).toBe("Kamwangi AA");

    expect((await api(`/bags?state=sealed`).then((r) => r.json())) as unknown[]).toHaveLength(1);
    expect((await api(`/bags/${bag.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await api(`/bags/${bag.id}`)).status).toBe(404);
  });

  it("paginates GET /api/v1/bags with limit and offset while keeping unfiltered responses backward-compatible", async () => {
    const dates = ["2026-12-01", "2026-12-05", "2026-12-10", "2026-12-15", "2026-12-20"];
    for (let i = 0; i < dates.length; i++) {
      const res = await api("/bags", {
        method: "POST",
        json: { name: `Bag ${i + 1}`, state: i % 2 === 0 ? "sealed" : "open", roast_date: dates[i] },
      });
      expect(res.status).toBe(201);
    }

    const all = (await (await api("/bags")).json()) as { id: number; name: string }[];
    expect(Array.isArray(all)).toBe(true);
    expect(all).toHaveLength(5);

    const page1 = (await (await api("/bags?limit=2&offset=0")).json()) as { id: number; name: string }[];
    const page2 = (await (await api("/bags?limit=2&offset=2")).json()) as { id: number; name: string }[];
    const page3 = (await (await api("/bags?limit=2&offset=4")).json()) as { id: number; name: string }[];
    expect(page1.map((b) => b.name)).toEqual(["Bag 5", "Bag 4"]);
    expect(page2.map((b) => b.name)).toEqual(["Bag 3", "Bag 2"]);
    expect(page3.map((b) => b.name)).toEqual(["Bag 1"]);

    const filteredSlice = (await (await api("/bags?state=sealed&limit=2&offset=1")).json()) as { name: string }[];
    expect(filteredSlice.map((b) => b.name)).toEqual(["Bag 3", "Bag 1"]);

    for (const bad of ["/bags?limit=0", "/bags?limit=-5", "/bags?limit=201", "/bags?offset=-1", "/bags?limit=abc"]) {
      expect((await api(bad)).status, bad).toBe(400);
    }
  });

  it("explains bad input, unknown routes and wrong methods", async () => {
    const bad = await api("/bags", { method: "POST", json: { name: "" } });
    expect(bad.status).toBe(400);
    const body = (await bad.json()) as { error: { code: string; issues: unknown[] } };
    expect(body.error.code).toBe("BAD_REQUEST");
    expect(body.error.issues.length).toBeGreaterThan(0);

    expect(
      (await api("/bags", { method: "POST", body: "{nope", headers: { "Content-Type": "application/json" } })).status,
    ).toBe(400);
    expect((await api("/nothing")).status).toBe(404);
    expect((await api("/bags/abc")).status).toBe(404);
    expect((await api("/stats", { method: "POST" })).status).toBe(405);
    const malformed = await api("/devices/%E0%A4", { method: "DELETE" });
    expect(malformed.status).toBe(404);
    expect(((await malformed.json()) as { error: { code: string } }).error.code).toBe("NOT_FOUND");
    expect((await api("/bags?state=bad", { method: "HEAD" })).status).toBe(400);
  });

  it("freezes and thaws through the API", async () => {
    const bag = (await (
      await api("/bags", { method: "POST", json: { name: "Lot 7", roast_date: "2026-12-01" } })
    ).json()) as { id: number };
    const frozen = await api(`/bags/${bag.id}/freeze`, { method: "POST", json: { today: "2026-12-05" } });
    expect(((await frozen.json()) as { state: string }).state).toBe("frozen");
    const thawed = await api(`/bags/${bag.id}/thaw`, { method: "POST", json: { today: "2026-12-09" } });
    expect(((await thawed.json()) as { state: string }).state).toBe("sealed");
  });

  it("refuses oversized JSON, even with no token or no declared length", async () => {
    const big = JSON.stringify({ response: { id: "x".repeat(64 * 1024) } });
    const streamed = () =>
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(big));
          c.close();
        },
      });
    const json = { "Content-Type": "application/json" };
    for (const path of ["/auth/passkey", "/auth/email", "/auth/email/verify"]) {
      const declared = await api(path, {
        method: "POST",
        auth: null,
        body: big,
        headers: { ...json, "Content-Length": String(big.length) },
      });
      expect(declared.status).toBe(413);
      expect(((await declared.json()) as { error: { code: string } }).error.code).toBe("PAYLOAD_TOO_LARGE");
      expect(
        (
          await api(path, {
            method: "POST",
            auth: null,
            body: streamed(),
            headers: json,
            duplex: "half",
          } as RequestInit)
        ).status,
      ).toBe(413);
    }
    expect((await api("/bags", { method: "POST", json: { name: "x".repeat(70_000) } })).status).toBe(413);
  });

  it("still takes the biggest merge undo", async () => {
    const ids = Array.from({ length: 10_000 }, (_, i) => 10_000_000 + i);
    const undo = { table: "roasters", into: 999, from: { id: 998, name: "Gone" }, bags: ids, added: ids };
    expect(JSON.stringify(undo).length).toBeGreaterThan(64 * 1024);
    expect((await api("/options/undo-merge", { method: "POST", json: undo })).status).not.toBe(413);
  });

  it("takes a raw JPEG upload, serves it back, and turns HEIC away", async () => {
    const bag = (await (await api("/bags", { method: "POST", json: { name: "Photo bag" } })).json()) as { id: number };
    const heic = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: HEIC,
      headers: { "Content-Type": "application/octet-stream" },
    });
    expect(heic.status).toBe(415);
    expect(((await heic.json()) as { error: { message: string } }).error.message).toContain("JPEG");

    const put = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: JPEG,
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(put.status).toBe(200);
    const got = await api(`/bags/${bag.id}/image`);
    expect(got.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(JPEG);
    expect(got.headers.get("Cache-Control")).toBe("private, no-cache");
    const etag = got.headers.get("ETag")!;
    expect((await api(`/bags/${bag.id}/image`, { headers: { "If-None-Match": etag } })).status).toBe(304);

    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    const tooBig = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: big,
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(tooBig.status).toBe(413);
    const streamed = new ReadableStream({
      start(c) {
        c.enqueue(big);
        c.close();
      },
    });
    const noLength = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: streamed,
      headers: { "Content-Type": "image/jpeg" },
      duplex: "half",
    } as RequestInit);
    expect(noLength.status).toBe(413);
    expect((await api(`/bags/${bag.id}/image`, { method: "DELETE" })).status).toBe(204);
  });

  it("revalidates bag images with a conditional R2 get and cancels any fallback body on 304", async () => {
    const bag = (await (await api("/bags", { method: "POST", json: { name: "Cached photo bag" } })).json()) as {
      id: number;
    };
    const put = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: JPEG,
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(put.status).toBe(200);
    const { image_key } = (await put.json()) as { image_key: string };

    const initial = await api(`/bags/${bag.id}/image`);
    expect(initial.status).toBe(200);
    expect(new Uint8Array(await initial.arrayBuffer())).toEqual(JPEG);
    const etag = initial.headers.get("ETag")!;

    const origBucket = env.BACKUPS;
    let bodyStreamsOpened = 0;
    const getSpy = vi.fn(async (key: string, options?: R2GetOptions) => {
      const result = await origBucket.get(key, options);
      if (result && "body" in result) bodyStreamsOpened++;
      return result;
    });
    env.BACKUPS = new Proxy(origBucket, {
      get(target, prop, receiver) {
        if (prop === "get") return getSpy;
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    try {
      // Matching If-None-Match passes onlyIf and returns 304 without opening body streams.
      for (let i = 0; i < 3; i++) {
        const res = await api(`/bags/${bag.id}/image`, { headers: { "If-None-Match": etag } });
        expect(res.status).toBe(304);
        expect(res.headers.get("ETag")).toBe(etag);
        expect(res.headers.get("Cache-Control")).toBe("private, no-cache");
      }
      expect(getSpy).toHaveBeenCalledTimes(3);
      for (const [key, options] of getSpy.mock.calls) {
        expect(key).toBe(image_key);
        expect(options?.onlyIf).toBeInstanceOf(Headers);
        expect((options?.onlyIf as Headers | undefined)?.get("if-none-match")).toBe(etag);
      }
      expect(bodyStreamsOpened).toBe(0);

      // Weak and multi-value If-None-Match headers are evaluated natively by R2 without opening a body stream.
      const weak = await api(`/bags/${bag.id}/image`, { headers: { "If-None-Match": `W/${etag}` } });
      expect(weak.status).toBe(304);
      const multi = await api(`/bags/${bag.id}/image`, { headers: { "If-None-Match": `"other-etag", ${etag}` } });
      expect(multi.status).toBe(304);
      expect(bodyStreamsOpened).toBe(0);

      // Non-matching If-None-Match returns 200 with image bytes.
      const stale = await api(`/bags/${bag.id}/image`, { headers: { "If-None-Match": '"stale-etag"' } });
      expect(stale.status).toBe(200);
      expect(stale.headers.get("Content-Type")).toBe("image/jpeg");
      expect(stale.headers.get("ETag")).toBe(etag);
      expect(new Uint8Array(await stale.arrayBuffer())).toEqual(JPEG);
      expect(bodyStreamsOpened).toBe(1);

      // Defensive stream cancellation if a mocked R2 get returns a body on an ETag match.
      const cancel = vi.fn(async () => {});
      getSpy.mockResolvedValueOnce({
        httpEtag: etag,
        httpMetadata: { contentType: "image/jpeg" },
        body: { cancel } as unknown as ReadableStream,
      } as R2ObjectBody);
      const fallback304 = await api(`/bags/${bag.id}/image`, { headers: { "If-None-Match": etag } });
      expect(fallback304.status).toBe(304);
      expect(fallback304.headers.get("ETag")).toBe(etag);
      expect(fallback304.headers.get("Cache-Control")).toBe("private, no-cache");
      expect(cancel).toHaveBeenCalledTimes(1);

      // Missing R2 object still returns 404 and clears the stale image_key in D1.
      await env.BACKUPS.delete(image_key);
      const missing = await api(`/bags/${bag.id}/image`, { headers: { "If-None-Match": etag } });
      expect(missing.status).toBe(404);
      const row = await d1.db
        .prepare("SELECT image_key, image_bytes FROM bags WHERE id = ?")
        .bind(bag.id)
        .first<{ image_key: string | null; image_bytes: number }>();
      expect(row).toEqual({ image_key: null, image_bytes: 0 });
    } finally {
      env.BACKUPS = origBucket;
    }
  });

  it("routes native GET/HEAD /api/v1/bags/:id/image through serveBagImageFast with 1 D1 query, shared edge cache, and conditional/HEAD R2 misses", async () => {
    const bag = (await (await api("/bags", { method: "POST", json: { name: "Fast path photo bag" } })).json()) as {
      id: number;
    };
    const put = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: JPEG,
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(put.status).toBe(200);
    const { image_key } = (await put.json()) as { image_key: string };

    const cookieId = "c".repeat(43);
    await d1.db
      .prepare(
        "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind) VALUES (?, ?, 'passkey', ?, ?, 'cookie')",
      )
      .bind(await sha256(cookieId), OWNER_ID, new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString())
      .run();

    const cacheStore = new Map<string, { body: ArrayBuffer; status: number; headers: Headers }>();
    vi.stubGlobal("caches", {
      default: {
        match: async (req: Request) => {
          const entry = cacheStore.get(req.url);
          return entry
            ? new Response(entry.body, { status: entry.status, headers: new Headers(entry.headers) })
            : undefined;
        },
        put: async (req: Request, res: Response) => {
          const body = await res.arrayBuffer();
          cacheStore.set(req.url, { body, status: res.status, headers: new Headers(res.headers) });
        },
      },
    });

    const origDb = env.DB;
    const origBucket = env.BACKUPS;
    let d1Queries = 0;
    let r2Gets = 0;
    let r2Heads = 0;
    let r2BodyStreams = 0;

    const trackedDb = new Proxy(origDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            d1Queries++;
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const trackedBucket = new Proxy(origBucket, {
      get(target, prop, receiver) {
        if (prop === "get") {
          return async (key: string, options?: R2GetOptions) => {
            r2Gets++;
            const result = await target.get(key, options);
            if (result && "body" in result) r2BodyStreams++;
            return result;
          };
        }
        if (prop === "head") {
          return async (key: string) => {
            r2Heads++;
            return target.head(key);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const fastEnv = { ...env, DB: trackedDb, BACKUPS: trackedBucket } as unknown as Env;
    const callFast = async (path: string, init?: RequestInit) => {
      const waits: Promise<unknown>[] = [];
      const res = await serveBagImageFast(new Request(`https://offroast.example${path}`, init), fastEnv, {
        waitUntil: (p) => void waits.push(p),
      });
      await Promise.all(waits);
      return res;
    };

    try {
      // Baseline: handleApi runs 2 sequential D1 queries (session lookup + bags.image_key).
      env.DB = trackedDb;
      env.BACKUPS = trackedBucket;
      d1Queries = 0;
      r2Gets = 0;
      const baseline = await api(`/bags/${bag.id}/image`);
      expect(baseline.status).toBe(200);
      const etag = baseline.headers.get("ETag")!;
      expect(new Uint8Array(await baseline.arrayBuffer())).toEqual(JPEG);
      expect(d1Queries).toBe(2);
      expect(r2Gets).toBe(1);

      // Cold miss with matching If-None-Match: 1 D1 query, 1 conditional R2 get, 0 R2 body streams.
      d1Queries = 0;
      r2Gets = 0;
      r2Heads = 0;
      r2BodyStreams = 0;
      const cold304 = await callFast(`/api/v1/bags/${bag.id}/image`, {
        headers: { Authorization: `Bearer ${token}`, "If-None-Match": etag },
      });
      expect(cold304).not.toBeNull();
      expect(cold304!.status).toBe(304);
      expect(cold304!.headers.get("Cache-Control")).toBe("private, no-cache");
      expect(cold304!.headers.get("ETag")).toBe(etag);
      expect(d1Queries).toBe(1);
      expect(r2Gets).toBe(1);
      expect(r2BodyStreams).toBe(0);

      // Cold HEAD miss: 1 D1 query, 1 R2 head, 0 R2 gets, 0 R2 body streams.
      d1Queries = 0;
      r2Gets = 0;
      r2Heads = 0;
      r2BodyStreams = 0;
      const coldHead = await callFast(`/api/v1/bags/${bag.id}/image`, {
        method: "HEAD",
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(coldHead).not.toBeNull();
      expect(coldHead!.status).toBe(200);
      expect(coldHead!.headers.get("Cache-Control")).toBe("private, no-cache");
      expect(coldHead!.headers.get("ETag")).toBe(etag);
      expect(await coldHead!.text()).toBe("");
      expect(d1Queries).toBe(1);
      expect(r2Heads).toBe(1);
      expect(r2Gets).toBe(0);
      expect(r2BodyStreams).toBe(0);

      // Cold GET miss: 1 D1 query, 1 R2 get, populates shared caches.default.
      d1Queries = 0;
      r2Gets = 0;
      const coldGet = await callFast(`/api/v1/bags/${bag.id}/image`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(coldGet).not.toBeNull();
      expect(coldGet!.status).toBe(200);
      expect(coldGet!.headers.get("Cache-Control")).toBe("private, no-cache");
      expect(coldGet!.headers.get("ETag")).toBe(etag);
      expect(new Uint8Array(await coldGet!.arrayBuffer())).toEqual(JPEG);
      expect(d1Queries).toBe(1);
      expect(r2Gets).toBe(1);
      expect(cacheStore.size).toBe(1);

      // Warm native GET and 304 hit caches.default with 1 D1 query and 0 R2 reads.
      d1Queries = 0;
      r2Gets = 0;
      r2Heads = 0;
      const warmGet = await callFast(`/api/v1/bags/${bag.id}/image`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(warmGet!.status).toBe(200);
      expect(warmGet!.headers.get("Cache-Control")).toBe("private, no-cache");
      expect(new Uint8Array(await warmGet!.arrayBuffer())).toEqual(JPEG);
      expect(d1Queries).toBe(1);
      expect(r2Gets).toBe(0);

      d1Queries = 0;
      const warm304 = await callFast(`/api/v1/bags/${bag.id}/image`, {
        headers: { Authorization: `Bearer ${token}`, "If-None-Match": etag },
      });
      expect(warm304!.status).toBe(304);
      expect(warm304!.headers.get("Cache-Control")).toBe("private, no-cache");
      expect(d1Queries).toBe(1);
      expect(r2Gets).toBe(0);

      // Web request for the same bag reuses the exact same caches.default entry with 0 R2 reads.
      d1Queries = 0;
      const warmWeb = await callFast(`/api/bags/${bag.id}/image`, {
        headers: { Cookie: `${SESSION_COOKIE}=${cookieId}` },
      });
      expect(warmWeb!.status).toBe(200);
      expect(warmWeb!.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
      expect(new Uint8Array(await warmWeb!.arrayBuffer())).toEqual(JPEG);
      expect(d1Queries).toBe(1);
      expect(r2Gets).toBe(0);

      // Error parity with handleApi: missing bearer, cookie token as bearer, invalid id, missing photo.
      const missingFast = await callFast(`/api/v1/bags/${bag.id}/image`);
      const missingApi = await api(`/bags/${bag.id}/image`, { auth: null });
      expect(missingFast!.status).toBe(missingApi.status);
      expect(missingFast!.headers.get("WWW-Authenticate")).toBe(missingApi.headers.get("WWW-Authenticate"));
      expect(await missingFast!.json()).toEqual(await missingApi.json());

      const cookieAsBearerFast = await callFast(`/api/v1/bags/${bag.id}/image`, {
        headers: { Authorization: `Bearer ${cookieId}` },
      });
      const cookieAsBearerApi = await api(`/bags/${bag.id}/image`, { auth: cookieId });
      expect(cookieAsBearerFast!.status).toBe(cookieAsBearerApi.status);
      expect(await cookieAsBearerFast!.json()).toEqual(await cookieAsBearerApi.json());

      const badIdFast = await callFast("/api/v1/bags/0/image", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const badIdApi = await api("/bags/0/image");
      expect(badIdFast!.status).toBe(badIdApi.status);
      expect(await badIdFast!.json()).toEqual(await badIdApi.json());

      // Deleting the bag photo immediately yields 404 (never serves stale cached bytes).
      expect((await api(`/bags/${bag.id}/image`, { method: "DELETE" })).status).toBe(204);
      const deletedFast = await callFast(`/api/v1/bags/${bag.id}/image`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const deletedApi = await api(`/bags/${bag.id}/image`);
      expect(deletedFast!.status).toBe(deletedApi.status);
      expect(await deletedFast!.json()).toEqual(await deletedApi.json());
      expect(image_key).toBeTruthy();
    } finally {
      env.DB = origDb;
      env.BACKUPS = origBucket;
      vi.unstubAllGlobals();
    }
  });

  it("batches PUT /bags/:id/image preflight D1 queries and defers old R2 deletion", async () => {
    const bag = (await (await api("/bags", { method: "POST", json: { name: "Batched upload bag" } })).json()) as {
      id: number;
    };
    const firstUpload = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: JPEG,
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(firstUpload.status).toBe(200);
    const { image_key: oldKey } = (await firstUpload.json()) as { image_key: string };
    await settle();

    const origDb = env.DB;
    const origBucket = env.BACKUPS;
    const batchSizes: number[] = [];
    const firstSqls: string[] = [];

    env.DB = new Proxy(origDb, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return (stmts: D1PreparedStatement[]) => {
            batchSizes.push(stmts.length);
            return target.batch(stmts);
          };
        }
        if (prop === "prepare") {
          return (sql: string) => {
            const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement =>
              new Proxy(stmt, {
                get(sTarget, sProp, sReceiver) {
                  if (sProp === "bind") {
                    return (...args: unknown[]) => wrapStmt(sTarget.bind(...args));
                  }
                  if (sProp === "first") {
                    return (...args: unknown[]) => {
                      firstSqls.push(sql);
                      return (sTarget.first as (...a: unknown[]) => Promise<unknown>)(...args);
                    };
                  }
                  const val = Reflect.get(sTarget, sProp, sReceiver);
                  return typeof val === "function" ? val.bind(sTarget) : val;
                },
              });
            return wrapStmt(target.prepare(sql));
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    let resolveDelete!: () => void;
    let deleteDone = false;
    const deleteSpy = vi.fn(
      (key: string) =>
        new Promise<void>((resolve) => {
          resolveDelete = () => {
            void origBucket.delete(key).then(() => {
              deleteDone = true;
              resolve();
            });
          };
        }),
    );
    env.BACKUPS = new Proxy(origBucket, {
      get(target, prop, receiver) {
        if (prop === "delete") return deleteSpy;
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    try {
      const res = await api(`/bags/${bag.id}/image`, {
        method: "PUT",
        body: JPEG,
        headers: { "Content-Type": "image/jpeg" },
      });
      expect(res.status).toBe(200);
      const { image_key: newKey } = (await res.json()) as { image_key: string };
      expect(newKey).not.toBe(oldKey);

      expect(batchSizes).toEqual([4]);
      expect(firstSqls.some((sql) => sql.includes("SELECT image_key FROM bags"))).toBe(false);
      expect(firstSqls.some((sql) => sql.includes("sum(image_bytes)"))).toBe(false);

      expect(deleteSpy).toHaveBeenCalledWith(oldKey);
      expect(deleteDone).toBe(false);
      expect(deferred).toHaveLength(1);

      resolveDelete();
      await settle();
      expect(deleteDone).toBe(true);
      expect(await origBucket.get(oldKey)).toBeNull();
    } finally {
      env.DB = origDb;
      env.BACKUPS = origBucket;
    }
  });

  it("preserves 404 -> 503/429 -> 413/415 error precedence on PUT /bags/:id/image", async () => {
    await withFakeDate(Date.now(), async () => {
      const bag = (await (await api("/bags", { method: "POST", json: { name: "Precedence bag" } })).json()) as {
        id: number;
      };
      const big = new Uint8Array(5 * 1024 * 1024 + 1);

      // 404 takes precedence over 503, 413, and 415, and does not count toward the hourly write limit.
      const hourKey = `write:${OWNER_ID}:${new Date().toISOString().slice(0, 13)}`;
      await d1.db.prepare("DELETE FROM usage_counters WHERE key = ?").bind(hourKey).run();
      await d1.db
        .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'service_mode', 'read_only')")
        .bind(SYSTEM_ID)
        .run();
      const missing = await api("/bags/999999/image", {
        method: "PUT",
        body: big,
        headers: { "Content-Type": "image/heic" },
      });
      expect(missing.status).toBe(404);
      const missingCount = await d1.db
        .prepare("SELECT value FROM usage_counters WHERE key = ?")
        .bind(hourKey)
        .first<{ value: number }>();
      expect(missingCount).toBeNull();

      // 503 takes precedence over 413 and 415.
      const readOnlyBig = await api(`/bags/${bag.id}/image`, {
        method: "PUT",
        body: big,
        headers: { "Content-Type": "image/jpeg" },
      });
      expect(readOnlyBig.status).toBe(503);
      const readOnlyHeic = await api(`/bags/${bag.id}/image`, {
        method: "PUT",
        body: HEIC,
        headers: { "Content-Type": "image/heic" },
      });
      expect(readOnlyHeic.status).toBe(503);

      await d1.db.prepare("DELETE FROM settings WHERE user_id = ? AND key = 'service_mode'").bind(SYSTEM_ID).run();

      // 429 takes precedence over 413 and 415.
      await d1.db
        .prepare("INSERT OR REPLACE INTO usage_counters (key, value) VALUES (?, ?)")
        .bind(hourKey, LIMITS.writesPerHour)
        .run();
      const rateLimitedBig = await api(`/bags/${bag.id}/image`, {
        method: "PUT",
        body: big,
        headers: { "Content-Type": "image/jpeg" },
      });
      expect(rateLimitedBig.status).toBe(429);
      const rateLimitedHeic = await api(`/bags/${bag.id}/image`, {
        method: "PUT",
        body: HEIC,
        headers: { "Content-Type": "image/heic" },
      });
      expect(rateLimitedHeic.status).toBe(429);

      await d1.db.prepare("DELETE FROM usage_counters WHERE key = ?").bind(hourKey).run();

      // 413 takes precedence over 415, and 415 rejects HEIC under the size limit.
      const tooBigHeic = await api(`/bags/${bag.id}/image`, {
        method: "PUT",
        body: big,
        headers: { "Content-Type": "image/heic" },
      });
      expect(tooBigHeic.status).toBe(413);
      const heic = await api(`/bags/${bag.id}/image`, {
        method: "PUT",
        body: HEIC,
        headers: { "Content-Type": "image/heic" },
      });
      expect(heic.status).toBe(415);
    });
  });

  it("serves settings and stats", async () => {
    expect((await api("/settings")).status).toBe(200);
    const patched = await api("/settings", { method: "PATCH", json: { weekly_grams: 250 } });
    expect(((await patched.json()) as { weekly_grams: number }).weekly_grams).toBe(250);
    expect((await api("/stats")).status).toBe(200);
    expect((await api("/settings/rest")).status).toBe(200);
  });

  it("defers bag image scraping on POST and PATCH and delivers image_key on /changes", async () => {
    let releaseCreate!: () => void;
    let releasePatch!: () => void;
    const createGate = new Promise<void>((r) => {
      releaseCreate = r;
    });
    const patchGate = new Promise<void>((r) => {
      releasePatch = r;
    });
    const urlA = "https://roaster.example/products/api-a";
    const urlB = "https://roaster.example/products/api-b";
    vi.stubGlobal("__DEMO_PREVIEW__", null);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === urlA) {
          await createGate;
          return new Response(`<meta property="og:image" content="${urlA}/img.jpg">`, {
            headers: { "Content-Type": "text/html" },
          });
        }
        if (url === urlB) {
          await patchGate;
          return new Response(`<meta property="og:image" content="${urlB}/img.jpg">`, {
            headers: { "Content-Type": "text/html" },
          });
        }
        return new Response(JPEG, { headers: { "Content-Type": "image/jpeg" } });
      }),
    );

    try {
      const createdRes = await api("/bags", { method: "POST", json: { name: "API Bag", product_url: urlA } });
      expect(createdRes.status).toBe(201);
      const created = (await createdRes.json()) as { id: number; image_key: string | null };
      expect(created.image_key).toBeNull();
      expect(deferred).toHaveLength(1);

      const beforeSync = (await (await api("/changes")).json()) as { cursor: string };
      await backdateSyncRows(d1.db, ["bags"]);

      releaseCreate();
      await settle();

      const afterCreate = (await (await api(`/bags/${created.id}`)).json()) as { image_key: string | null };
      expect(afterCreate.image_key).toMatch(new RegExp(`^users/${OWNER_ID}/images/bags/${created.id}-`));

      const delta = (await (await api(`/changes?since=${beforeSync.cursor}`)).json()) as {
        changes: { bags: { id: number; image_key: string | null }[] };
      };
      expect(delta.changes.bags).toContainEqual(
        expect.objectContaining({ id: created.id, image_key: afterCreate.image_key }),
      );

      const patchedRes = await api(`/bags/${created.id}`, { method: "PATCH", json: { product_url: urlB } });
      expect(patchedRes.status).toBe(200);
      expect(deferred).toHaveLength(1);

      releasePatch();
      await settle();

      const afterPatch = (await (await api(`/bags/${created.id}`)).json()) as { image_key: string | null };
      expect(afterPatch.image_key).not.toBe(afterCreate.image_key);
      expect(afterPatch.image_key).toMatch(new RegExp(`^users/${OWNER_ID}/images/bags/${created.id}-`));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("api v1 devices", () => {
  it("registers a device to the session and drops it on sign-out", async () => {
    const hex = "ab".repeat(32);
    expect((await api("/devices", { method: "POST", json: { token: "nope", environment: "sandbox" } })).status).toBe(
      400,
    );
    expect((await api("/devices", { method: "POST", json: { token: hex, environment: "sandbox" } })).status).toBe(204);
    expect(
      (await api("/devices", { method: "POST", json: { token: hex.toUpperCase(), environment: "production" } })).status,
    ).toBe(204);
    const rows = await d1.db.prepare("SELECT token, environment FROM devices").all();
    expect(rows.results).toEqual([{ token: hex, environment: "production" }]);

    await api("/auth/signout", { method: "POST" });
    expect((await d1.db.prepare("SELECT COUNT(*) AS n FROM devices").first<{ n: number }>())!.n).toBe(0);
  });

  it("enforces beforeWrite (read-only mode and hourly write quota) on POST /devices", async () => {
    await withFakeDate(Date.now(), async () => {
      const hourKey = `write:${OWNER_ID}:${new Date().toISOString().slice(0, 13)}`;
      await d1.db.prepare("DELETE FROM usage_counters WHERE key = ?").bind(hourKey).run();

      // Invalid payload fails validation before consuming write quota.
      expect((await api("/devices", { method: "POST", json: { token: "bad", environment: "sandbox" } })).status).toBe(
        400,
      );
      expect(
        await d1.db.prepare("SELECT value FROM usage_counters WHERE key = ?").bind(hourKey).first<{ value: number }>(),
      ).toBeNull();

      // Valid registration increments write counter.
      const tok1 = "1".repeat(64);
      expect((await api("/devices", { method: "POST", json: { token: tok1, environment: "sandbox" } })).status).toBe(
        204,
      );
      expect(
        (await d1.db.prepare("SELECT value FROM usage_counters WHERE key = ?").bind(hourKey).first<{ value: number }>())
          ?.value,
      ).toBe(1);

      // Read-only service mode rejects device registration with 503.
      await d1.db
        .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'service_mode', 'read_only')")
        .bind(SYSTEM_ID)
        .run();
      const tok2 = "2".repeat(64);
      expect((await api("/devices", { method: "POST", json: { token: tok2, environment: "sandbox" } })).status).toBe(
        503,
      );
      expect(
        (await d1.db.prepare("SELECT token FROM devices").all<{ token: string }>()).results.map((r) => r.token),
      ).toEqual([tok1]);

      await d1.db.prepare("DELETE FROM settings WHERE user_id = ? AND key = 'service_mode'").bind(SYSTEM_ID).run();

      // Reaching hourly write quota rejects device registration with 429.
      await d1.db
        .prepare("INSERT OR REPLACE INTO usage_counters (key, value) VALUES (?, ?)")
        .bind(hourKey, LIMITS.writesPerHour)
        .run();
      expect((await api("/devices", { method: "POST", json: { token: tok2, environment: "sandbox" } })).status).toBe(
        429,
      );
      expect(
        (await d1.db.prepare("SELECT token FROM devices").all<{ token: string }>()).results.map((r) => r.token),
      ).toEqual([tok1]);
    });
  });

  it("replaces prior token on the same session and caps total devices per user", async () => {
    const start = Date.parse("2026-12-14T12:00:00.000Z");
    await withFakeDate(start, async () => {
      const hourKey = `write:${OWNER_ID}:${new Date(start).toISOString().slice(0, 13)}`;
      await d1.db.prepare("DELETE FROM usage_counters WHERE key = ?").bind(hourKey).run();

      // Registering multiple tokens from one bearer session keeps only the latest token and counts writes.
      let lastSessionToken = "";
      for (let i = 1; i <= 5; i++) {
        lastSessionToken = i.toString(16).padStart(64, "0");
        const res = await api("/devices", {
          method: "POST",
          json: { token: lastSessionToken, environment: "sandbox" },
        });
        expect(res.status).toBe(204);
      }
      const afterSameSession = (await d1.db.prepare("SELECT token FROM devices").all<{ token: string }>()).results.map(
        (r) => r.token,
      );
      expect(afterSameSession).toEqual([lastSessionToken]);
      expect(
        (await d1.db.prepare("SELECT value FROM usage_counters WHERE key = ?").bind(hourKey).first<{ value: number }>())
          ?.value,
      ).toBe(5);

      // Registering across separate sessions caps total devices at LIMITS.devicesPerUser by evicting oldest last_seen_at.
      await d1.db.prepare("DELETE FROM devices").run();
      await d1.db.prepare("DELETE FROM usage_counters WHERE key = ?").bind(hourKey).run();

      const totalSessions = LIMITS.devicesPerUser + 3;
      const sessionTokens: string[] = [];
      const deviceTokens: string[] = [];
      for (let i = 0; i < totalSessions; i++) {
        vi.setSystemTime(start + i * 1000);
        const bearer = (await createBearerSession(d1.db, OWNER_ID, "passkey", `Device ${i}`)).token;
        const devTok = `a${i.toString(16).padStart(63, "0")}`;
        sessionTokens.push(bearer);
        deviceTokens.push(devTok);
        const res = await api("/devices", {
          method: "POST",
          auth: bearer,
          json: { token: devTok, environment: "production" },
        });
        expect(res.status).toBe(204);
      }

      const expectedKept = deviceTokens.slice(totalSessions - LIMITS.devicesPerUser);
      const keptRows = (
        await d1.db.prepare("SELECT token FROM devices ORDER BY last_seen_at ASC").all<{ token: string }>()
      ).results.map((r) => r.token);
      expect(keptRows).toEqual(expectedKept);

      // Re-registering an existing token at the cap stays idempotent and does not evict any other device.
      vi.setSystemTime(start + totalSessions * 1000);
      const existingIdx = totalSessions - LIMITS.devicesPerUser;
      const refreshRes = await api("/devices", {
        method: "POST",
        auth: sessionTokens[existingIdx],
        json: { token: deviceTokens[existingIdx], environment: "sandbox" },
      });
      expect(refreshRes.status).toBe(204);
      const afterRefresh = (
        await d1.db.prepare("SELECT token FROM devices ORDER BY token ASC").all<{ token: string }>()
      ).results.map((r) => r.token);
      expect(afterRefresh).toEqual([...expectedKept].sort());
    });
  });

  it("deletes a registered device token with lowercase normalization", async () => {
    const hex = "cd".repeat(32);
    expect((await api("/devices", { method: "POST", json: { token: hex, environment: "sandbox" } })).status).toBe(204);
    expect((await d1.db.prepare("SELECT COUNT(*) AS n FROM devices").first<{ n: number }>())!.n).toBe(1);

    const deleted = await api(`/devices/${hex.toUpperCase()}`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
    expect((await d1.db.prepare("SELECT COUNT(*) AS n FROM devices").first<{ n: number }>())!.n).toBe(0);
  });
});

describe("api v1 deleted-bags", () => {
  it("requires bearer auth, lists soft-deleted bags, restores them, and returns 404 for unknown ids", async () => {
    expect((await api("/deleted-bags", { auth: null })).status).toBe(401);
    expect((await api("/deleted-bags/1/restore", { method: "POST", auth: null })).status).toBe(401);

    const created = (await (
      await api("/bags", { method: "POST", json: { name: "Restorable Lot", roaster: "Sey" } })
    ).json()) as { id: number };
    expect((await api(`/bags/${created.id}`, { method: "DELETE" })).status).toBe(204);

    const listedRes = await api("/deleted-bags");
    expect(listedRes.status).toBe(200);
    const listed = (await listedRes.json()) as { id: number; name: string }[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: "Restorable Lot" });

    const restoredRes = await api(`/deleted-bags/${listed[0]!.id}/restore`, { method: "POST" });
    expect(restoredRes.status).toBe(204);

    expect((await (await api("/deleted-bags")).json()) as unknown[]).toEqual([]);
    const active = (await (await api("/bags")).json()) as { name: string }[];
    expect(active.map((b) => b.name)).toContain("Restorable Lot");

    const missing = await api("/deleted-bags/999999/restore", { method: "POST" });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });
});

describe("api v1 notes", () => {
  it("adds, lists, edits and deletes notes, and leaves them alone when a bag is saved", async () => {
    const bag = (await (await api("/bags", { method: "POST", json: { name: "A" } })).json()) as { id: number };
    expect(bag).not.toHaveProperty("notes");
    const added = await api(`/bags/${bag.id}/notes`, { method: "POST", json: { body: "15g in\n250g out" } });
    expect(added.status).toBe(201);
    const note = (await added.json()) as { id: number; created_at: string };
    expect(note).toEqual({
      id: expect.any(Number),
      bag_id: bag.id,
      body: "15g in\n250g out",
      created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
    });
    await api(`/bags/${bag.id}`, { method: "PATCH", json: { name: "B" } });
    expect(await (await api(`/bags/${bag.id}/notes`)).json()).toEqual([note]);
    expect(await (await api(`/notes/${note.id}`, { method: "PATCH", json: { body: "Coarser" } })).json()).toEqual({
      ...note,
      body: "Coarser",
    });
    expect((await api(`/notes/${note.id}`, { method: "PATCH", json: { body: " " } })).status).toBe(400);
    expect((await api(`/notes/${note.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await api(`/notes/${note.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await api("/bags/987654/notes")).status).toBe(404);
  });
});

describe("api v1 changes", () => {
  it("sends everything first, then only what changed, with deletions as tombstones", async () => {
    const a = (await (await api("/bags", { method: "POST", json: { name: "A", processing: ["Washed"] } })).json()) as {
      id: number;
    };
    const b = (await (await api("/bags", { method: "POST", json: { name: "B" } })).json()) as { id: number };

    const first = (await (await api("/changes")).json()) as {
      cursor: string;
      full: boolean;
      changes: Record<string, { id?: number }[]>;
    };
    expect(first.full).toBe(true);
    expect(first.changes.bags.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
    expect(first.changes.bag_tags).toHaveLength(1);

    await backdateSyncRows(d1.db, ["bags", "bag_tags", "tags", "roasters"]);
    await api(`/bags/${a.id}`, { method: "PATCH", json: { name: "A2" } });
    await api(`/bags/${b.id}`, { method: "DELETE" });

    const next = (await (await api(`/changes?since=${first.cursor}`)).json()) as {
      full: boolean;
      changes: Record<string, { id?: number; name?: string }[]>;
      deleted: { table: string; key: string }[];
    };
    expect(next.full).toBe(false);
    expect(next.changes.bags.map((r) => r.name)).toEqual(["A2"]);
    expect(next.deleted).toContainEqual(expect.objectContaining({ table: "bags", key: String(b.id) }));
    expect(next.changes.roasters).toEqual([]);
  });

  it("starts over when the cursor is older than the tombstones kept", async () => {
    const res = (await (await api("/changes?since=2020-01-01T00:00:00.000Z")).json()) as { full: boolean };
    expect(res.full).toBe(true);
    expect((await api("/changes?since=yesterday")).status).toBe(400);
  });
});

it("rejects an upload if another bag used the remaining space after preflight", async () => {
  const create = async (name: string) =>
    (await (await api("/bags", { method: "POST", json: { name } })).json()) as { id: number };
  const first = await create("First");
  const second = await create("Second");
  await d1.db.prepare("UPDATE bags SET image_bytes = ? WHERE id = ?").bind(LIMITS.imageBytes, first.id).run();
  const prefix = `users/${OWNER_ID}/images/bags/${second.id}-`;
  const before = await d1.bucket.list({ prefix });
  const result = await storeBagImageBytes(
    d1.bucket,
    d1.db,
    OWNER_ID,
    second.id,
    JPEG.buffer,
    "image/jpeg",
    null,
    undefined,
    { usedBytes: 0 },
  );
  expect(result.ok).toBe(false);
  expect((await d1.bucket.list({ prefix })).objects).toEqual(before.objects);
});

describe("api v1 orders", () => {
  it("creates an order with no bags and reports the year's spending", async () => {
    const made = await api("/orders", {
      method: "POST",
      json: { seller: "Shoebox", ordered_on: "2025-03-04", total_cents: 4200, shipping_cents: 500 },
    });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: number };
    expect(await (await api(`/orders/${id}`)).json()).toMatchObject({ seller: "Shoebox", total_cents: 4200 });

    const res = await api("/spend", { headers: { "X-Client-Date": "2026-01-02" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      years: ["2026", "2025"],
      spend: { year: "2025", total: 4200, orders: 1 },
    });
    expect(await (await api("/spend?year=2024")).json()).toMatchObject({ spend: { year: "2024", orders: 0 } });
  });

  it("refuses an order whose parts exceed its total, and a signed-out caller", async () => {
    const bad = await api("/orders", {
      method: "POST",
      json: { ordered_on: "2025-03-04", total_cents: 100, shipping_cents: 500 },
    });
    expect(bad.status).toBe(400);
    expect((await api("/spend", { auth: null })).status).toBe(401);
  });

  it("reports has_orders on GET /account when the user has orders and false otherwise", async () => {
    expect(await (await api("/account")).json()).toMatchObject({ has_orders: false });

    const made = await api("/orders", {
      method: "POST",
      json: { seller: "Shoebox", ordered_on: "2025-03-04", total_cents: 4200 },
    });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: number };
    expect(await (await api("/account")).json()).toMatchObject({ has_orders: true });

    expect((await api(`/orders/${id}`, { method: "DELETE" })).status).toBe(204);
    expect(await (await api("/account")).json()).toMatchObject({ has_orders: false });
  });

  it("returns priciest, roasterSpend, and cost_cents from /spend with a much smaller payload than full /changes", async () => {
    const order2025 = (await (
      await api("/orders", {
        method: "POST",
        json: { seller: "Shoebox", ordered_on: "2025-04-10", total_cents: 5000 },
      })
    ).json()) as { id: number };
    const order2024 = (await (
      await api("/orders", {
        method: "POST",
        json: { seller: "Other Shop", ordered_on: "2024-06-15", total_cents: 2400 },
      })
    ).json()) as { id: number };

    const cheap = (await (
      await api("/bags", {
        method: "POST",
        json: {
          name: "Value Lot",
          roaster: "Alpha Roasters",
          origin: "Colombia",
          amount_g: 250,
          roast_date: "2025-04-08",
          processing: ["Washed"],
          varietals: ["Pink Bourbon"],
          tasting_notes: ["Peach", "Jasmine", "Honey"],
          order: { kind: "existing", id: order2025.id },
          item_cents: 1800,
        },
      })
    ).json()) as { id: number };
    const pricey = (await (
      await api("/bags", {
        method: "POST",
        json: {
          name: "Reserve Lot",
          roaster: "Beta Roasters",
          origin: "Panama",
          amount_g: 200,
          roast_date: "2025-04-09",
          processing: ["Natural"],
          varietals: ["Gesha"],
          tasting_notes: ["Bergamot", "Nectarine", "White Tea"],
          order: { kind: "existing", id: order2025.id },
          item_cents: 3200,
        },
      })
    ).json()) as { id: number };

    for (let i = 0; i < 6; i++) {
      const bag = (await (
        await api("/bags", {
          method: "POST",
          json: {
            name: `Archive Bag ${i + 1}`,
            roaster: "Gamma Roasters",
            origin: "Ethiopia",
            amount_g: 250,
            roast_date: `2024-06-0${i + 1}`,
            processing: ["Washed"],
            varietals: ["Heirloom"],
            tasting_notes: ["Blueberry", "Lemon", "Floral"],
            ...(i === 0 ? { order: { kind: "existing", id: order2024.id }, item_cents: 2400 } : {}),
          },
        })
      ).json()) as { id: number };
      await api(`/bags/${bag.id}/notes`, {
        method: "POST",
        json: { body: `Dial-in tasting note ${i + 1}: bright acidity, clean finish, juicy stone fruit.` },
      });
    }

    const spendText = await (await api("/spend?year=2025", { headers: { "X-Client-Date": "2025-12-20" } })).text();
    const changesText = await (await api("/changes")).text();

    const spendBody = JSON.parse(spendText) as {
      spend: {
        year: string;
        total: number;
        pricedBags: number;
        best: { id: number; cost_cents: number; cost_per_100g_cents: number } | null;
        priciest: { id: number; cost_cents: number; cost_per_100g_cents: number } | null;
        roasterSpend: { name: string; cents: number; per100: number; bags: number }[];
      };
    };
    expect(spendBody.spend).toMatchObject({
      year: "2025",
      total: 5000,
      pricedBags: 2,
      best: { id: cheap.id, cost_cents: 1800, cost_per_100g_cents: 720 },
      priciest: { id: pricey.id, cost_cents: 3200, cost_per_100g_cents: 1600 },
      roasterSpend: [
        { name: "Beta Roasters", cents: 3200, bags: 1 },
        { name: "Alpha Roasters", cents: 1800, bags: 1 },
      ],
    });
    expect(Buffer.byteLength(spendText, "utf8")).toBeLessThan(Buffer.byteLength(changesText, "utf8") / 3);
  });
});

it("returns 503 on R2 write outages across v1 image upload, url, and refresh endpoints while keeping 400 and 415 for client errors", async () => {
  const pageUrl = "https://roaster.example.com/products/outage-lot";
  const imageUrl = "https://roaster.example.com/outage-lot.jpg";
  const bag = (await (
    await api("/bags", { method: "POST", json: { name: "Outage Bag", product_url: pageUrl } })
  ).json()) as { id: number };

  const origBucket = env.BACKUPS;
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === pageUrl) {
        return new Response(`<meta property="og:image" content="${imageUrl}">`, {
          headers: { "Content-Type": "text/html" },
        });
      }
      if (url === imageUrl) {
        return new Response(JPEG, { headers: { "Content-Type": "image/jpeg" } });
      }
      return new Response("not a jpeg", { headers: { "Content-Type": "image/jpeg" } });
    }),
  );

  env.BACKUPS = new Proxy(origBucket, {
    get(target, prop, receiver) {
      if (prop === "put") {
        return vi.fn(async () => {
          throw new Error("R2 write outage");
        });
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  try {
    const putOutage = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: JPEG,
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(putOutage.status).toBe(503);
    expect(await putOutage.json()).toMatchObject({ error: { code: "SERVICE_UNAVAILABLE" } });

    const urlOutage = await api(`/bags/${bag.id}/image/url`, {
      method: "POST",
      json: { imageUrl },
    });
    expect(urlOutage.status).toBe(503);
    expect(await urlOutage.json()).toMatchObject({ error: { code: "SERVICE_UNAVAILABLE" } });

    const refreshOutage = await api(`/bags/${bag.id}/image/refresh`, {
      method: "POST",
    });
    expect(refreshOutage.status).toBe(503);
    expect(await refreshOutage.json()).toMatchObject({ error: { code: "SERVICE_UNAVAILABLE" } });

    // Invalid client inputs still return 400 or 415.
    const badBytes = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: new TextEncoder().encode("not a jpeg"),
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(badBytes.status).toBe(400);
    expect(await badBytes.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });

    const unsupportedType = await api(`/bags/${bag.id}/image`, {
      method: "PUT",
      body: new TextEncoder().encode("<svg/>"),
      headers: { "Content-Type": "image/svg+xml" },
    });
    expect(unsupportedType.status).toBe(415);
    expect(await unsupportedType.json()).toMatchObject({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });

    const badUrlImage = await api(`/bags/${bag.id}/image/url`, {
      method: "POST",
      json: { imageUrl: "https://roaster.example.com/corrupt.jpg" },
    });
    expect(badUrlImage.status).toBe(400);
    expect(await badUrlImage.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
  } finally {
    env.BACKUPS = origBucket;
    errSpy.mockRestore();
    vi.unstubAllGlobals();
  }
});

describe("api v1 restore", () => {
  const SAMPLE_BACKUP = {
    format: "offroast",
    version: 1,
    roasters: [{ id: 10, name: "Tim Wendelboe", rest_min_days: 7 }],
    origins: [{ id: 20, name: "Kenya" }],
    bags: [
      {
        id: 30,
        name: "Kapsokisio",
        state: "sealed",
        amount_g: 250,
        roaster_id: 10,
        origin_id: 20,
        roast_date: "2026-12-10",
      },
    ],
  };

  it("requires bearer authentication", async () => {
    const res = await api("/restore", {
      method: "POST",
      auth: null,
      json: { preview: true, backup: SAMPLE_BACKUP },
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "UNAUTHORIZED" } });
  });

  it("allows preview with a stale session, requires recent sign-in to merge, and applies choices", async () => {
    await d1.db
      .prepare("UPDATE sessions SET created_at = ?")
      .bind(new Date(Date.now() - 20 * 60_000).toISOString())
      .run();

    const previewRes = await api("/restore", {
      method: "POST",
      json: { preview: true, backup: SAMPLE_BACKUP },
    });
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as {
      plan: { bags: { new: { id: number; title: string }[] } };
      reviewed: string;
    };
    expect(previewBody.plan.bags.new).toHaveLength(1);
    expect(previewBody.plan.bags.new[0].id).toBe(30);
    expect(previewBody.reviewed).toBeTruthy();

    const staleMerge = await api("/restore", {
      method: "POST",
      json: { backup: SAMPLE_BACKUP, reviewed: previewBody.reviewed },
    });
    expect(staleMerge.status).toBe(403);
    expect(await staleMerge.json()).toEqual({
      error: { code: "FORBIDDEN", message: "Sign in again to restore a backup." },
    });
    expect((await (await api("/bags")).json()) as unknown[]).toHaveLength(0);

    const freshToken = (await createBearerSession(d1.db, OWNER_ID, "passkey", "Fresh iPhone")).token;
    const mergeRes = await api("/restore", {
      method: "POST",
      auth: freshToken,
      json: { backup: SAMPLE_BACKUP, reviewed: previewBody.reviewed },
    });
    expect(mergeRes.status).toBe(200);
    const mergeBody = (await mergeRes.json()) as { summary: { added: { bags: number }; updated: number } };
    expect(mergeBody.summary.added.bags).toBe(1);
    expect(mergeBody.summary.updated).toBe(0);

    const bags = (await (await api("/bags", { auth: freshToken })).json()) as { name: string }[];
    expect(bags).toHaveLength(1);
    expect(bags[0].name).toBe("Kapsokisio");
  });

  it("returns 400 for invalid JSON, bad backup payloads, or missing reviewed token", async () => {
    const malformed = await api("/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });

    for (const json of [
      { backup: SAMPLE_BACKUP },
      { backup: SAMPLE_BACKUP, reviewed: "   " },
      { backup: { format: "nope", version: 1, bags: [] }, preview: true },
      { backup: { format: "offroast", version: 99, bags: [] }, preview: true },
      { backup: { format: "offroast", version: 1 }, preview: true },
    ]) {
      const res = await api("/restore", { method: "POST", json });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
    }
  });

  it("returns 413 PAYLOAD_TOO_LARGE when backup exceeds 5 MB", async () => {
    const res = await api("/restore", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(MAX_BACKUP_BYTES * 2),
      },
      body: "{}",
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      error: { code: "PAYLOAD_TOO_LARGE", message: "This backup file is too large (maximum 5 MB)." },
    });
  });

  it("returns 409 REVIEW_STALE when the account changes between preview and merge", async () => {
    const previewRes = await api("/restore", {
      method: "POST",
      json: { preview: true, backup: SAMPLE_BACKUP },
    });
    expect(previewRes.status).toBe(200);
    const { reviewed } = (await previewRes.json()) as { reviewed: string };

    const created = await api("/bags", {
      method: "POST",
      json: {
        name: "Kapsokisio",
        roaster: "Tim Wendelboe",
        origin: "Kenya",
        roast_date: "2026-12-10",
        state: "open",
        amount_g: 250,
      },
    });
    expect(created.status).toBe(201);

    const staleRes = await api("/restore", {
      method: "POST",
      json: { backup: SAMPLE_BACKUP, reviewed },
    });
    expect(staleRes.status).toBe(409);
    expect(await staleRes.json()).toMatchObject({ error: { code: "REVIEW_STALE" } });
  });

  it("enforces hourly rate limits with 429 TOO_MANY_REQUESTS", async () => {
    const initial = await api("/restore", {
      method: "POST",
      json: { preview: true, backup: SAMPLE_BACKUP },
    });
    expect(initial.status).toBe(200);
    const { reviewed } = (await initial.json()) as { reviewed: string };

    const hour = new Date().toISOString().slice(0, 13);
    await d1.db
      .prepare(
        "INSERT INTO usage_counters (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      )
      .bind(`scrape:${OWNER_ID}:${hour}`, LIMITS.scrapesPerHour)
      .run();

    const limitedPreview = await api("/restore", {
      method: "POST",
      json: { preview: true, backup: SAMPLE_BACKUP },
    });
    expect(limitedPreview.status).toBe(429);
    expect(await limitedPreview.json()).toMatchObject({ error: { code: "TOO_MANY_REQUESTS" } });

    await d1.db
      .prepare(
        "INSERT INTO usage_counters (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      )
      .bind(`write:${OWNER_ID}:${hour}`, LIMITS.writesPerHour)
      .run();

    const limitedMerge = await api("/restore", {
      method: "POST",
      json: { backup: SAMPLE_BACKUP, reviewed },
    });
    expect(limitedMerge.status).toBe(429);
    expect(await limitedMerge.json()).toMatchObject({ error: { code: "TOO_MANY_REQUESTS" } });
  });
});
