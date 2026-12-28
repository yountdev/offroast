import { createContext } from "astro/middleware";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleApi, type ApiEnv } from "../src/lib/api/v1";
import { purgeAccounts } from "../src/lib/auth/account";
import { SUPPORTED_PASSKEY_ALGORITHMS, registrationOptions } from "../src/lib/auth/passkeys";
import { createBearerSession, SESSION_COOKIE } from "../src/lib/auth/sessions";
import { OWNER_ID, resolveUserForEmail } from "../src/lib/auth/users";
import { matchesImageType, storeBagImageBytes } from "../src/lib/scrape-image";
import { localD1 } from "./helpers/d1";

const { getActionContext, prepare } = vi.hoisted(() => ({
  getActionContext: vi.fn(),
  prepare: vi.fn(),
}));
vi.mock("astro:actions", () => ({ getActionContext }));
vi.mock("astro:middleware", () => import("astro/middleware"));
vi.mock("cloudflare:workers", () => ({ env: { DB: { prepare }, RP_ID: "offroast.example" } }));

const { onRequest } = await import("../src/middleware");

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  prepare.mockReset();
  getActionContext.mockReset().mockReturnValue({});
  await d1.reset();
});

describe("photo magic bytes (2.3)", () => {
  const bytes = (...values: number[]) => new Uint8Array(values).buffer;
  const ascii = (text: string) => new TextEncoder().encode(text).buffer;

  it("accepts matching signatures for JPEG, PNG, GIF, WebP and AVIF", () => {
    expect(matchesImageType(bytes(0xff, 0xd8, 0xff, 0xe0), "image/jpeg")).toBe(true);
    expect(matchesImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "image/png")).toBe(true);
    expect(matchesImageType(ascii("GIF89a1234"), "image/gif")).toBe(true);
    expect(matchesImageType(ascii("RIFF\x00\x00\x00\x00WEBP"), "image/webp")).toBe(true);
    expect(matchesImageType(ascii("\x00\x00\x00\x10ftypavif"), "image/avif")).toBe(true);
    expect(matchesImageType(ascii("\x00\x00\x00\x18ftypmif1\x00\x00\x00\x00avif"), "image/avif")).toBe(true);
  });

  it("rejects mislabeled payloads", async () => {
    const html = ascii("<html>not a photo</html>");
    expect(matchesImageType(html, "image/jpeg")).toBe(false);
    expect(matchesImageType(html, "image/png")).toBe(false);
    expect(matchesImageType(bytes(0xff, 0xd8, 0xff), "image/png")).toBe(false);
    expect(matchesImageType(ascii("\x00\x00\x00\x10ftypisom"), "image/avif")).toBe(false);
    expect(matchesImageType(ascii("\x00\x00\x00\x00ftypmif1\x00\x00\x00\x00avif"), "image/avif")).toBe(false);
    expect(matchesImageType(ascii(`\x00\x00\x04\x00ftypmif1${"\x00".repeat(256)}avif`), "image/avif")).toBe(false);

    const res = await storeBagImageBytes(d1.bucket, d1.db, OWNER_ID, 1, html, "image/jpeg");
    expect(res).toEqual({ ok: false, reason: "Image contents don't match its declared type." });
  });
});

describe("middleware security headers and cookie handling (2.5, #112)", () => {
  it("sends security headers on redirects and 401 responses", async () => {
    const context = createContext({
      request: new Request("https://offroast.example/settings"),
      defaultLocale: "",
    });
    const res = (await onRequest(
      context,
      vi.fn(async () => new Response("ok")),
    ))!;
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/login");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("clones immutable redirect responses so security headers are still sent", async () => {
    const context = createContext({
      request: new Request("https://offroast.example/"),
      defaultLocale: "",
    });
    const res = (await onRequest(
      context,
      vi.fn(async () => Response.redirect("https://offroast.example/login", 302)),
    ))!;
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://offroast.example/login");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("leaves the session cookie alone on refused /api/ requests", async () => {
    prepare.mockReturnValue({ bind: () => ({ first: async () => null }) });
    const context = createContext({
      request: new Request("https://offroast.example/api/bags/1/image", {
        headers: { Cookie: `${SESSION_COOKIE}=stale-token` },
      }),
      defaultLocale: "",
    });
    const res = (await onRequest(
      context,
      vi.fn(async () => new Response("ok")),
    ))!;
    expect(res.status).toBe(401);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect([...context.cookies.headers()].filter((c) => c.startsWith(`${SESSION_COOKIE}=`))).toEqual([]);
  });
});

