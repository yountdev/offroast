import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { pageMode } from "../src/lib/auth/users";
import { withPageCache } from "../src/lib/page-cache";

const store = new Map<string, { response: Response; expiresAt: number | null }>();
let mode: string | null = "closed";
const prepare = vi.fn(() => ({
  first: async () => {
    if (mode === "down") throw new Error("down");
    return mode;
  },
}));
const db = { prepare };
const env = (extra = {}) => ({ DB: db, ...extra }) as unknown as Env;
const pageEntries = () => [...store.entries()].filter(([url]) => !url.includes("/__page-cache/mode"));

function maxAgeMs(res: Response): number | null {
  const match = res.headers.get("Cache-Control")?.match(/(?:^|,\s*)max-age=(\d+)/i);
  return match ? Number(match[1]) * 1000 : null;
}

beforeEach(() => {
  vi.useFakeTimers();
  store.clear();
  mode = "closed";
  prepare.mockClear();
  vi.stubGlobal("caches", {
    default: {
      match: async (r: Request) => {
        const entry = store.get(r.url);
        if (!entry) return undefined;
        if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
          store.delete(r.url);
          return undefined;
        }
        return entry.response.clone();
      },
      put: async (r: Request, res: Response) => {
        const ttl = maxAgeMs(res);
        store.set(r.url, { response: res, expiresAt: ttl === null ? null : Date.now() + ttl });
      },
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function visits(
  path: string,
  {
    init,
    page = () => new Response("page", { headers: { "Cache-Control": "private, no-store", "X-Frame-Options": "DENY" } }),
    extra,
  }: { init?: RequestInit; page?: () => Response; extra?: object } = {},
) {
  const render = vi.fn(async () => page());
  const waits: Promise<unknown>[] = [];
  let last!: Response;
  for (let i = 0; i < 2; i++) {
    last = await withPageCache(
      new Request(`https://a.example${path}`, init),
      env(extra),
      { waitUntil: (p) => void waits.push(p) },
      render,
    );
    await Promise.all(waits);
  }
  return { renders: render.mock.calls.length, last };
}

test.each(["/", "/help", "/help/freezing", "/changelog", "/privacy", "/terms"])(
  "%s renders once for signed-out visitors and keeps its headers",
  async (path) => {
    const { renders, last } = await visits(path);
    expect(renders).toBe(1);
    expect(await last.text()).toBe("page");
    expect(last.headers.get("Cache-Control")).toBe("private, no-store");
    expect(last.headers.get("X-Frame-Options")).toBe("DENY");
  },
);

test("signed-in, private and unusual requests always render", async () => {
  const always = async (path: string, options?: Parameters<typeof visits>[1]) =>
    expect((await visits(path, options)).renders, path).toBe(2);
  await always("/", { init: { headers: { Cookie: `a=b; ${SESSION_COOKIE}=token` } } });
  await always("/", { extra: { DEV_BYPASS_AUTH: "1" } });
  await always("/", { init: { method: "POST" } });
  await always("/?ref=reddit");
  for (const path of ["/login", "/signup", "/all", "/queue", "/settings/account", "/api/export"]) await always(path);
  await always("/help/nope", { page: () => new Response(null, { status: 404 }) });
  await always("/help", { page: () => new Response("x", { headers: { "Set-Cookie": "a=b" } }) });
  expect(pageEntries()).toHaveLength(0);
});

test.each([
  "/?x=1",
  "/?view=frozen",
  "/?ref=a%20b",
  "/help?x=1",
  "/help/freezing?a=1&b=2",
  "/changelog?",
  "/r/reddit?x=1",
])("%s uses the saved copy", async (path) => {
  await visits(path.split("?")[0]);
  expect((await visits(path)).renders).toBe(0);
  expect(pageEntries()).toHaveLength(1);
});

test("HEAD uses the saved copy without a body, and never saves one", async () => {
  expect((await visits("/help", { init: { method: "HEAD" } })).renders).toBe(2);
  expect(pageEntries()).toHaveLength(0);
  await visits("/help");
  const { renders, last } = await visits("/help", { init: { method: "HEAD" } });
  expect(renders).toBe(0);
  expect(await last.text()).toBe("");
  expect(last.headers.get("X-Frame-Options")).toBe("DENY");
});

test("referral links share the homepage's copy", async () => {
  await visits("/");
  expect((await visits("/r/reddit")).renders).toBe(0);
  expect(pageEntries()).toHaveLength(1);
});

test.each(["/", "/help"])("%s follows the sign-up mode after the mode cache TTL expires", async (path) => {
  await visits(path);
  mode = "open";
  expect((await visits(path)).renders).toBe(0);
  vi.advanceTimersByTime(60_000);
  expect((await visits(path)).renders).toBe(1);
  expect(pageEntries()).toHaveLength(2);
});

test("warm public page hits make zero D1 queries across routes", async () => {
  await visits("/");
  await visits("/help");
  await visits("/r/reddit");
  expect(prepare).toHaveBeenCalledTimes(1);

  prepare.mockClear();
  for (const path of ["/", "/help", "/r/reddit", "/?x=1", "/help?x=1"]) {
    expect((await visits(path)).renders).toBe(0);
  }
  expect(prepare).toHaveBeenCalledTimes(0);
});

test("when the database is down, pages use the closed copy, log the error, and never save one", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mode = "down";
    expect((await visits("/help")).renders).toBe(2);
    expect(store.size).toBe(0);
    expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "page_cache_signupmode_lookup_failed", errorName: expect.any(String) }),
    );
    mode = "closed";
    await visits("/help");
    mode = "down";
    vi.advanceTimersByTime(60_000);
    expect((await visits("/help")).renders).toBe(0);
    expect([...store.keys()].some((url) => url.includes("/__page-cache/mode"))).toBe(false);
  } finally {
    error.mockRestore();
  }
});

