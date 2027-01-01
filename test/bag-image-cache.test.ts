import type { AstroCookies } from "astro";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createBearerSession, createSession, SESSION_COOKIE } from "../src/lib/auth/sessions";
import { DAY } from "../src/lib/auth/time";
import { OWNER_ID } from "../src/lib/auth/users";
import { etagMatches, serveBagImageFast } from "../src/lib/bag-image-cache";
import { localD1 } from "./helpers/d1";

const store = new Map<string, { body: ArrayBuffer; status: number; headers: Headers }>();
let dbRow: { user_id: number; deleting_at: string | null; image_key: string | null } | null = null;
const first = vi.fn(async () => dbRow);
const run = vi.fn(async () => ({ meta: { changes: 1 } }));
const bind = vi.fn(() => ({ first, run }));
const prepare = vi.fn(() => ({ bind }));
let bodyStreamsOpened = 0;
const get = vi.fn();
const head = vi.fn();

const env = (extra = {}) =>
  ({
    DB: { prepare },
    BACKUPS: { get, head },
    RP_ID: "coffee.example.com",
    ...extra,
  }) as unknown as Env;

const cookie = `${SESSION_COOKIE}=session-token`;
const bearer = `Bearer ${"b".repeat(43)}`;

function r2Meta(contentType = "image/webp", etag = '"abc123"') {
  return {
    httpMetadata: { contentType },
    httpEtag: etag,
  };
}

function r2Object(bytes = "image-bytes", contentType = "image/webp", etag = '"abc123"') {
  bodyStreamsOpened++;
  return {
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(bytes));
        controller.close();
      },
    }),
    ...r2Meta(contentType, etag),
  };
}

beforeEach(() => {
  store.clear();
  dbRow = { user_id: 7, deleting_at: null, image_key: "users/7/images/bags/12-uuid.webp" };
  bodyStreamsOpened = 0;
  first.mockClear();
  run.mockClear();
  bind.mockClear();
  prepare.mockClear();
  get.mockReset().mockImplementation(async (_key: string, options?: R2GetOptions) => {
    const onlyIf = options?.onlyIf instanceof Headers ? options.onlyIf.get("if-none-match") : null;
    if (onlyIf && etagMatches(onlyIf, '"abc123"')) return r2Meta();
    return r2Object();
  });
  head.mockReset().mockImplementation(async () => r2Meta());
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
  expect(head).toHaveBeenCalledTimes(1);
  expect(get).not.toHaveBeenCalled();
  expect(bodyStreamsOpened).toBe(0);

  const seeded = await call("/api/bags/12/image", { headers: { Cookie: cookie } });
  expect(await seeded?.text()).toBe("image-bytes");
  expect(get).toHaveBeenCalledTimes(1);

  const headHit = await call("/api/bags/12/image", { method: "HEAD", headers: { Cookie: cookie } });
  expect(headHit?.status).toBe(200);
  expect(headHit?.headers.get("Content-Type")).toBe("image/webp");
  expect(headHit?.headers.get("ETag")).toBe('"abc123"');
  expect(await headHit?.text()).toBe("");
  expect(head).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledTimes(1);
});