describe("user id non-reuse (3.6)", () => {
  it("never reuses the highest user id after that account is deleted", async () => {
    await d1.db
      .prepare(
        "INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open') ON CONFLICT (user_id, key) DO UPDATE SET value = 'open'",
      )
      .run();

    const first = await resolveUserForEmail(d1.db, { email: "first@example.com", purpose: "signup", inviteHash: null });
    expect(first?.created).toBe(true);
    await d1.db.prepare("DELETE FROM users WHERE id = ?").bind(first!.id).run();

    const second = await resolveUserForEmail(d1.db, {
      email: "second@example.com",
      purpose: "signup",
      inviteHash: null,
    });
    expect(second?.created).toBe(true);
    expect(second!.id).toBeGreaterThan(first!.id);
  });

  it("never reuses a pre-existing highest user id after purgeAccounts deletes it", async () => {
    await d1.db
      .prepare(
        "INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open') ON CONFLICT (user_id, key) DO UPDATE SET value = 'open'",
      )
      .run();
    const now = "2026-12-28T00:00:00.000Z";
    await d1.db
      .prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (5, 'legacy@example.com', randomblob(32), ?, ?, ?)",
      )
      .bind(now, now, now)
      .run();

    expect(await purgeAccounts(d1.db, d1.bucket, Date.parse("2026-12-28T01:00:00.000Z"))).toBe(1);

    const next = await resolveUserForEmail(d1.db, {
      email: "after-purge@example.com",
      purpose: "signup",
      inviteHash: null,
    });
    expect(next?.created).toBe(true);
    expect(next!.id).toBeGreaterThan(5);
  });
});

describe("API verify rate limit and scrubbed error logs (2.4, 3.8)", () => {
  it("enforces VERIFY_LIMITER on auth/email/verify", async () => {
    const env: ApiEnv = {
      DB: d1.db,
      BACKUPS: d1.bucket,
      EMAIL: { send: vi.fn() } as unknown as SendEmail,
      ORIGIN: "https://offroast.example",
      RP_ID: "localhost",
      SIGN_IN_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
      EMAIL_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
      VERIFY_LIMITER: { limit: async () => ({ success: false }) } as RateLimit,
      MAIL_FROM: "app@example.com",
      APPLE_APP_IDS: "TEAM.app",
    };
    const res = await handleApi(
      new Request("https://offroast.example/api/v1/auth/email/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request: "x".repeat(24), code: "12345678" }),
      }),
      env,
      () => {
        throw new Error("should not reach dataFor");
      },
    );
    expect(res.status).toBe(429);
  });

  it("logs structured JSON with redacted message, stack, requestId, and hashed user id on unexpected API errors", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { token } = await createBearerSession(d1.db, OWNER_ID, "passkey", "iPhone");
    const env: ApiEnv = {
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
    const res = await handleApi(
      new Request("https://offroast.example/api/v1/bags", {
        headers: { Authorization: `Bearer ${token}`, "X-Request-Id": "api-req-99" },
      }),
      env,
      () => {
        throw new TypeError("secret@example.com leaked");
      },
    );
    expect(res.status).toBe(500);
    expect(res.headers.get("X-Request-Id")).toBe("api-req-99");
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(spy.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(logged).toMatchObject({
      level: "error",
      event: "api_error",
      requestId: "api-req-99",
      method: "GET",
      pathname: "/api/v1/bags",
      errName: "TypeError",
      errMessage: "[redacted-email] leaked",
      userHash: expect.stringMatching(/^[A-Za-z0-9_-]{12}$/),
    });
    expect(typeof logged.stack).toBe("string");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("secret@example.com");
    spy.mockRestore();
  });
});

describe("passkey algorithms (4.2)", () => {
  it("sets supportedAlgorithmIDs explicitly in registrationOptions", async () => {
    const options = await registrationOptions(d1.db, OWNER_ID, {
      rpID: "coffee.example.com",
      origin: "https://coffee.example.com",
      origins: ["https://coffee.example.com"],
      local: false,
    });
    expect(options.pubKeyCredParams.map((p) => p.alg)).toEqual([...SUPPORTED_PASSKEY_ALGORITHMS]);
  });
});
