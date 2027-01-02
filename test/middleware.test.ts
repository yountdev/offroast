import { createContext } from "astro/middleware";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { onRequest } from "../src/middleware";

const { getActionContext, prepare, waitUntil } = vi.hoisted(() => ({
  getActionContext: vi.fn(),
  prepare: vi.fn(),
  waitUntil: vi.fn(),
}));
vi.mock("astro:actions", () => ({ getActionContext }));
vi.mock("astro:middleware", () => import("astro/middleware"));
vi.mock("cloudflare:workers", () => ({ env: { DB: { prepare }, RP_ID: "offroast.example" }, waitUntil }));

beforeEach(() => {
  prepare.mockReset();
  waitUntil.mockReset();
  getActionContext.mockReset().mockReturnValue({});
});

function request(path: string, init?: RequestInit, routePattern = "", nextResponse?: Response) {
  const context = createContext({
    request: new Request(new URL(path, "https://offroast.example"), init),
    defaultLocale: "",
  });
  Object.defineProperty(context, "routePattern", { value: routePattern });
  const next = vi.fn(async () => nextResponse ?? new Response("Rendered"));
  const response = Promise.resolve(onRequest(context, next)).then((result) => {
    if (!result) throw new Error("Expected a middleware response");
    return result;
  });
  return { context, next, response };
}

