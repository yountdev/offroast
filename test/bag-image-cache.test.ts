import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { etagMatches, serveBagImageFast } from "../src/lib/bag-image-cache";

const store = new Map<string, { body: ArrayBuffer; status: number; headers: Headers }>();
let dbRow: { user_id: number; deleting_at: string | null; image_key: string | null } | null = null;
const first = vi.fn(async () => dbRow);
const run = vi.fn(async () => ({ meta: { changes: 1 } }));
const prepare = vi.fn(() => ({
  bind: () => ({ first, run }),
}));
const get = vi.fn();

const env = (extra = {}) =>
  ({
    DB: { prepare },
    BACKUPS: { get },
    RP_ID: "coffee.example.com",
    ...extra,
  }) as unknown as Env;

const cookie = `${SESSION_COOKIE}=session-token`;

function r2Object(bytes = "image-bytes", contentType = "image/webp", etag = '"abc123"') {
  return {
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(bytes));
        controller.close();
      },
    }),
    httpMetadata: { contentType },
    httpEtag: etag,
  };
}

beforeEach(() => {
  store.clear();
  dbRow = { user_id: 7, deleting_at: null, image_key: "users/7/images/bags/12-uuid.webp" };
  first.mockClear();
  run.mockClear();
  prepare.mockClear();
  get.mockReset().mockImplementation(async () => r2Object());
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  vi.stubGlobal("caches", {
    default: {
      match: async (req: Request) => {
        const entry = store.get(req.url);
        return entry
          ? new Response(entry.body, { status: entry.status, headers: new Headers(entry.headers) })
          : undefined;
      },
      put: async (req: Request, res: Response) => {
        const body = await res.arrayBuffer();
        store.set(req.url, { body, status: res.status, headers: new Headers(res.headers) });
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function call(path: string, init?: RequestInit, extra?: object) {
  const waits: Promise<unknown>[] = [];
  const res = await serveBagImageFast(
    new Request(`https://coffee.example.com${path}`, init),
    env(extra),
    { waitUntil: (p) => void waits.push(p) },
    Date.UTC(2026, 11, 28),
  );
  await Promise.all(waits);
  return res;
}

test("authenticates and resolves image_key in one D1 query, then serves subsequent hits from edge cache without R2", async () => {
  const firstRes = await call("/api/bags/12/image?v=users%2F7%2Fimages%2Fbags%2F12-uuid.webp", {
    headers: { Cookie: cookie },
  });
  expect(firstRes?.status).toBe(200);
  expect(await firstRes?.text()).toBe("image-bytes");
  expect(firstRes?.headers.get("Content-Type")).toBe("image/webp");
  expect(firstRes?.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
  expect(firstRes?.headers.get("ETag")).toBe('"abc123"');
  expect(firstRes?.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(firstRes?.headers.get("Content-Security-Policy")).toBe("default-src 'none'; frame-ancestors 'none'");
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledTimes(1);

  const secondRes = await call("/api/bags/12/image?v=users%2F7%2Fimages%2Fbags%2F12-uuid.webp", {
    headers: { Cookie: cookie },
  });
  expect(secondRes?.status).toBe(200);
  expect(await secondRes?.text()).toBe("image-bytes");
  expect(secondRes?.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
  // Edge cache served the second request with no second R2 read.
  expect(get).toHaveBeenCalledTimes(1);
});

test("returns 304 Not Modified on both R2 miss and edge cache hit", async () => {
  const miss304 = await call("/api/bags/12/image", {
    headers: { Cookie: cookie, "If-None-Match": 'W/"abc123"' },
  });
  expect(miss304?.status).toBe(304);
  expect(miss304?.headers.get("ETag")).toBe('"abc123"');
  expect(miss304?.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
  expect(await miss304?.text()).toBe("");

  // Populate edge cache, then verify 304 is served from cache without touching R2.
  const seeded = await call("/api/bags/12/image", { headers: { Cookie: cookie } });
  expect(await seeded?.text()).toBe("image-bytes");
  expect(get).toHaveBeenCalledTimes(2);
  const hit304 = await call("/api/bags/12/image", {
    headers: { Cookie: cookie, "If-None-Match": '"abc123"' },
  });
  expect(hit304?.status).toBe(304);
  expect(hit304?.headers.get("ETag")).toBe('"abc123"');
  expect(await hit304?.text()).toBe("");
  expect(get).toHaveBeenCalledTimes(2);
});

test("supports HEAD on both R2 miss and edge cache hit without body", async () => {
  const headMiss = await call("/api/bags/12/image", { method: "HEAD", headers: { Cookie: cookie } });
  expect(headMiss?.status).toBe(200);
  expect(headMiss?.headers.get("Content-Type")).toBe("image/webp");
  expect(headMiss?.headers.get("ETag")).toBe('"abc123"');
  expect(await headMiss?.text()).toBe("");
  expect(store.size).toBe(0);

  const seeded = await call("/api/bags/12/image", { headers: { Cookie: cookie } });
  expect(await seeded?.text()).toBe("image-bytes");
  expect(get).toHaveBeenCalledTimes(2);

  const headHit = await call("/api/bags/12/image", { method: "HEAD", headers: { Cookie: cookie } });
  expect(headHit?.status).toBe(200);
  expect(headHit?.headers.get("Content-Type")).toBe("image/webp");
  expect(headHit?.headers.get("ETag")).toBe('"abc123"');
  expect(await headHit?.text()).toBe("");
  expect(get).toHaveBeenCalledTimes(2);
});

test("returns 401 when session is invalid and never reads edge cache or R2", async () => {
  await call("/api/bags/12/image", { headers: { Cookie: cookie } });
  expect(store.size).toBe(1);

  dbRow = null;
  const res = await call("/api/bags/12/image", { headers: { Cookie: cookie } });
  expect(res?.status).toBe(401);
  expect(res?.headers.get("Cache-Control")).toBe("private, no-store");
  expect(get).toHaveBeenCalledTimes(1);
});

test("returns 403 for accounts pending deletion and 404 when bag has no image", async () => {
  dbRow = { user_id: 7, deleting_at: "2026-12-29T00:00:00Z", image_key: "users/7/images/bags/12-uuid.webp" };
  expect((await call("/api/bags/12/image", { headers: { Cookie: cookie } }))?.status).toBe(403);

  dbRow = { user_id: 7, deleting_at: null, image_key: null };
  expect((await call("/api/bags/12/image", { headers: { Cookie: cookie } }))?.status).toBe(404);
  expect(get).not.toHaveBeenCalled();
});

test("clears stale image_key in D1 when R2 object is missing", async () => {
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    get.mockResolvedValueOnce(null);
    const res = await call("/api/bags/12/image", { headers: { Cookie: cookie } });
    expect(res?.status).toBe(404);
    expect(run).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledOnce();
    expect(JSON.parse(String(warnSpy.mock.calls[0]?.[0]))).toMatchObject({
      level: "warn",
      event: "bag_image.missing_r2_object",
      bagId: 12,
      imageKey: "users/7/images/bags/12-uuid.webp",
      source: "bag_image_cache",
    });
  } finally {
    warnSpy.mockRestore();
  }
});

test("logs edge cache match and deferred put failures while still serving image from R2", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    vi.stubGlobal("caches", {
      default: {
        match: async () => {
          throw new Error("edge cache read error");
        },
        put: async () => {
          throw new Error("edge cache write error");
        },
      },
    });
    const res = await call("/api/bags/12/image", { headers: { Cookie: cookie } });
    expect(res?.status).toBe(200);
    expect(await res?.text()).toBe("image-bytes");
    expect(get).toHaveBeenCalledTimes(1);

    const entries = errSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(entries).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "bag_image_cache_lookup_failed",
        bagId: 12,
        imageKey: "users/7/images/bags/12-uuid.webp",
        errorName: "Error",
        errorMessage: "edge cache read error",
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "bag_image_cache_write_failed",
        bagId: 12,
        imageKey: "users/7/images/bags/12-uuid.webp",
        errorName: "Error",
        errorMessage: "edge cache write error",
      }),
    );
  } finally {
    errSpy.mockRestore();
  }
});

test("falls through to Astro for non-matching paths, POST, or missing cookie", async () => {
  expect(await call("/bags/12", { headers: { Cookie: cookie } })).toBeNull();
  expect(await call("/api/bags/12/image", { method: "POST", headers: { Cookie: cookie } })).toBeNull();
  expect(await call("/api/bags/12/image")).toBeNull();
  expect(await call("/api/bags/0/image")).toBeNull();
});

test("etagMatches compares strong, weak, comma-separated and wildcard tags", () => {
  expect(etagMatches('"abc"', '"abc"')).toBe(true);
  expect(etagMatches('W/"abc"', '"abc"')).toBe(true);
  expect(etagMatches('"other", "abc"', '"abc"')).toBe(true);
  expect(etagMatches("*", '"abc"')).toBe(true);
  expect(etagMatches('"other"', '"abc"')).toBe(false);
  expect(etagMatches(null, '"abc"')).toBe(false);
});
