import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { BUILD_VERSION_MARKER, computeSwVersion, stampSwFile, stampSwSource } from "../src/integrations/sw-version.mjs";
import { FAVICON, WORDMARK, WORDMARK_REVERSED } from "../src/shared/brand";

const SW_SOURCE = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const OFFLINE_HTML = readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");
const HEADERS_FILE = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");

type Listener = (event: Record<string, unknown>) => void;

function createSwHarness(
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  options: { source?: string; store?: Map<string, Map<string, Response>> } = {},
) {
  const store = options.store ?? new Map<string, Map<string, Response>>();
  const normalizeKey = (req: RequestInfo | URL) => {
    const raw = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
    const url = new URL(raw, "https://offroast.app");
    return `${url.pathname}${url.search}`;
  };

  const caches = {
    async open(name: string) {
      let bucket = store.get(name);
      if (!bucket) {
        bucket = new Map();
        store.set(name, bucket);
      }
      return {
        async addAll(urls: string[]) {
          for (const url of urls) {
            const res = await fetchImpl(new URL(url, "https://offroast.app").href);
            if (!res.ok) throw new Error(`Precache failed for ${url}`);
            bucket.set(normalizeKey(url), res.clone());
          }
        },
        async match(req: RequestInfo | URL) {
          return bucket.get(normalizeKey(req))?.clone();
        },
        async put(req: RequestInfo | URL, res: Response) {
          bucket.set(normalizeKey(req), res.clone());
        },
      };
    },
    async keys() {
      return [...store.keys()];
    },
    async delete(name: string) {
      return store.delete(name);
    },
  };

  const listeners = new Map<string, Listener[]>();
  const skipWaiting = vi.fn().mockResolvedValue(undefined);
  const claim = vi.fn().mockResolvedValue(undefined);

  const selfObj: Record<string, unknown> = {
    location: new URL("https://offroast.app/sw.js"),
    caches,
    fetch: vi.fn(fetchImpl),
    Response,
    URL,
    Headers,
    Request,
    skipWaiting,
    clients: { claim },
    addEventListener(type: string, fn: Listener) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };
  selfObj.self = selfObj;

  vm.runInNewContext(options.source ?? SW_SOURCE, selfObj, { filename: "public/sw.js" });

  async function dispatchLifecycle(type: "install" | "activate") {
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners.get(type) ?? []) {
      fn({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    }
    await Promise.all(waits);
  }

  async function dispatchFetch(
    url: string,
    opts: { method?: string; mode?: RequestMode } = {},
  ): Promise<Response | undefined> {
    const request = {
      url,
      method: opts.method ?? "GET",
      mode: opts.mode ?? "cors",
    };
    let responded: Promise<Response> | undefined;
    for (const fn of listeners.get("fetch") ?? []) {
      fn({
        request,
        respondWith(p: Promise<Response> | Response) {
          responded = Promise.resolve(p);
        },
      });
    }
    return responded ? await responded : undefined;
  }

  async function dispatchMessage(data: unknown) {
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners.get("message") ?? []) {
      fn({ data, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    }
    await Promise.all(waits);
  }

  return { store, selfObj, skipWaiting, claim, dispatchLifecycle, dispatchFetch, dispatchMessage };
}

describe("public/sw.js", () => {
  it("precaches offline.html in build cache and core brand assets in media cache, and cleans old caches on activate", async () => {
    const harness = createSwHarness(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(`body:${url}`, { status: 200 });
    });

    harness.store.set("offroast-static-v1", new Map([["/stale", new Response("legacy")]]));
    harness.store.set("offroast-static-v0", new Map([["/stale", new Response("old")]]));
    harness.store.set("offroast-demo-v0", new Map([["/demo", new Response("old demo")]]));
    harness.store.set("offroast-build-old", new Map([["/_astro/old.js", new Response("old chunk")]]));
    harness.store.set("offroast-demo-old", new Map([["/demo", new Response("old demo shell")]]));

    await harness.dispatchLifecycle("install");
    expect(harness.skipWaiting).toHaveBeenCalledOnce();

    const buildCache = harness.store.get("offroast-build-dev");
    const mediaCache = harness.store.get("offroast-media-v1");
    expect(buildCache?.has("/offline.html")).toBe(true);
    expect(buildCache?.has("/brand/favicon.svg?v=2")).toBe(false);
    expect(mediaCache?.has("/brand/favicon.svg?v=2")).toBe(true);
    expect(mediaCache?.has("/brand/wordmark.svg?v=2")).toBe(true);
    expect(mediaCache?.has("/brand/wordmark-reversed.svg?v=2")).toBe(true);
    expect(mediaCache?.has("/offline.html")).toBe(false);

    await harness.dispatchLifecycle("activate");
    expect(harness.claim).toHaveBeenCalledOnce();
    expect(harness.store.has("offroast-static-v1")).toBe(false);
    expect(harness.store.has("offroast-static-v0")).toBe(false);
    expect(harness.store.has("offroast-demo-v0")).toBe(false);
    expect(harness.store.has("offroast-build-old")).toBe(false);
    expect(harness.store.has("offroast-demo-old")).toBe(false);
    expect(harness.store.has("offroast-build-dev")).toBe(true);
    expect(harness.store.has("offroast-media-v1")).toBe(true);
  });

  it("rotates build and demo caches across deploys while preserving offroast-media-v1", async () => {
    const store = new Map<string, Map<string, Response>>();
    store.set("offroast-static-v1", new Map([["/_astro/legacy.js", new Response("legacy")]]));

    const fetchImpl = async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(`body:${url}`, { status: 200 });
    };

    const version1 = computeSwVersion({ commit: "aaa1111", build: "10" }, OFFLINE_HTML);
    const sw1 = createSwHarness(fetchImpl, { source: stampSwSource(SW_SOURCE, version1), store });
    await sw1.dispatchLifecycle("install");
    await sw1.dispatchLifecycle("activate");
    await sw1.dispatchFetch("https://offroast.app/_astro/v1.js");
    await sw1.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    await sw1.dispatchFetch("https://offroast.app/demo-bags/1-316b7b5f0284.webp");

    expect(store.has("offroast-static-v1")).toBe(false);
    expect(store.get(`offroast-build-${version1}`)?.has("/_astro/v1.js")).toBe(true);
    expect(store.get(`offroast-demo-${version1}`)?.has("/demo")).toBe(true);
    expect(store.get("offroast-media-v1")?.has("/demo-bags/1-316b7b5f0284.webp")).toBe(true);

    const version2 = computeSwVersion({ commit: "bbb2222", build: "11" }, OFFLINE_HTML);
    const sw2 = createSwHarness(fetchImpl, { source: stampSwSource(SW_SOURCE, version2), store });
    await sw2.dispatchLifecycle("install");
    await sw2.dispatchLifecycle("activate");

    expect(store.has(`offroast-build-${version1}`)).toBe(false);
    expect(store.has(`offroast-demo-${version1}`)).toBe(false);
    expect(store.has("offroast-static-v1")).toBe(false);
    expect(store.get(`offroast-build-${version2}`)?.has("/offline.html")).toBe(true);
    expect(store.get("offroast-media-v1")?.has("/demo-bags/1-316b7b5f0284.webp")).toBe(true);
    expect(store.get("offroast-media-v1")?.has("/brand/favicon.svg?v=2")).toBe(true);
  });

  it("uses network-first for app navigations, never caches authenticated HTML, and falls back to offline.html", async () => {
    let online = true;
    const harness = createSwHarness(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/offline.html") || url.includes("/brand/")) {
        return new Response("OFFLINE_FALLBACK", { status: 200, headers: { "Content-Type": "text/html" } });
      }
      if (!online) throw new TypeError("Failed to fetch");
      return new Response("PRIVATE_QUEUE_HTML", {
        status: 200,
        headers: { "Content-Type": "text/html", "Cache-Control": "private, no-store" },
      });
    });

    await harness.dispatchLifecycle("install");

    const liveRes = await harness.dispatchFetch("https://offroast.app/", { mode: "navigate" });
    expect(await liveRes?.text()).toBe("PRIVATE_QUEUE_HTML");

    // Ensure private HTML was never stored in any cache.
    for (const [, bucket] of harness.store) {
      expect(bucket.has("/")).toBe(false);
    }

    online = false;
    const offlineRes = await harness.dispatchFetch("https://offroast.app/", { mode: "navigate" });
    expect(await offlineRes?.text()).toBe("OFFLINE_FALLBACK");
  });

  it("caches /demo HTML shell on online navigation and serves it offline", async () => {
    let online = true;
    const harness = createSwHarness(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/offline.html") || url.includes("/brand/")) {
        return new Response("OFFLINE_FALLBACK", { status: 200 });
      }
      if (!online) throw new TypeError("Failed to fetch");
      return new Response("DEMO_SHELL_HTML", { status: 200, headers: { "Content-Type": "text/html" } });
    });

    await harness.dispatchLifecycle("install");

    const onlineDemo = await harness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    expect(await onlineDemo?.text()).toBe("DEMO_SHELL_HTML");

    online = false;
    const offlineDemo = await harness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    expect(await offlineDemo?.text()).toBe("DEMO_SHELL_HTML");
  });

  it("uses cache-first for /_astro/, /demo-bags/, /brand/, and sql-wasm.wasm", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(`asset:${url}`, { status: 200 });
    });
    const harness = createSwHarness(fetchSpy);
    await harness.dispatchLifecycle("install");
    fetchSpy.mockClear();

    for (const asset of [
      "https://offroast.app/_astro/Demo.abc.js",
      "https://offroast.app/_astro/sql-wasm.xyz.wasm",
      "https://offroast.app/demo-bags/1-316b7b5f0284.webp",
      "https://offroast.app/brand/touch-icon.png",
    ]) {
      const first = await harness.dispatchFetch(asset);
      expect(await first?.text()).toBe(`asset:${asset}`);
      const second = await harness.dispatchFetch(asset);
      expect(await second?.text()).toBe(`asset:${asset}`);
    }

    // Each of the 4 assets should only have been fetched once.
    expect(fetchSpy).toHaveBeenCalledTimes(4);

    // Build assets route to BUILD_CACHE; media assets route to MEDIA_CACHE.
    const buildCache = harness.store.get("offroast-build-dev");
    const mediaCache = harness.store.get("offroast-media-v1");
    expect(buildCache?.has("/_astro/Demo.abc.js")).toBe(true);
    expect(buildCache?.has("/_astro/sql-wasm.xyz.wasm")).toBe(true);
    expect(buildCache?.has("/demo-bags/1-316b7b5f0284.webp")).toBe(false);
    expect(buildCache?.has("/brand/touch-icon.png")).toBe(false);
    expect(mediaCache?.has("/demo-bags/1-316b7b5f0284.webp")).toBe(true);
    expect(mediaCache?.has("/brand/touch-icon.png")).toBe(true);
    expect(mediaCache?.has("/_astro/Demo.abc.js")).toBe(false);
    expect(mediaCache?.has("/_astro/sql-wasm.xyz.wasm")).toBe(false);
  });

  it("never intercepts /_actions/, /api/, /sw.js, POST requests, or cross-origin requests, and never caches Set-Cookie responses", async () => {
    const harness = createSwHarness(async () => {
      return new Response("secret", {
        status: 200,
        headers: { "Set-Cookie": "__Host-coffee_session=abc; Path=/" },
      });
    });

    expect(await harness.dispatchFetch("https://offroast.app/_actions/bags.add", { method: "POST" })).toBeUndefined();
    expect(await harness.dispatchFetch("https://offroast.app/_actions/bags.list")).toBeUndefined();
    expect(await harness.dispatchFetch("https://offroast.app/api/v1/bags")).toBeUndefined();
    expect(await harness.dispatchFetch("https://offroast.app/sw.js")).toBeUndefined();
    expect(await harness.dispatchFetch("https://other.example/_astro/app.js")).toBeUndefined();

    // Even if a cache-first path returned Set-Cookie, it must not be cached.
    await harness.dispatchFetch("https://offroast.app/_astro/cookie.js");
    expect(harness.store.get("offroast-build-dev")?.has("/_astro/cookie.js")).toBeFalsy();
  });

  it("warms /demo shell and static assets via WARM_DEMO message without caching excluded paths", async () => {
    const harness = createSwHarness(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(`warm:${url}`, { status: 200 });
    });

    await harness.dispatchMessage({
      type: "WARM_DEMO",
      urls: [
        "/_astro/Demo.abc.js",
        "/demo-bags/1-316b7b5f0284.webp",
        "/_actions/bags.list",
        "/api/v1/bags",
        "/settings",
        "https://evil.example/_astro/x.js",
      ],
    });

    expect(harness.store.get("offroast-demo-dev")?.has("/demo")).toBe(true);
    const buildCache = harness.store.get("offroast-build-dev");
    const mediaCache = harness.store.get("offroast-media-v1");
    expect(buildCache?.has("/_astro/Demo.abc.js")).toBe(true);
    expect(buildCache?.has("/demo-bags/1-316b7b5f0284.webp")).toBe(false);
    expect(buildCache?.has("/_actions/bags.list")).toBe(false);
    expect(buildCache?.has("/api/v1/bags")).toBe(false);
    expect(buildCache?.has("/settings")).toBe(false);
    expect(mediaCache?.has("/demo-bags/1-316b7b5f0284.webp")).toBe(true);
    expect(mediaCache?.has("/_astro/Demo.abc.js")).toBe(false);
    expect(mediaCache?.has("/_actions/bags.list")).toBe(false);
    expect(mediaCache?.has("/api/v1/bags")).toBe(false);
    expect(mediaCache?.has("/settings")).toBe(false);
  });

  it("injects data-demo-cached into offline.html only when /demo is cached in offroast-demo-dev", async () => {
    let online = false;
    const harness = createSwHarness(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/offline.html")) {
        return new Response(OFFLINE_HTML, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": String(Buffer.byteLength(OFFLINE_HTML)),
          },
        });
      }
      if (url.includes("/brand/")) {
        return new Response("<svg/>", { status: 200, headers: { "Content-Type": "image/svg+xml" } });
      }
      if (!online) throw new TypeError("Failed to fetch");
      return new Response("DEMO_SHELL_HTML", { status: 200, headers: { "Content-Type": "text/html" } });
    });

    await harness.dispatchLifecycle("install");

    // Without /demo cached, offline fallback to / or /demo omits data-demo-cached on <html>.
    const uncachedRoot = await harness.dispatchFetch("https://offroast.app/", { mode: "navigate" });
    const uncachedRootHtml = await uncachedRoot?.text();
    expect(uncachedRootHtml).toBe(OFFLINE_HTML);
    expect(uncachedRootHtml).not.toMatch(/<html\b[^>]*\bdata-demo-cached\b/i);

    const uncachedDemo = await harness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    const uncachedDemoHtml = await uncachedDemo?.text();
    expect(uncachedDemoHtml).toBe(OFFLINE_HTML);
    expect(uncachedDemoHtml).not.toMatch(/<html\b[^>]*\bdata-demo-cached\b/i);

    // Once /demo is cached, offline fallback injects data-demo-cached and strips content-length.
    online = true;
    await harness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    online = false;

    const cachedRoot = await harness.dispatchFetch("https://offroast.app/", { mode: "navigate" });
    expect(cachedRoot?.status).toBe(200);
    expect(cachedRoot?.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(cachedRoot?.headers.has("content-length")).toBe(false);
    const cachedRootHtml = await cachedRoot?.text();
    expect(cachedRootHtml).toContain('<html data-demo-cached lang="en">');
    expect(cachedRootHtml).not.toMatch(/<script\b/i);
  });
});

