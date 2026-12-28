import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateErrorReference, serverErrorResponse } from "../src/lib/server-error";
import worker from "../src/worker";

const { handle, withPageCacheSpy } = vi.hoisted(() => ({ handle: vi.fn(), withPageCacheSpy: vi.fn() }));
vi.mock("@astrojs/cloudflare/handler", () => ({ handle }));
vi.mock("../src/lib/page-cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/page-cache")>();
  return {
    ...actual,
    withPageCache: (...args: Parameters<typeof actual.withPageCache>) =>
      withPageCacheSpy.getMockImplementation() ? withPageCacheSpy(...args) : actual.withPageCache(...args),
  };
});
vi.mock("cloudflare:workers", () => ({ env: {}, WorkflowEntrypoint: class {} }));

const STRICT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'";

/** Any unexpected use of a binding fails the test. */
const untouched = (extra: object = {}) =>
  new Proxy(extra, {
    get: (target, name) => {
      if (name in target) return target[name as keyof typeof target];
      throw new Error(`Used ${String(name)}`);
    },
    has: (target, name) => name in target,
  }) as never;

const ctx = { waitUntil: vi.fn() } as never;

function expectSecurityHeaders(res: Response) {
  expect(res.status).toBe(500);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(res.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
  expect(res.headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  expect(res.headers.get("Content-Security-Policy")).toBe(STRICT_CSP);
  expect(res.headers.get("X-Request-Id")).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
}

function parseLoggedError(errSpy: ReturnType<typeof vi.spyOn>, index = 0) {
  expect(errSpy).toHaveBeenCalled();
  const raw = errSpy.mock.calls[index]?.[0];
  expect(typeof raw).toBe("string");
  return JSON.parse(raw as string) as Record<string, unknown>;
}

describe("serverErrorResponse", () => {
  let errSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errSpy.mockRestore();
  });

  it("generates short non-sensitive OR-XXXX reference codes", () => {
    for (let i = 0; i < 20; i++) {
      expect(generateErrorReference()).toMatch(/^OR-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
    }
  });

  it("returns branded zero-dependency HTML for web routes without leaking internals", async () => {
    const secret = new Error("D1_ERROR: no such table: bags_secret_sql for alice@example.com");
    const res = serverErrorResponse(new Request("https://offroast.example/all?view=open&q=<script>"), secret);
    expectSecurityHeaders(res);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");

    const requestId = res.headers.get("X-Request-Id")!;
    const html = await res.text();
    expect(html).toContain("<title>Something went wrong / Off Roast</title>");
    expect(html).toContain("<h1>Something went wrong</h1>");
    expect(html).toContain("We couldn't load this page right now. Your coffee log is safe. Try again in a moment.");
    expect(html).toContain("/brand/wordmark.svg");
    expect(html).toContain("/brand/wordmark-reversed.svg");
    expect(html).toContain('class="btn" href="/all?view=open&amp;q=%3Cscript%3E">Try again</a>');
    expect(html).toContain('<a href="/">Go to Off Roast</a>');
    expect(html).toContain('<a href="/help">Help</a>');
    expect(html).toContain('<a href="/demo">Try the demo</a>');
    expect(html).toContain("<header>");
    expect(html).toContain("<footer>");
    expect(html).toContain('<nav aria-label="Footer">');
    expect(html).toContain('<a href="/changelog">Changelog</a>');
    expect(html).toContain('<a href="/privacy">Privacy</a>');
    expect(html).toContain('<a href="/terms">Terms</a>');
    expect(html).toContain("<svg viewBox=");
    expect(html).toContain(`Request ID: ${requestId}`);
    expect(html).not.toContain("<script");
    expect(html).not.toContain('rel="stylesheet"');
    expect(html).not.toContain("D1_ERROR");
    expect(html).not.toContain("bags_secret_sql");
    expect(html).not.toContain("alice@example.com");

    const refMatch = /Reference: (OR-[A-Z0-9]{4})/.exec(html);
    expect(refMatch).not.toBeNull();

    const logged = parseLoggedError(errSpy);
    expect(logged).toMatchObject({
      level: "error",
      event: "server_error",
      requestId,
      referenceId: refMatch![1],
      method: "GET",
      pathname: "/all",
      errName: "Error",
      errMessage: "D1_ERROR: no such table: bags_secret_sql for [redacted-email]",
      userHash: "anon",
    });
    expect(typeof logged.stack).toBe("string");
    expect(logged.stack).not.toContain("alice@example.com");
  });

  it("reuses a valid incoming X-Request-Id and rejects unsafe header values", async () => {
    const reused = serverErrorResponse(
      new Request("https://offroast.example/all", { headers: { "X-Request-Id": "req-abc_123.4" } }),
      new Error("boom"),
    );
    expect(reused.headers.get("X-Request-Id")).toBe("req-abc_123.4");
    expect(parseLoggedError(errSpy, 0).requestId).toBe("req-abc_123.4");
    expect(await reused.text()).toContain("Request ID: req-abc_123.4");

    const sanitized = serverErrorResponse(
      new Request("https://offroast.example/all", { headers: { "X-Request-Id": "<script>alert(1)</script>" } }),
      new Error("boom"),
    );
    const generatedId = sanitized.headers.get("X-Request-Id")!;
    expect(generatedId).not.toContain("<script>");
    expect(generatedId).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
  });

  it("uses an empty same-document retry href when the request path is /500", async () => {
    const res = serverErrorResponse(new Request("https://offroast.example/500"), new Error("boom"));
    const html = await res.text();
    expect(html).toContain('<a class="btn" href="">Try again</a>');
  });

  it("returns AstroActionError JSON for /_actions/* routes", async () => {
    const err = new Error("SQLITE_BUSY: database is locked");
    const res = serverErrorResponse(
      new Request("https://offroast.example/_actions/bags.create/", { method: "POST" }),
      err,
    );
    expectSecurityHeaders(res);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    const body = await res.json();
    expect(body).toEqual({
      type: "AstroActionError",
      code: "INTERNAL_SERVER_ERROR",
      message: "Something went wrong. Try again in a moment.",
      status: 500,
    });
    expect(JSON.stringify(body)).not.toContain("SQLITE_BUSY");
    expect(parseLoggedError(errSpy)).toMatchObject({
      level: "error",
      event: "server_error",
      requestId: res.headers.get("X-Request-Id"),
      referenceId: expect.stringMatching(/^OR-[A-Z0-9]{4}$/),
      method: "POST",
      pathname: "/_actions/bags.create/",
      errName: "Error",
    });
  });

  it("returns structured error JSON for /api/* routes", async () => {
    const err = new Error("R2 bucket timeout");
    const res = serverErrorResponse(new Request("https://offroast.example/api/export"), err);
    expectSecurityHeaders(res);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    const body = await res.json();
    expect(body).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong. Try again in a moment.",
      },
    });
    expect(JSON.stringify(body)).not.toContain("R2 bucket timeout");
  });
});