test("serves native GET /api/v1/bags/:id/image in one bearer D1 query with private no-cache and warm edge cache hits", async () => {
  const firstRes = await call("/api/v1/bags/12/image", {
    headers: { Authorization: bearer },
  });
  expect(firstRes?.status).toBe(200);
  expect(await firstRes?.text()).toBe("image-bytes");
  expect(firstRes?.headers.get("Content-Type")).toBe("image/webp");
  expect(firstRes?.headers.get("Cache-Control")).toBe("private, no-cache");
  expect(firstRes?.headers.get("ETag")).toBe('"abc123"');
  expect(firstRes?.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(firstRes?.headers.get("X-Frame-Options")).toBe("DENY");
  expect(firstRes?.headers.get("Content-Security-Policy")).toBe("default-src 'none'; frame-ancestors 'none'");
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(bind).toHaveBeenCalledWith(expect.any(String), expect.any(String), 12, "bearer");
  expect(get).toHaveBeenCalledTimes(1);

  // Subsequent 200, 304, and HEAD hit caches.default with 0 additional R2 reads.
  const secondRes = await call("/api/v1/bags/12/image", {
    headers: { Authorization: bearer },
  });
  expect(secondRes?.status).toBe(200);
  expect(await secondRes?.text()).toBe("image-bytes");
  expect(secondRes?.headers.get("Cache-Control")).toBe("private, no-cache");
  expect(get).toHaveBeenCalledTimes(1);

  const hit304 = await call("/api/v1/bags/12/image", {
    headers: { Authorization: bearer, "If-None-Match": '"abc123"' },
  });
  expect(hit304?.status).toBe(304);
  expect(hit304?.headers.get("ETag")).toBe('"abc123"');
  expect(hit304?.headers.get("Cache-Control")).toBe("private, no-cache");
  expect(await hit304?.text()).toBe("");
  expect(get).toHaveBeenCalledTimes(1);

  const hitHead = await call("/api/v1/bags/12/image", {
    method: "HEAD",
    headers: { Authorization: bearer },
  });
  expect(hitHead?.status).toBe(200);
  expect(hitHead?.headers.get("Cache-Control")).toBe("private, no-cache");
  expect(hitHead?.headers.get("ETag")).toBe('"abc123"');
  expect(await hitHead?.text()).toBe("");
  expect(get).toHaveBeenCalledTimes(1);
  expect(head).not.toHaveBeenCalled();
});

test("shares caches.default entry between web and native bag image routes with distinct Cache-Control", async () => {
  const webRes = await call("/api/bags/12/image", { headers: { Cookie: cookie } });
  expect(webRes?.status).toBe(200);
  expect(await webRes?.text()).toBe("image-bytes");
  expect(webRes?.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
  expect(get).toHaveBeenCalledTimes(1);

  const nativeRes = await call("/api/v1/bags/12/image", { headers: { Authorization: bearer } });
  expect(nativeRes?.status).toBe(200);
  expect(await nativeRes?.text()).toBe("image-bytes");
  expect(nativeRes?.headers.get("Cache-Control")).toBe("private, no-cache");
  expect(nativeRes?.headers.get("ETag")).toBe('"abc123"');
  expect(get).toHaveBeenCalledTimes(1);
  expect(store.size).toBe(1);
});

test("uses conditional R2 get and metadata-only head on cold native misses without opening body streams", async () => {
  const miss304 = await call("/api/v1/bags/12/image", {
    headers: { Authorization: bearer, "If-None-Match": 'W/"abc123"' },
  });
  expect(miss304?.status).toBe(304);
  expect(miss304?.headers.get("ETag")).toBe('"abc123"');
  expect(miss304?.headers.get("Cache-Control")).toBe("private, no-cache");
  expect(get).toHaveBeenCalledTimes(1);
  expect(get.mock.calls[0]?.[1]?.onlyIf).toBeInstanceOf(Headers);
  expect((get.mock.calls[0]?.[1]?.onlyIf as Headers | undefined)?.get("if-none-match")).toBe('W/"abc123"');
  expect(bodyStreamsOpened).toBe(0);
  expect(store.size).toBe(0);

  const missHead = await call("/api/v1/bags/12/image", {
    method: "HEAD",
    headers: { Authorization: bearer },
  });
  expect(missHead?.status).toBe(200);
  expect(missHead?.headers.get("Content-Type")).toBe("image/webp");
  expect(missHead?.headers.get("Cache-Control")).toBe("private, no-cache");
  expect(missHead?.headers.get("ETag")).toBe('"abc123"');
  expect(await missHead?.text()).toBe("");
  expect(head).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledTimes(1);
  expect(bodyStreamsOpened).toBe(0);

  const missHead304 = await call("/api/v1/bags/12/image", {
    method: "HEAD",
    headers: { Authorization: bearer, "If-None-Match": '"abc123"' },
  });
  expect(missHead304?.status).toBe(304);
  expect(missHead304?.headers.get("ETag")).toBe('"abc123"');
  expect(head).toHaveBeenCalledTimes(2);
  expect(bodyStreamsOpened).toBe(0);

  // Defensive cancellation if a mocked R2 get returns a body on a matching ETag.
  const cancel = vi.fn(async () => {});
  get.mockResolvedValueOnce({
    ...r2Meta(),
    body: { cancel } as unknown as ReadableStream,
  });
  const fallback304 = await call("/api/v1/bags/12/image", {
    headers: { Authorization: bearer, "If-None-Match": '"abc123"' },
  });
  expect(fallback304?.status).toBe(304);
  expect(cancel).toHaveBeenCalledTimes(1);
});

test("preserves native API error contracts on 401, 403, and 404 without touching edge cache or R2", async () => {
  // Missing or malformed bearer token (even if a web cookie is present) returns 401 without D1 or R2.
  const missingBearer = await call("/api/v1/bags/12/image", { headers: { Cookie: cookie } });
  expect(missingBearer?.status).toBe(401);
  expect(missingBearer?.headers.get("WWW-Authenticate")).toBe('Bearer realm="offroast"');
  expect(missingBearer?.headers.get("Cache-Control")).toBe("private, no-store");
  expect(missingBearer?.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(await missingBearer?.json()).toEqual({ error: { code: "UNAUTHORIZED", message: "Sign in again." } });
  expect(prepare).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();

  // Invalid or expired bearer session returns 401 JSON with WWW-Authenticate.
  dbRow = null;
  const invalidSession = await call("/api/v1/bags/12/image", { headers: { Authorization: bearer } });
  expect(invalidSession?.status).toBe(401);
  expect(invalidSession?.headers.get("WWW-Authenticate")).toBe('Bearer realm="offroast"');
  expect(await invalidSession?.json()).toEqual({ error: { code: "UNAUTHORIZED", message: "Sign in again." } });
  expect(get).not.toHaveBeenCalled();

  // Account pending deletion returns 403 JSON.
  dbRow = { user_id: 7, deleting_at: "2026-12-29T00:00:00Z", image_key: "users/7/images/bags/12-uuid.webp" };
  const closing = await call("/api/v1/bags/12/image", { headers: { Authorization: bearer } });
  expect(closing?.status).toBe(403);
  expect(await closing?.json()).toEqual({
    error: { code: "FORBIDDEN", message: "This account is being deleted. Keep it to go on using it." },
  });
  expect(get).not.toHaveBeenCalled();

  // Invalid bag id (0) returns 404 "Not found.".
  dbRow = { user_id: 7, deleting_at: null, image_key: null };
  const badId = await call("/api/v1/bags/0/image", { headers: { Authorization: bearer } });
  expect(badId?.status).toBe(404);
  expect(await badId?.json()).toEqual({ error: { code: "NOT_FOUND", message: "Not found." } });

  // Bag with no photo returns 404 "This bag has no photo.".
  const noPhoto = await call("/api/v1/bags/12/image", { headers: { Authorization: bearer } });
  expect(noPhoto?.status).toBe(404);
  expect(await noPhoto?.json()).toEqual({ error: { code: "NOT_FOUND", message: "This bag has no photo." } });
  expect(get).not.toHaveBeenCalled();

  // Missing R2 object clears stale image_key in D1 and returns 404 JSON.
  dbRow = { user_id: 7, deleting_at: null, image_key: "users/7/images/bags/12-uuid.webp" };
  get.mockResolvedValueOnce(null);
  const missingR2 = await call("/api/v1/bags/12/image", { headers: { Authorization: bearer } });
  expect(missingR2?.status).toBe(404);
  expect(await missingR2?.json()).toEqual({ error: { code: "NOT_FOUND", message: "This bag has no photo." } });
  expect(run).toHaveBeenCalledTimes(1);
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

test("falls through to Astro for non-matching paths, non-read methods, or missing web cookie", async () => {
  expect(await call("/bags/12", { headers: { Cookie: cookie } })).toBeNull();
  expect(await call("/api/bags/12/image", { method: "POST", headers: { Cookie: cookie } })).toBeNull();
  expect(await call("/api/bags/12/image")).toBeNull();
  expect(await call("/api/bags/0/image")).toBeNull();
  expect(await call("/api/v1/bags/12/image", { method: "PUT", headers: { Authorization: bearer } })).toBeNull();
  expect(await call("/api/v1/bags/12/image", { method: "DELETE", headers: { Authorization: bearer } })).toBeNull();
  expect(await call("/api/v1/bags/12/image/candidates", { headers: { Authorization: bearer } })).toBeNull();
  expect(await call("/api/v1/bags/abc/image", { headers: { Authorization: bearer } })).toBeNull();
});

test("etagMatches compares strong, weak, comma-separated and wildcard tags", () => {
  expect(etagMatches('"abc"', '"abc"')).toBe(true);
  expect(etagMatches('W/"abc"', '"abc"')).toBe(true);
  expect(etagMatches('"other", "abc"', '"abc"')).toBe(true);
  expect(etagMatches("*", '"abc"')).toBe(true);
  expect(etagMatches('"other"', '"abc"')).toBe(false);
  expect(etagMatches(null, '"abc"')).toBe(false);
});

describe("serveBagImageFast with real D1 and R2", () => {
  const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);
  let d1: Awaited<ReturnType<typeof localD1>>;

  beforeAll(async () => {
    d1 = await localD1();
  });

  afterAll(() => d1.dispose());

  beforeEach(async () => {
    await d1.reset();
  });

  async function issueCookie(userId: number, now = NOW): Promise<string> {
    let token = "";
    const cookies = {
      set(name: string, value: string) {
        if (name === SESSION_COOKIE) token = value;
      },
    } as unknown as AstroCookies;
    await createSession(d1.db, cookies, userId, "email", null, now);
    return `${SESSION_COOKIE}=${token}`;
  }

  async function seedBag(
    userId: number,
    options?: { key?: string | null; bytes?: Uint8Array; contentType?: string },
  ): Promise<{ id: number; key: string | null }> {
    const key = options && "key" in options ? (options.key ?? null) : `users/${userId}/images/bags/photo.webp`;
    const bytes = options?.bytes ?? new TextEncoder().encode("real-r2-image-bytes");
    const contentType = options?.contentType ?? "image/webp";
    const inserted = await d1.db
      .prepare("INSERT INTO bags (user_id, name, state, image_key, image_bytes) VALUES (?, ?, 'sealed', ?, ?)")
      .bind(userId, "Ethiopia", key, key ? bytes.byteLength : 0)
      .run();
    const id = Number(inserted.meta.last_row_id);
    if (key) {
      await d1.bucket.put(key, bytes, { httpMetadata: { contentType } });
    }
    return { id, key };
  }

  async function callReal(
    urlOrPath: string,
    options?: {
      init?: RequestInit;
      envOverride?: Partial<Env>;
      now?: number;
      waitUntil?: (p: Promise<unknown>) => void;
    },
  ) {
    const url = urlOrPath.startsWith("http") ? urlOrPath : `https://coffee.example.com${urlOrPath}`;
    const waits: Promise<unknown>[] = [];
    const realEnv = {
      DB: d1.db,
      BACKUPS: d1.bucket,
      RP_ID: "coffee.example.com",
      ...options?.envOverride,
    } as unknown as Env;
    const res = await serveBagImageFast(
      new Request(url, options?.init),
      realEnv,
      { waitUntil: options?.waitUntil ?? ((p) => void waits.push(p)) },
      options?.now ?? NOW,
    );
    await Promise.all(waits);
    return res;
  }

  test("serves 200 with real R2 bytes for a valid cookie session and populates edge cache", async () => {
    const sessionCookie = await issueCookie(OWNER_ID);
    const payload = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03, 0x04]);
    const bag = await seedBag(OWNER_ID, { bytes: payload, contentType: "image/webp" });

    let r2Reads = 0;
    const countedBucket = new Proxy(d1.bucket, {
      get(target, prop, receiver) {
        if (prop === "get") {
          return (...args: Parameters<R2Bucket["get"]>) => {
            r2Reads++;
            return target.get(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const firstRes = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: sessionCookie } },
      envOverride: { BACKUPS: countedBucket },
    });
    expect(firstRes?.status).toBe(200);
    expect(new Uint8Array(await firstRes!.arrayBuffer())).toEqual(payload);
    expect(firstRes?.headers.get("Content-Type")).toBe("image/webp");
    expect(firstRes?.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(firstRes?.headers.get("ETag")).toBeTruthy();
    expect(r2Reads).toBe(1);
    expect(store.size).toBe(1);

    const secondRes = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: sessionCookie } },
      envOverride: { BACKUPS: countedBucket },
    });
    expect(secondRes?.status).toBe(200);
    expect(new Uint8Array(await secondRes!.arrayBuffer())).toEqual(payload);
    expect(r2Reads).toBe(1);
  });

  test("rejects bearer token in SESSION_COOKIE with 401 because s.kind must be cookie", async () => {
    const { token } = await createBearerSession(d1.db, OWNER_ID, "email", "iOS", NOW);
    const bag = await seedBag(OWNER_ID);

    const res = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: `${SESSION_COOKIE}=${token}` } },
    });
    expect(res?.status).toBe(401);
    expect(res?.headers.get("Cache-Control")).toBe("private, no-store");
  });

  test("rejects expired cookie session with 401 and deleting account with 403", async () => {
    const expiredCookie = await issueCookie(OWNER_ID, NOW - 31 * DAY);
    const bag = await seedBag(OWNER_ID);

    const expiredRes = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: expiredCookie } },
      now: NOW,
    });
    expect(expiredRes?.status).toBe(401);

    await d1.db
      .prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (2, 'bye@example.com', X'02', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-12-27T00:00:00.000Z')",
      )
      .run();
    const deletingCookie = await issueCookie(2);
    const deletingBag = await seedBag(2);

    const deletingRes = await callReal(`/api/bags/${deletingBag.id}/image`, {
      init: { headers: { Cookie: deletingCookie } },
    });
    expect(deletingRes?.status).toBe(403);
  });

  test("returns 404 for /api/bags/0/image with a valid cookie via validId = false", async () => {
    const sessionCookie = await issueCookie(OWNER_ID);
    await seedBag(OWNER_ID);

    const res = await callReal("/api/bags/0/image", {
      init: { headers: { Cookie: sessionCookie } },
    });
    expect(res?.status).toBe(404);
  });

  test("clears image_key and image_bytes in D1 when R2 object is missing", async () => {
    const sessionCookie = await issueCookie(OWNER_ID);
    const bag = await seedBag(OWNER_ID);
    await d1.bucket.delete(bag.key!);

    const res = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: sessionCookie } },
    });
    expect(res?.status).toBe(404);

    const row = await d1.db
      .prepare("SELECT image_key, image_bytes FROM bags WHERE id = ?")
      .bind(bag.id)
      .first<{ image_key: string | null; image_bytes: number }>();
    expect(row).toEqual({ image_key: null, image_bytes: 0 });
  });

  test("conditional cleanup UPDATE does not clobber a newer image_key written before cleanup runs", async () => {
    const sessionCookie = await issueCookie(OWNER_ID);
    const bag = await seedBag(OWNER_ID, { key: "users/1/images/bags/old.webp" });
    await d1.bucket.delete(bag.key!);

    const newKey = "users/1/images/bags/new.webp";
    const racingBucket = new Proxy(d1.bucket, {
      get(target, prop, receiver) {
        if (prop === "get") {
          return async (key: string) => {
            await d1.db
              .prepare("UPDATE bags SET image_key = ?, image_bytes = 999 WHERE id = ?")
              .bind(newKey, bag.id)
              .run();
            return target.get(key);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const res = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: sessionCookie } },
      envOverride: { BACKUPS: racingBucket },
    });
    expect(res?.status).toBe(404);

    const row = await d1.db
      .prepare("SELECT image_key, image_bytes FROM bags WHERE id = ?")
      .bind(bag.id)
      .first<{ image_key: string | null; image_bytes: number }>();
    expect(row).toEqual({ image_key: newKey, image_bytes: 999 });
  });

  test("bypasses fast path in preview mode when __DEMO_PREVIEW__ is set and env has PREVIEW=1 without bindings", async () => {
    vi.stubGlobal("__DEMO_PREVIEW__", { pr: "7", sha: "abc1234" });

    const previewEnv = { PREVIEW: "1" } as unknown as Env;
    const res = await serveBagImageFast(
      new Request("https://preview.example.com/api/bags/1/image", {
        headers: { Cookie: `${SESSION_COOKIE}=anything` },
      }),
      previewEnv,
      { waitUntil: () => {} },
      NOW,
    );
    expect(res).toBeNull();
  });

  test("DEV_BYPASS_AUTH returns null only on localhost/127.0.0.1 with RP_ID=localhost, and 401 on other hosts", async () => {
    const devEnv = {
      RP_ID: "localhost",
      DEV_BYPASS_AUTH: "1",
    } as Partial<Env>;
    const invalidCookie = `${SESSION_COOKIE}=not-a-real-session`;

    expect(
      await callReal("http://localhost:4321/api/bags/1/image", {
        init: { headers: { Cookie: invalidCookie } },
        envOverride: devEnv,
      }),
    ).toBeNull();

    expect(
      await callReal("http://127.0.0.1:4321/api/bags/1/image", {
        init: { headers: { Cookie: invalidCookie } },
        envOverride: devEnv,
      }),
    ).toBeNull();

    const remoteRes = await callReal("https://coffee.example.com/api/bags/1/image", {
      init: { headers: { Cookie: invalidCookie } },
      envOverride: devEnv,
    });
    expect(remoteRes?.status).toBe(401);
  });

  test("serves 200 from R2 when caches.default getter, match, or put fails", async () => {
    const sessionCookie = await issueCookie(OWNER_ID);
    const bag = await seedBag(OWNER_ID);

    // 1. defaultCache() throws when accessing caches.default
    vi.stubGlobal("caches", {
      get default() {
        throw new Error("caches unavailable");
      },
    });
    const noCacheRes = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: sessionCookie } },
    });
    expect(noCacheRes?.status).toBe(200);
    expect(await noCacheRes?.text()).toBe("real-r2-image-bytes");

    // 2. cache.match rejects and cache.put rejects asynchronously
    vi.stubGlobal("caches", {
      default: {
        match: () => Promise.reject(new Error("match failed")),
        put: () => Promise.reject(new Error("put failed")),
      },
    });
    const asyncFailRes = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: sessionCookie } },
    });
    expect(asyncFailRes?.status).toBe(200);
    expect(await asyncFailRes?.text()).toBe("real-r2-image-bytes");

    // 3. cache.put throws synchronously
    vi.stubGlobal("caches", {
      default: {
        match: async () => undefined,
        put: () => {
          throw new Error("put sync throw");
        },
      },
    });
    const syncThrowRes = await callReal(`/api/bags/${bag.id}/image`, {
      init: { headers: { Cookie: sessionCookie } },
    });
    expect(syncThrowRes?.status).toBe(200);
    expect(await syncThrowRes?.text()).toBe("real-r2-image-bytes");
  });
});