describe("public/offline.html and public/_headers", () => {
  it("serves offline.html with Off Roast branding, light/dark styles, retry and /demo links, and no inline JS", () => {
    expect(OFFLINE_HTML).not.toMatch(/<script\b/i);
    expect(OFFLINE_HTML).toContain(FAVICON);
    expect(OFFLINE_HTML).toContain(WORDMARK);
    expect(OFFLINE_HTML).toContain(WORDMARK_REVERSED);
    expect(SW_SOURCE).toContain(FAVICON);
    expect(SW_SOURCE).toContain(WORDMARK);
    expect(SW_SOURCE).toContain(WORDMARK_REVERSED);
    expect(OFFLINE_HTML).toContain("prefers-color-scheme:dark");
    expect(OFFLINE_HTML).toContain('class="btn" href=""');
    expect(OFFLINE_HTML).toContain('href="/demo"');
  });

  it("hides demo recovery copy and /demo link by default until html[data-demo-cached] is set", () => {
    expect(OFFLINE_HTML).not.toContain("data-demo-cached lang=");
    expect(OFFLINE_HTML).toContain("html:not([data-demo-cached]) [data-demo-only]{display:none}");
    expect(OFFLINE_HTML).toContain("<span data-demo-only>, or browse the offline demo</span>.");
    expect(OFFLINE_HTML).toContain('<a href="/demo" data-demo-only>Open demo</a>');
  });

  it("configures /sw.js with Cache-Control: no-cache in public/_headers", () => {
    expect(HEADERS_FILE).toMatch(/^\/sw\.js\s*\n\s+Cache-Control:\s*no-cache\b/m);
  });
});