describe("worker fetch outer error boundary", () => {
  let errSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    handle.mockReset();
    withPageCacheSpy.mockReset();
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errSpy.mockRestore();
  });

  it("returns branded 500 HTML with X-Request-Id and security headers when withPageCache() throws", async () => {
    withPageCacheSpy.mockRejectedValueOnce(new Error("Cache API crashed"));
    const res = (await worker.fetch(
      new Request("https://offroast.example/", { headers: { "X-Request-Id": "cache-req-7" } }) as never,
      untouched({ MAINTENANCE: "0" }),
      ctx,
    )) as Response;

    expectSecurityHeaders(res);
    expect(res.headers.get("X-Request-Id")).toBe("cache-req-7");
    expect(handle).not.toHaveBeenCalled();
    expect(parseLoggedError(errSpy)).toMatchObject({
      event: "server_error",
      requestId: "cache-req-7",
      method: "GET",
      pathname: "/",
      errName: "Error",
      errMessage: "Cache API crashed",
    });
    const html = await res.text();
    expect(html).toContain("Something went wrong");
    expect(html).not.toContain("Cache API crashed");
  });

  it("returns branded 500 HTML when handle() throws on a web route without live bindings", async () => {
    handle.mockRejectedValueOnce(new Error("Adapter crashed: D1 unavailable"));
    const res = (await worker.fetch(
      new Request("https://offroast.example/all", { headers: { "X-Request-Id": "worker-req-1" } }) as never,
      untouched({ MAINTENANCE: "0" }),
      ctx,
    )) as Response;

    expectSecurityHeaders(res);
    expect(res.headers.get("X-Request-Id")).toBe("worker-req-1");
    expect(parseLoggedError(errSpy)).toMatchObject({
      event: "server_error",
      requestId: "worker-req-1",
      method: "GET",
      pathname: "/all",
      errName: "Error",
    });
    const html = await res.text();
    expect(html).toContain("Something went wrong");
    expect(html).toContain("Your coffee log is safe");
    expect(html).not.toContain("Adapter crashed");
  });

  it("returns 500 JSON when handle() throws on /api/export", async () => {
    handle.mockRejectedValueOnce(new Error("D1 export failure"));
    const res = (await worker.fetch(
      new Request("https://offroast.example/api/export") as never,
      untouched({ MAINTENANCE: "0" }),
      ctx,
    )) as Response;

    expectSecurityHeaders(res);
    expect(await res.json()).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong. Try again in a moment.",
      },
    });
  });

  it("returns AstroActionError 500 JSON when handle() throws on /_actions/*", async () => {
    handle.mockRejectedValueOnce(new Error("Action handler failure"));
    const res = (await worker.fetch(
      new Request("https://offroast.example/_actions/bags.create/", { method: "POST" }) as never,
      untouched({ MAINTENANCE: "0" }),
      ctx,
    )) as Response;

    expectSecurityHeaders(res);
    expect(await res.json()).toEqual({
      type: "AstroActionError",
      code: "INTERNAL_SERVER_ERROR",
      message: "Something went wrong. Try again in a moment.",
      status: 500,
    });
  });
});
