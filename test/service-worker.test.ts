import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { FAVICON, WORDMARK, WORDMARK_REVERSED } from "../src/shared/brand";

const SW_SOURCE = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const OFFLINE_HTML = readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");
const HEADERS_FILE = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");

type Listener = (event: Record<string, unknown>) => void;

function createSwHarness(fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  const store = new Map<string, Map<string, Response>>();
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

  vm.runInNewContext(SW_SOURCE, selfObj, { filename: "public/sw.js" });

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

  async function dispatchMessage(data: unknown, source?: { postMessage: (msg: unknown) => void }) {
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners.get("message") ?? []) {
      fn({ data, source, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    }
    await Promise.all(waits);
  }

  return { store, selfObj, skipWaiting, claim, dispatchLifecycle, dispatchFetch, dispatchMessage };
}

describe("public/sw.js", () => {
  it("precaches offline.html and core brand assets on install and cleans old caches on activate", async () => {
    const harness = createSwHarness(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(`body:${url}`, { status: 200 });
    });

    harness.store.set("offroast-static-v0", new Map([["/stale", new Response("old")]]));
    harness.store.set("offroast-demo-v0", new Map([["/demo", new Response("old demo")]]));

    await harness.dispatchLifecycle("install");
    expect(harness.skipWaiting).toHaveBeenCalledOnce();

    const staticCache = harness.store.get("offroast-static-v1");
    expect(staticCache?.has("/offline.html")).toBe(true);
    expect(staticCache?.has("/brand/favicon.svg?v=2")).toBe(true);
    expect(staticCache?.has("/brand/wordmark.svg?v=2")).toBe(true);
    expect(staticCache?.has("/brand/wordmark-reversed.svg?v=2")).toBe(true);

    await harness.dispatchLifecycle("activate");
    expect(harness.claim).toHaveBeenCalledOnce();
    expect(harness.store.has("offroast-static-v0")).toBe(false);
    expect(harness.store.has("offroast-demo-v0")).toBe(false);
    expect(harness.store.has("offroast-static-v1")).toBe(true);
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
    expect(harness.store.get("offroast-static-v1")?.has("/_astro/cookie.js")).toBeFalsy();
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

    expect(harness.store.get("offroast-demo-v1")?.has("/demo")).toBe(true);
    const staticCache = harness.store.get("offroast-static-v1");
    expect(staticCache?.has("/_astro/Demo.abc.js")).toBe(true);
    expect(staticCache?.has("/demo-bags/1-316b7b5f0284.webp")).toBe(true);
    expect(staticCache?.has("/_actions/bags.list")).toBe(false);
    expect(staticCache?.has("/api/v1/bags")).toBe(false);
    expect(staticCache?.has("/settings")).toBe(false);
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
      expect(harness.store.get("offroast-static-v1")?.has(url)).toBe(true);
    }
    expect(postMessage1).toHaveBeenCalledWith({ type: "DEMO_WARMED", id: "manifest" });
    expect(postMessage2).toHaveBeenCalledWith({ type: "DEMO_WARMED", id: "second" });
  });

  it("injects data-demo-cached into offline.html only when /demo is cached in offroast-demo-v1", async () => {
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