describe("sw-version build stamping", () => {
  it("computes a deterministic BUILD_VERSION that changes when commit, build, or offline.html changes", () => {
    const base = computeSwVersion({ commit: "2cc371e", build: "42" }, "<html>offline v1</html>");
    const repeat = computeSwVersion({ commit: "2cc371e", build: "42" }, "<html>offline v1</html>");
    const newCommit = computeSwVersion({ commit: "9ab1234", build: "42" }, "<html>offline v1</html>");
    const newBuild = computeSwVersion({ commit: "2cc371e", build: "43" }, "<html>offline v1</html>");
    const newOffline = computeSwVersion({ commit: "2cc371e", build: "42" }, "<html>offline v2</html>");

    expect(base).toMatch(/^2cc371e-42-[0-9a-f]{8}$/);
    expect(repeat).toBe(base);
    expect(newCommit).not.toBe(base);
    expect(newBuild).not.toBe(base);
    expect(newOffline).not.toBe(base);
  });

  it("stamps sw.js on disk and throws when the BUILD_VERSION marker is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "offroast-sw-version-"));
    try {
      writeFileSync(join(dir, "sw.js"), SW_SOURCE, "utf8");
      writeFileSync(join(dir, "offline.html"), OFFLINE_HTML, "utf8");

      const version = await stampSwFile(dir, { commit: "2cc371e", build: "42" });
      const stamped = readFileSync(join(dir, "sw.js"), "utf8");
      expect(stamped).toContain(`const BUILD_VERSION = "${version}";`);
      expect(stamped).not.toContain(BUILD_VERSION_MARKER);

      // Re-stamping a file without the marker fails loudly.
      await expect(stampSwFile(dir, { commit: "2cc371e", build: "43" })).rejects.toThrow(
        /Missing service worker build version marker/,
      );
      expect(() => stampSwSource("const OTHER = 1;", "abc")).toThrow(/Missing service worker build version marker/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