describe("public landing route", () => {
  it.each([
    ["GET", "/"],
    ["GET", "/demo"],
    ["HEAD", "/demo"],
    ["GET", "/?view=frozen"],
    ["HEAD", "/"],
  ])("allows anonymous %s %s without querying the database", async (method, path) => {
    const { context, next, response } = request(path, { method });

    expect((await response).headers.get("Cache-Control")).toBe("private, no-store");
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
    expect(context.locals.session).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("keeps the demo independent of an existing session", async () => {
    const { context, response } = request("/demo", { headers: { Cookie: SESSION_COOKIE + "=session-token" } });
    expect((await response).status).toBe(200);
    expect(context.locals.session).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("passes the session through for the filtered queue", async () => {
    prepare.mockReturnValue({
      bind: () => ({
        first: async () => ({
          method: "passkey",
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      }),
    });
    const { context, next, response } = request("/?view=frozen", {
      headers: { Cookie: SESSION_COOKIE + "=session-token" },
    });

    expect((await response).headers.get("Cache-Control")).toBe("private, no-store");
    expect(context.locals.session?.method).toBe("passkey");
    expect(context.url.searchParams.get("view")).toBe("frozen");
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(new URL("https://offroast.example/queue?view=frozen"));
  });

  it("rewrites signed-in / to /queue without a query string", async () => {
    prepare.mockReturnValue({
      bind: () => ({
        first: async () => ({
          method: "passkey",
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      }),
    });
    const { next, response } = request("/", {
      headers: { Cookie: SESSION_COOKIE + "=session-token" },
    });

    expect((await response).status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(new URL("https://offroast.example/queue"));
  });

  it("keeps a route's own Cache-Control for signed-in requests", async () => {
    prepare.mockReturnValue({
      bind: () => ({
        first: async () => ({
          method: "passkey",
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      }),
    });
    const { next, response } = request("/api/bags/1/image?v=key", {
      headers: { Cookie: SESSION_COOKIE + "=session-token" },
    });
    next.mockResolvedValueOnce(
      new Response("image", { headers: { "Cache-Control": "private, max-age=31536000, immutable" } }),
    );

    expect((await response).headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
  });
});

describe("a cookie whose session is gone", () => {
  const Cookie = SESSION_COOKIE + "=replaced-token";
  const cleared = (context: ReturnType<typeof request>["context"]) =>
    [...context.cookies.headers()].filter((c) => c.startsWith(SESSION_COOKIE + "="));
  beforeEach(() => void prepare.mockReturnValue({ bind: () => ({ first: async () => null }) }));

  it.each(["/_actions/auth.passkeys", "/_actions/bags.list/"])(
    "is left alone by %s, which may finish after a new sign-in",
    async (path) => {
      const { context, next, response } = request(path, { method: "POST", headers: { Cookie } });
      expect((await response).status).toBe(401);
      expect(next).not.toHaveBeenCalled();
      expect(cleared(context)).toEqual([]);
    },
  );

  it.each(["/settings/account", "/"])("is deleted when %s loads", async (path) => {
    const { context, response } = request(path, { headers: { Cookie } });
    await response;
    expect(cleared(context)).toHaveLength(1);
    expect(cleared(context)[0]).toMatch(/=deleted;.*Expires=Thu, 01 Jan 1970/);
  });
});

describe("anonymous route and action guards", () => {
  it.each(["/settings", "/bags/1", "/board"])("redirects %s to sign-in", async (path) => {
    const { next, response } = request(path);
    const result = await response;

    expect(result.status).toBe(303);
    expect(result.headers.get("Location")).toBe("/login");
    expect(next).not.toHaveBeenCalled();
  });

  it.each(["/login", "/login/email", "/signup", "/signup/email", "/account-deleted"])(
    "continues to serve %s",
    async (path) => {
      const { next, response } = request(path);

      expect((await response).status).toBe(200);
      expect(next).toHaveBeenCalledOnce();
    },
  );

  it.each(["/api/export", "/api/restore", "/api/bags/1/image"])(
    "blocks anonymous access to %s with structured 401 JSON before dispatch",
    async (path) => {
      const { next, response } = request(path);
      const res = await response;

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({
        error: { code: "UNAUTHORIZED", message: "Your session expired. Sign in again." },
      });
      expect(next).not.toHaveBeenCalled();
    },
  );

  it("blocks anonymous access to /_actions/unknown with plain-text 401 before dispatch", async () => {
    const { next, response } = request("/_actions/unknown");
    const res = await response;

    expect(res.status).toBe(401);
    expect(await res.text()).toBe("Unauthorized");
    expect(next).not.toHaveBeenCalled();
  });

  it.each(["auth.passkeys", "unknown", ""])("rejects the form action %j at the root", async (name) => {
    if (name) getActionContext.mockReturnValue({ action: { name, calledFrom: "form" } });
    const { next, response } = request("/?_action=" + name, { method: "POST" });

    expect((await response).status).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows the public sign-in action on its RPC route", async () => {
    getActionContext.mockReturnValue({ action: { name: "auth.signInOptions", calledFrom: "rpc" } });
    const { next, response } = request("/_actions/auth.signInOptions", { method: "POST" });

    expect((await response).status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(["/settings", "/api/bags/1/image"])(
    "keeps %s protected when a public action is submitted to it",
    async (path) => {
      getActionContext.mockReturnValue({ action: { name: "auth.signInOptions", calledFrom: "form" } });
      const { next, response } = request(path + "?_action=auth.signInOptions", { method: "POST" });

      expect((await response).status).toBe(401);
      expect(next).not.toHaveBeenCalled();
    },
  );
});

describe("unknown URLs", () => {
  it.each([
    ["/missing", "/404", "POST"],
    ["/404", "/404", "POST"],
    ["/queue", "/queue", "POST"],
    ["/queue/", "/queue", "PUT"],
  ])("returns a direct 404 for %s (%s, %s) before action dispatch", async (path, pattern, method) => {
    const { next, response } = request(`${path}?_action=auth.signOut`, { method }, pattern);
    const result = await response;
    expect(result.status).toBe(404);
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    expect(next).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it.each([undefined, { headers: { Cookie: SESSION_COOKIE + "=session-token" } }, { method: "HEAD" }])(
    "render the 404 route without a session lookup (%j)",
    async (init) => {
      const { next, response } = request("/wp-login.php", init, "/404", new Response("Not found", { status: 404 }));
      const result = await response;

      expect(result.status).toBe(404);
      expect(next).toHaveBeenCalledOnce();
      expect(next).toHaveBeenCalledWith();
      expect(result.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(result.headers.get("Cache-Control")).toBe("private, no-store");
      expect(prepare).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["/queue", undefined],
    ["/queue/", undefined],
    ["/queue", { headers: { Cookie: SESSION_COOKIE + "=session-token" } }],
    ["/queue?view=frozen", { headers: { Cookie: SESSION_COOKIE + "=session-token" } }],
    ["/queue", { method: "HEAD" }],
  ])("rewrites direct external requests to %s (%j) to /404", async (path, init) => {
    const { next, response } = request(path, init, "/queue", new Response("Not found", { status: 404 }));
    const result = await response;

    expect(result.status).toBe(404);
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(new URL("https://offroast.example/404"));
    expect(result.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe("referral links", () => {
  it("sends /?ref= to a page with a path of its own, which analytics can count", async () => {
    const { next, response } = request("/?ref=Reddit");
    const res = await response;
    expect([res.status, res.headers.get("Location")]).toEqual([302, "/r/reddit"]);
    expect(next).not.toHaveBeenCalled();
    expect((await request("/r/reddit").response).status).toBe(200);
  });

  it.each(["/?ref=", "/?ref=%2F%2Fevil.example", "/?ref=a%20b"])("shows the homepage for %s", async (path) => {
    expect((await request(path).response).status).toBe(200);
  });
});

describe("trailing-slash redirects", () => {
  it.each([
    ["GET", "/demo/", "/demo"],
    ["HEAD", "/demo/", "/demo"],
    ["GET", "/demo//", "/demo"],
    ["GET", "/help/", "/help"],
    ["HEAD", "/help/", "/help"],
    ["GET", "/help/freezing/", "/help/freezing"],
    ["GET", "/help/?q=rest", "/help?q=rest"],
    ["GET", "/changelog/", "/changelog"],
    ["GET", "/privacy/", "/privacy"],
    ["GET", "/terms/", "/terms"],
    ["GET", "/login/", "/login"],
    ["GET", "/signup/", "/signup"],
    ["GET", "/r/reddit/", "/r/reddit"],
  ])("redirects %s %s to %s with 301", async (method, path, expectedLocation) => {
    const { next, response } = request(path, { method });
    const res = await response;

    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe(expectedLocation);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(next).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it.each([
    ["GET", "/"],
    ["HEAD", "/"],
    ["POST", "/login/"],
    ["POST", "/help/"],
    ["GET", "/api/export/"],
    ["GET", "/_actions/unknown/"],
    ["GET", "/settings/"],
  ])("does not 301-redirect %s %s", async (method, path) => {
    const { response } = request(path, { method });
    expect((await response).status).not.toBe(301);
  });

  it("does not redirect protocol-relative paths off-site", async () => {
    const context = createContext({
      request: new Request("https://offroast.example//evil.example/"),
      defaultLocale: "",
    });
    const next = vi.fn(async () => new Response("Rendered"));
    const res = (await onRequest(context, next))!;

    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/login");
    expect(next).not.toHaveBeenCalled();
  });
});

describe("native API", () => {
  it("leaves /api/v1 to its own bearer check without reading the cookie", async () => {
    const { context, next, response } = request("/api/v1/bags", {
      headers: { Cookie: SESSION_COOKIE + "=session-token" },
    });
    const res = await response;
    expect(next).toHaveBeenCalledOnce();
    expect(context.locals.session).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("still guards the older /api routes", async () => {
    const { next, response } = request("/api/export");
    expect((await response).status).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });
});

describe("content security policy", () => {
  it.each([
    ["/settings/account", true],
    ["/", true],
    ["/login", false],
  ])("on %s allows WebAssembly only when signed in", async (path, signedIn) => {
    vi.stubEnv("PROD", true);
    vi.stubGlobal("__CSP__", "default-src 'self'; script-src 'self'");
    prepare.mockReturnValue({
      bind: () => ({
        first: async () => ({
          method: "passkey",
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      }),
    });
    const headers = signedIn ? { Cookie: SESSION_COOKIE + "=session-token" } : undefined;
    const policy = (await request(path, { headers }).response).headers.get("Content-Security-Policy");
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    expect(policy?.includes("'wasm-unsafe-eval'")).toBe(signedIn);
  });
});

describe("server error boundary", () => {
  const STRICT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'";

  function stubSignedInSession() {
    prepare.mockReturnValue({
      bind: () => ({
        first: async () => ({
          user_id: 1,
          method: "passkey",
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      }),
    });
  }

  it("returns a branded 500 page with strict security headers when readSession throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("PROD", true);
    vi.stubGlobal("__CSP__", "default-src 'self'; script-src 'self'");
    prepare.mockImplementation(() => {
      throw new Error("D1_ERROR: SQLITE_IOERR");
    });

    try {
      const { next, response } = request("/all", {
        headers: { Cookie: SESSION_COOKIE + "=session-token" },
      });
      const res = await response;

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toBe(500);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
      expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(res.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
      expect(res.headers.get("Permissions-Policy")).toBe(
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      );
      expect(res.headers.get("Content-Security-Policy")).toBe(STRICT_CSP);
      expect(res.headers.get("X-Request-Id")).toMatch(/^[A-Za-z0-9._-]{1,64}$/);

      const html = await res.text();
      expect(html).toContain("Something went wrong");
      expect(html).toContain("Your coffee log is safe");
      expect(html).toContain('href="/all">Try again</a>');
      expect(html).toContain('href="/">Go to Off Roast</a>');
      expect(html).toContain('href="/help">Help</a>');
      expect(html).toContain('href="/demo">Try the demo</a>');
      expect(html).toMatch(/Reference: OR-[A-Z0-9]{4}/);
      expect(html).not.toContain("SQLITE_IOERR");

      const logged = JSON.parse(errSpy.mock.calls[0][0] as string) as Record<string, unknown>;
      expect(logged).toMatchObject({
        level: "error",
        event: "server.error",
        requestId: res.headers.get("X-Request-Id"),
        referenceId: expect.stringMatching(/^OR-[A-Z0-9]{4}$/),
        method: "GET",
        path: "/all",
        errorName: "Error",
        userHash: "anon",
      });
    } finally {
      errSpy.mockRestore();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("returns a branded 500 page when an SSR route throws inside next()", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    stubSignedInSession();
    try {
      const context = createContext({
        request: new Request("https://offroast.example/all", {
          headers: { Cookie: SESSION_COOKIE + "=session-token", "X-Request-Id": "mw-req-42" },
        }),
        defaultLocale: "",
      });
      const next = vi.fn(async () => {
        throw new Error("SSR render failure: secret column");
      });
      const res = (await onRequest(context, next))!;

      expect(res.status).toBe(500);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("Content-Security-Policy")).toBe(STRICT_CSP);
      expect(res.headers.get("X-Request-Id")).toBe("mw-req-42");
      const logged = JSON.parse(errSpy.mock.calls[0][0] as string) as Record<string, unknown>;
      expect(logged).toMatchObject({
        event: "server.error",
        requestId: "mw-req-42",
        method: "GET",
        path: "/all",
        errorName: "Error",
        userHash: expect.stringMatching(/^[A-Za-z0-9_-]{12}$/),
      });
      const html = await res.text();
      expect(html).toContain("Something went wrong");
      expect(html).not.toContain("secret column");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("returns 500 JSON when /api/export throws inside next()", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    stubSignedInSession();
    try {
      const context = createContext({
        request: new Request("https://offroast.example/api/export", {
          headers: { Cookie: SESSION_COOKIE + "=session-token" },
        }),
        defaultLocale: "",
      });
      const next = vi.fn(async () => {
        throw new Error("D1 export query failed");
      });
      const res = (await onRequest(context, next))!;

      expect(res.status).toBe(500);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("Content-Security-Policy")).toBe(STRICT_CSP);
      expect(await res.json()).toEqual({
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "Something went wrong. Try again in a moment.",
        },
      });
    } finally {
      errSpy.mockRestore();
    }
  });

  it("returns AstroActionError 500 JSON when an /_actions/* route throws inside next()", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    stubSignedInSession();
    try {
      const context = createContext({
        request: new Request("https://offroast.example/_actions/bags.create/", {
          method: "POST",
          headers: { Cookie: SESSION_COOKIE + "=session-token" },
        }),
        defaultLocale: "",
      });
      const next = vi.fn(async () => {
        throw new Error("Unexpected D1 error");
      });
      const res = (await onRequest(context, next))!;

      expect(res.status).toBe(500);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("Content-Security-Policy")).toBe(STRICT_CSP);
      expect(await res.json()).toEqual({
        type: "AstroActionError",
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong. Try again in a moment.",
        status: 500,
      });
    } finally {
      errSpy.mockRestore();
    }
  });
});

describe("closing-account lock", () => {
  const Cookie = SESSION_COOKIE + "=closing-session-token";

  function stubClosingSession() {
    prepare.mockReturnValue({
      bind: () => ({
        first: async () => ({
          id_hash: "closing-hash",
          user_id: 1,
          time_zone: "UTC",
          deleting_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          method: "passkey",
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      }),
    });
  }

  beforeEach(() => {
    stubClosingSession();
  });

  it.each(["/", "/all", "/settings", "/settings/account", "/bags/1"])(
    "redirects non-closing page %s to /closing with 303",
    async (path) => {
      const { next, response } = request(path, { headers: { Cookie } });
      const res = await response;

      expect(res.status).toBe(303);
      expect(res.headers.get("Location")).toBe("/closing");
      expect(next).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["/_actions/bags.create", "bags.create", "rpc"],
    ["/_actions/account.delete", "account.delete", "rpc"],
    ["/?_action=bags.create", "bags.create", "form"],
  ] as const)("blocks non-closing action %s with 403", async (path, name, calledFrom) => {
    getActionContext.mockReturnValue({ action: { name, calledFrom } });
    const { next, response } = request(path, { method: "POST", headers: { Cookie } });
    const res = await response;

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("This account is being deleted");
    expect(next).not.toHaveBeenCalled();
  });

  it.each(["/api/export", "/api/restore", "/api/bags/1/image"])(
    "blocks API path %s with structured 403 ACCOUNT_DELETING JSON",
    async (path) => {
      const { next, response } = request(path, { headers: { Cookie } });
      const res = await response;

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: { code: "ACCOUNT_DELETING", message: "This account is being deleted." },
      });
      expect(next).not.toHaveBeenCalled();
    },
  );

  it("allows /closing", async () => {
    const { next, response } = request("/closing", { headers: { Cookie } });
    expect((await response).status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(["account.keep", "auth.signOut"])("allows closing action %s", async (name) => {
    getActionContext.mockReturnValue({ action: { name, calledFrom: "form" } });
    const { next, response } = request(`/closing?_action=${name}`, { method: "POST", headers: { Cookie } });

    expect((await response).status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(["/help", "/help/freezing", "/changelog", "/privacy", "/terms", "/r/reddit", "/demo"])(
    "allows %s while the account is closing",
    async (path) => {
      const { next, response } = request(path, { headers: { Cookie } });
      expect((await response).status).toBe(200);
      expect(next).toHaveBeenCalledOnce();
    },
  );
});

describe("deferred daily session refresh", () => {
  const Cookie = SESSION_COOKIE + "=refresh-token";

  function deferredGate() {
    let resolve!: () => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function stubRefreshEligibleSession(runUpdate: () => Promise<unknown>) {
    const staleExpiry = new Date(Date.now() + 28 * 86_400_000).toISOString();
    prepare.mockImplementation((sql: string) => {
      if (sql.startsWith("SELECT")) {
        return {
          bind: () => ({
            first: async () => ({
              id_hash: "hash",
              user_id: 1,
              time_zone: "UTC",
              deleting_at: null,
              method: "passkey",
              created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
              expires_at: staleExpiry,
            }),
          }),
        };
      }
      return {
        bind: () => ({
          run: runUpdate,
        }),
      };
    });
  }

  it("returns the response and sets the renewed cookie while the D1 UPDATE is still pending", async () => {
    const gate = deferredGate();
    let updateResolved = false;
    stubRefreshEligibleSession(async () => {
      await gate.promise;
      updateResolved = true;
      return { meta: { changes: 1 } };
    });

    const { context, next, response } = request("/all", { headers: { Cookie } });
    const res = await response;

    expect(res.status).toBe(200);
    expect(next).toHaveBeenCalledOnce();
    expect(context.locals.session?.method).toBe("passkey");
    expect(updateResolved).toBe(false);
    expect(waitUntil).toHaveBeenCalledOnce();

    const setCookies = [...context.cookies.headers()];
    expect(setCookies.some((header) => header.startsWith(`${SESSION_COOKIE}=refresh-token;`))).toBe(true);

    gate.resolve();
    await waitUntil.mock.calls[0][0];
    expect(updateResolved).toBe(true);
  });

  it("logs a structured warning and still returns 200 when the deferred D1 UPDATE fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gate = deferredGate();
    stubRefreshEligibleSession(async () => {
      await gate.promise;
      throw Object.assign(new Error("D1_ERROR: SQLITE_BUSY"), { code: "D1_ERROR" });
    });

    try {
      const { next, response } = request("/all", { headers: { Cookie } });
      const res = await response;

      expect(res.status).toBe(200);
      expect(next).toHaveBeenCalledOnce();
      expect(waitUntil).toHaveBeenCalledOnce();

      gate.resolve();
      await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalledOnce();
      const entry = JSON.parse(String(warnSpy.mock.calls[0][0])) as Record<string, unknown>;
      expect(entry).toMatchObject({
        level: "warn",
        event: "auth.session_refresh_failed",
        kind: "cookie",
        errorName: "Error",
        errorCode: "D1_ERROR",
        errorMessage: "D1_ERROR: SQLITE_BUSY",
      });
    } finally {
      warnSpy.mockRestore();
    }
  });
});
