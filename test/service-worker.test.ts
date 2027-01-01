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

interface SwHarnessOptions {
  source?: string;
  store?: Map<string, Map<string, Response>>;
  navigationPreload?: boolean;
  onCacheOpen?: (name: string) => Promise<void> | void;
  onCacheMatch?: (name: string, key: string) => Promise<void> | void;
  onCachePut?: (name: string, key: string) => Promise<void> | void;
}

function createSwHarness(
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  options: SwHarnessOptions = {},
) {
  const store = options.store ?? new Map<string, Map<string, Response>>();
  const normalizeKey = (req: RequestInfo | URL) => {
    const raw = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
    const url = new URL(raw, "https://offroast.app");
    return `${url.pathname}${url.search}`;
  };

  const caches = {
    async open(name: string) {
      await options.onCacheOpen?.(name);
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
          const key = normalizeKey(req);
          await options.onCacheMatch?.(name, key);
          return bucket.get(key)?.clone();
        },
        async put(req: RequestInfo | URL, res: Response) {
          const key = normalizeKey(req);
          await options.onCachePut?.(name, key);
          bucket.set(key, res.clone());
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
  const navigationPreloadEnable = vi.fn().mockResolvedValue(undefined);
  const hasNavigationPreload = options.navigationPreload ?? true;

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
    registration: hasNavigationPreload ? { navigationPreload: { enable: navigationPreloadEnable } } : {},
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

  function startFetch(
    url: string,
    opts: { method?: string; mode?: RequestMode; preloadResponse?: Promise<Response | undefined> } = {},
  ): { response: Promise<Response | undefined>; waitUntilDone: () => Promise<void> } {
    const request = {
      url,
      method: opts.method ?? "GET",
      mode: opts.mode ?? "cors",
    };
    let responded: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners.get("fetch") ?? []) {
      fn({
        request,
        preloadResponse: opts.preloadResponse,
        respondWith(p: Promise<Response> | Response) {
          responded = Promise.resolve(p);
        },
        waitUntil(p: Promise<unknown>) {
          waits.push(p);
        },
      });
    }
    return {
      response: responded ?? Promise.resolve(undefined),
      waitUntilDone: async () => {
        await Promise.all(waits);
      },
    };
  }

  async function dispatchFetch(
    url: string,
    opts: { method?: string; mode?: RequestMode; preloadResponse?: Promise<Response | undefined> } = {},
  ): Promise<Response | undefined> {
    const { response, waitUntilDone } = startFetch(url, opts);
    const res = await response;
    await waitUntilDone();
    return res;
  }

  async function dispatchMessage(data: unknown, source?: { postMessage: (msg: unknown) => void }) {
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners.get("message") ?? []) {
      fn({ data, source, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    }
    await Promise.all(waits);
  }

  return {
    store,
    selfObj,
    skipWaiting,
    claim,
    navigationPreloadEnable,
    dispatchLifecycle,
    dispatchFetch,
    startFetch,
    dispatchMessage,
  };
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

  it("deduplicates in-flight warming, bounds concurrency, and notifies the client on completion", async () => {
    let activeFetches = 0;
    let maxActiveFetches = 0;
    const fetchedUrls: string[] = [];
    const harness = createSwHarness(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      fetchedUrls.push(url);
      activeFetches++;
      maxActiveFetches = Math.max(maxActiveFetches, activeFetches);
      await new Promise((resolve) => setTimeout(resolve, 10));
      activeFetches--;
      return new Response(`warm:${url}`, { status: 200 });
    });

    const urls = Array.from({ length: 12 }, (_, i) => `/_astro/chunk-${i}.js`);
    const postMessage1 = vi.fn();
    const postMessage2 = vi.fn();

    await Promise.all([
      harness.dispatchMessage(
        { type: "WARM_DEMO", id: "manifest", urls: [...urls, urls[0]] },
        { postMessage: postMessage1 },
      ),
      harness.dispatchMessage(
        { type: "WARM_DEMO", id: "second", urls: urls.slice(0, 4) },
        { postMessage: postMessage2 },
      ),
    ]);

    expect(maxActiveFetches).toBeLessThanOrEqual(6);
    // /demo plus 12 unique chunks fetched once each despite overlap and duplicate in batch.
    expect(fetchedUrls.filter((u) => u === "/demo")).toHaveLength(1);
    for (const url of urls) {
      expect(fetchedUrls.filter((u) => u === url)).toHaveLength(1);
      expect(harness.store.get("offroast-build-dev")?.has(url)).toBe(true);
    }
    expect(postMessage1).toHaveBeenCalledWith({ type: "DEMO_WARMED", id: "manifest" });
    expect(postMessage2).toHaveBeenCalledWith({ type: "DEMO_WARMED", id: "second" });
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

  it("enables navigationPreload on activate when supported and activates cleanly when absent", async () => {
    const supported = createSwHarness(async () => new Response("ok", { status: 200 }), {
      navigationPreload: true,
    });
    await supported.dispatchLifecycle("activate");
    expect(supported.navigationPreloadEnable).toHaveBeenCalledOnce();
    expect(supported.claim).toHaveBeenCalledOnce();

    const unsupported = createSwHarness(async () => new Response("ok", { status: 200 }), {
      navigationPreload: false,
    });
    await unsupported.dispatchLifecycle("activate");
    expect(unsupported.navigationPreloadEnable).not.toHaveBeenCalled();
    expect(unsupported.claim).toHaveBeenCalledOnce();
  });

  it("consumes resolved event.preloadResponse without calling fetch and falls back to fetch when undefined", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(`fetched:${url}`, {
        status: 200,
        headers: { "Content-Type": "text/html", "Cache-Control": "private, no-store" },
      });
    });
    const harness = createSwHarness(fetchSpy);
    await harness.dispatchLifecycle("install");
    fetchSpy.mockClear();

    const preloadedRes = await harness.dispatchFetch("https://offroast.app/", {
      mode: "navigate",
      preloadResponse: Promise.resolve(
        new Response("PRELOADED_HTML", {
          status: 200,
          headers: { "Content-Type": "text/html", "Cache-Control": "private, no-store" },
        }),
      ),
    });
    expect(await preloadedRes?.text()).toBe("PRELOADED_HTML");
    expect(fetchSpy).not.toHaveBeenCalled();

    const fallbackUndefined = await harness.dispatchFetch("https://offroast.app/help", {
      mode: "navigate",
      preloadResponse: Promise.resolve(undefined),
    });
    expect(await fallbackUndefined?.text()).toBe("fetched:https://offroast.app/help");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const fallbackAbsent = await harness.dispatchFetch("https://offroast.app/help", {
      mode: "navigate",
    });
    expect(await fallbackAbsent?.text()).toBe("fetched:https://offroast.app/help");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("handles rejected event.preloadResponse with offline fallback or cached /demo without a redundant fetch", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/offline.html") || url.includes("/brand/")) {
        return new Response("OFFLINE_FALLBACK", { status: 200, headers: { "Content-Type": "text/html" } });
      }
      return new Response("DEMO_SHELL_HTML", { status: 200, headers: { "Content-Type": "text/html" } });
    });
    const harness = createSwHarness(fetchSpy);
    await harness.dispatchLifecycle("install");
    fetchSpy.mockClear();

    const rejectedRoot = await harness.dispatchFetch("https://offroast.app/", {
      mode: "navigate",
      preloadResponse: Promise.reject(new TypeError("Failed to fetch")),
    });
    expect(await rejectedRoot?.text()).toBe("OFFLINE_FALLBACK");
    expect(fetchSpy).not.toHaveBeenCalled();

    const rejectedUncachedDemo = await harness.dispatchFetch("https://offroast.app/demo", {
      mode: "navigate",
      preloadResponse: Promise.reject(new TypeError("Failed to fetch")),
    });
    expect(await rejectedUncachedDemo?.text()).toBe("OFFLINE_FALLBACK");
    expect(fetchSpy).not.toHaveBeenCalled();

    // Seed /demo cache, then verify rejected preloadResponse serves cached /demo without calling fetch.
    await harness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    fetchSpy.mockClear();

    const rejectedCachedDemo = await harness.dispatchFetch("https://offroast.app/demo", {
      mode: "navigate",
      preloadResponse: Promise.reject(new TypeError("Failed to fetch")),
    });
    expect(await rejectedCachedDemo?.text()).toBe("DEMO_SHELL_HTML");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns /demo HTML before CacheStorage open or put resolves and persists via event.waitUntil", async () => {
    let releaseOpen!: () => void;
    let releasePut!: () => void;
    const openGate = new Promise<void>((resolve) => {
      releaseOpen = resolve;
    });
    const putGate = new Promise<void>((resolve) => {
      releasePut = resolve;
    });
    let demoOpenCount = 0;

    let releasePreload!: (res: Response) => void;
    const preloadPromise = new Promise<Response>((resolve) => {
      releasePreload = resolve;
    });

    const fetchSpy = vi.fn(async () => new Response("SHOULD_NOT_FETCH", { status: 200 }));
    const harness = createSwHarness(fetchSpy, {
      onCacheOpen: async (name) => {
        if (name === "offroast-demo-dev") {
          demoOpenCount++;
          await openGate;
        }
      },
      onCachePut: async (name) => {
        if (name === "offroast-demo-dev") {
          await putGate;
        }
      },
    });

    const { response, waitUntilDone } = harness.startFetch("https://offroast.app/demo", {
      mode: "navigate",
      preloadResponse: preloadPromise,
    });

    // DEMO_CACHE must not be opened before the network/preload response arrives.
    await Promise.resolve();
    expect(demoOpenCount).toBe(0);

    releasePreload(new Response("DEMO_PRELOADED_HTML", { status: 200, headers: { "Content-Type": "text/html" } }));

    // Navigation response must resolve while caches.open and demoCache.put are still pending.
    const res = await response;
    expect(await res?.text()).toBe("DEMO_PRELOADED_HTML");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(demoOpenCount).toBe(1);
    expect(harness.store.get("offroast-demo-dev")?.has("/demo")).toBeFalsy();

    // Unblock background cache write and confirm waitUntil completes persistence.
    releaseOpen();
    releasePut();
    await waitUntilDone();
    expect(await harness.store.get("offroast-demo-dev")?.get("/demo")?.text()).toBe("DEMO_PRELOADED_HTML");

    // Non-cacheable /demo responses must not open DEMO_CACHE.
    const noStoreRes = await harness.dispatchFetch("https://offroast.app/demo", {
      mode: "navigate",
      preloadResponse: Promise.resolve(
        new Response("PRIVATE_DEMO", {
          status: 200,
          headers: { "Content-Type": "text/html", "Cache-Control": "private, no-store" },
        }),
      ),
    });
    expect(await noStoreRes?.text()).toBe("PRIVATE_DEMO");
    expect(demoOpenCount).toBe(1);
  });

  it("returns live /demo HTML when Cache Storage rejects with QuotaExceededError or SecurityError", async () => {
    const quotaHarness = createSwHarness(
      async () => new Response("LIVE_DEMO_HTML", { status: 200, headers: { "Content-Type": "text/html" } }),
      {
        onCachePut() {
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        },
      },
    );

    const quotaRes = await quotaHarness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    expect(quotaRes?.status).toBe(200);
    expect(await quotaRes?.text()).toBe("LIVE_DEMO_HTML");

    const securityHarness = createSwHarness(
      async () => new Response("LIVE_DEMO_NO_STORAGE", { status: 200, headers: { "Content-Type": "text/html" } }),
      {
        onCacheOpen() {
          throw new DOMException("Storage disabled", "SecurityError");
        },
      },
    );

    const securityRes = await securityHarness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    expect(securityRes?.status).toBe(200);
    expect(await securityRes?.text()).toBe("LIVE_DEMO_NO_STORAGE");
  });

  it("returns live cacheFirst assets when caches.open, match, or put rejects", async () => {
    let cloneSpy: ReturnType<typeof vi.spyOn> | undefined;
    const openFailHarness = createSwHarness(
      async () => {
        const res = new Response("ASSET_OPEN_FAIL", { status: 200 });
        cloneSpy = vi.spyOn(res, "clone");
        return res;
      },
      {
        onCacheOpen() {
          throw new DOMException("Storage disabled", "SecurityError");
        },
      },
    );

    const openFailRes = await openFailHarness.dispatchFetch("https://offroast.app/_astro/Demo.abc.js");
    expect(openFailRes?.status).toBe(200);
    expect(cloneSpy).not.toHaveBeenCalled();
    expect(await openFailRes?.text()).toBe("ASSET_OPEN_FAIL");

    const matchFailHarness = createSwHarness(async () => new Response("ASSET_MATCH_FAIL", { status: 200 }), {
      onCacheMatch() {
        throw new DOMException("Read denied", "SecurityError");
      },
    });

    const matchFailRes = await matchFailHarness.dispatchFetch("https://offroast.app/demo-bags/1.webp");
    expect(matchFailRes?.status).toBe(200);
    expect(await matchFailRes?.text()).toBe("ASSET_MATCH_FAIL");

    const putFailHarness = createSwHarness(async () => new Response("ASSET_PUT_FAIL", { status: 200 }), {
      onCachePut() {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
    });

    const putFailRes = await putFailHarness.dispatchFetch("https://offroast.app/sql-wasm.wasm");
    expect(putFailRes?.status).toBe(200);
    expect(await putFailRes?.text()).toBe("ASSET_PUT_FAIL");
  });

  it("falls back to Response.error() offline when Cache Storage rejects, and degrades gracefully on partial failure", async () => {
    const openFailHarness = createSwHarness(
      async () => {
        throw new TypeError("Failed to fetch");
      },
      {
        onCacheOpen() {
          throw new DOMException("Storage disabled", "SecurityError");
        },
      },
    );

    const offlineRoot = await openFailHarness.dispatchFetch("https://offroast.app/", { mode: "navigate" });
    expect(offlineRoot?.type).toBe("error");

    const offlineDemo = await openFailHarness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    expect(offlineDemo?.type).toBe("error");

    const matchFailHarness = createSwHarness(
      async () => {
        throw new TypeError("Failed to fetch");
      },
      {
        onCacheMatch() {
          throw new DOMException("Read denied", "SecurityError");
        },
      },
    );

    const offlineMatchFail = await matchFailHarness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    expect(offlineMatchFail?.type).toBe("error");

    let failDemoCache = false;
    const partialFailHarness = createSwHarness(
      async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith("/offline.html") || url.includes("/brand/")) {
          return new Response(OFFLINE_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
        }
        throw new TypeError("Failed to fetch");
      },
      {
        onCacheOpen(name) {
          if (failDemoCache && name === "offroast-demo-dev") {
            throw new DOMException("Demo cache unavailable", "SecurityError");
          }
        },
      },
    );

    await partialFailHarness.dispatchLifecycle("install");
    failDemoCache = true;

    const degradedOffline = await partialFailHarness.dispatchFetch("https://offroast.app/demo", { mode: "navigate" });
    expect(degradedOffline?.status).toBe(200);
    const degradedHtml = await degradedOffline?.text();
    expect(degradedHtml).toBe(OFFLINE_HTML);
    expect(degradedHtml).not.toMatch(/<html\b[^>]*\bdata-demo-cached\b/i);
  });

  it("completes WARM_DEMO without unhandled rejections when Cache Storage rejects", async () => {
    const openFailFetch = vi.fn(async () => new Response("warm", { status: 200 }));
    const openFailHarness = createSwHarness(openFailFetch, {
      onCacheOpen() {
        throw new DOMException("Storage disabled", "SecurityError");
      },
    });

    await expect(
      openFailHarness.dispatchMessage({
        type: "WARM_DEMO",
        urls: ["/_astro/Demo.abc.js", "/demo-bags/1.webp"],
      }),
    ).resolves.toBeUndefined();
    expect(openFailFetch).not.toHaveBeenCalled();

    const matchAndPutFailHarness = createSwHarness(async () => new Response("warm", { status: 200 }), {
      onCacheMatch() {
        throw new DOMException("Read denied", "SecurityError");
      },
      onCachePut() {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
    });

    await expect(
      matchAndPutFailHarness.dispatchMessage({
        type: "WARM_DEMO",
        urls: ["/_astro/Demo.abc.js", "/demo-bags/1.webp"],
      }),
    ).resolves.toBeUndefined();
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