test("falls back to D1 and logs when caches.default throws on match or put", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    vi.stubGlobal("caches", {
      default: {
        match: async () => {
          throw new Error("match failed");
        },
        put: async () => {
          throw new Error("put failed");
        },
      },
    });
    mode = "open";
    const request = new Request("https://a.example/help");
    const waits: Promise<unknown>[] = [];
    const res = await withPageCache(
      request,
      env(),
      { waitUntil: (p) => void waits.push(p) },
      async () => new Response(await pageMode(request, env().DB)),
    );
    await Promise.all(waits);
    expect(await res.text()).toBe("open");
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "page_cache_mode_lookup_failed", errorName: expect.any(String) }),
    );
    expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "page_cache_mode_write_failed", errorName: expect.any(String) }),
    );
    expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "page_cache_lookup_failed", errorName: expect.any(String) }),
    );
    expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "page_cache_write_failed", errorName: expect.any(String) }),
    );
  } finally {
    error.mockRestore();
  }
});

test("pageMode falls back to closed and logs when signupMode fails", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mode = "down";
    const request = new Request("https://a.example/help");
    expect(await pageMode(request, env().DB)).toBe("closed");
    expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "signup_mode_lookup_failed", errorName: expect.any(String) }),
    );
  } finally {
    error.mockRestore();
  }
});

test("ignores an invalid cached mode value and refreshes from D1", async () => {
  const modeKey = `https://a.example/__page-cache/mode?v=${__APP_COMMIT__}-${__APP_BUILD__}`;
  store.set(modeKey, {
    response: new Response("invalid-mode", { headers: { "Cache-Control": "public, max-age=60" } }),
    expiresAt: Date.now() + 60_000,
  });
  mode = "invite";
  const request = new Request("https://a.example/help");
  const waits: Promise<unknown>[] = [];
  const res = await withPageCache(
    request,
    env(),
    { waitUntil: (p) => void waits.push(p) },
    async () => new Response(await pageMode(request, env().DB)),
  );
  await Promise.all(waits);
  expect(await res.text()).toBe("invite");
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(await store.get(modeKey)?.response.clone().text()).toBe("invite");
});

test("a page renders with the mode its copy is saved under, even if the mode changes or the database fails meanwhile", async () => {
  mode = "open";
  const request = new Request("https://a.example/help");
  const waits: Promise<unknown>[] = [];
  const render = async () => {
    mode = "down";
    return new Response(await pageMode(request, env().DB));
  };
  await withPageCache(request, env(), { waitUntil: (p) => void waits.push(p) }, render);
  await Promise.all(waits);
  const [[key, entry]] = pageEntries();
  expect(key).toContain("-open");
  expect(await entry.response.text()).toBe("open");
});
