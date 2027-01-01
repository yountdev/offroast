const BUILD_VERSION = "dev";
const MEDIA_VERSION = "v1";
const BUILD_CACHE = `offroast-build-${BUILD_VERSION}`;
const DEMO_CACHE = `offroast-demo-${BUILD_VERSION}`;
const MEDIA_CACHE = `offroast-media-${MEDIA_VERSION}`;
const CACHE_NAMES = new Set([BUILD_CACHE, DEMO_CACHE, MEDIA_CACHE]);

const OFFLINE_URL = "/offline.html";
const DEMO_URL = "/demo";

const BUILD_PRECACHE_URLS = [OFFLINE_URL];
const MEDIA_PRECACHE_URLS = ["/brand/favicon.svg?v=2", "/brand/wordmark.svg?v=2", "/brand/wordmark-reversed.svg?v=2"];

const isDemoPath = (pathname) => pathname === "/demo" || pathname === "/demo/";

const isExcludedPath = (pathname) =>
  pathname === "/sw.js" ||
  pathname === "/_actions" ||
  pathname.startsWith("/_actions/") ||
  pathname === "/api" ||
  pathname.startsWith("/api/");

const isBuildAsset = (pathname) =>
  pathname === OFFLINE_URL ||
  pathname.startsWith("/_astro/") ||
  pathname === "/sql-wasm.wasm" ||
  pathname.endsWith("/sql-wasm.wasm");

const isMediaAsset = (pathname) => pathname.startsWith("/demo-bags/") || pathname.startsWith("/brand/");

const cacheNameForAsset = (pathname) => {
  if (isBuildAsset(pathname)) return BUILD_CACHE;
  if (isMediaAsset(pathname)) return MEDIA_CACHE;
  return null;
};

const isCacheableResponse = (response) => {
  if (response?.status !== 200) return false;
  if (response.type !== "basic" && response.type !== "cors" && response.type !== "default") return false;
  if (response.headers.has("set-cookie")) return false;
  const cacheControl = response.headers.get("cache-control") ?? "";
  if (/\b(?:private|no-store)\b/i.test(cacheControl)) return false;
  return true;
};

async function openCacheSafe(cacheName) {
  try {
    return await caches.open(cacheName);
  } catch {
    return null;
  }
}

async function matchSafe(cache, request) {
  if (!cache) return undefined;
  try {
    return await cache.match(request);
  } catch {
    return undefined;
  }
}

async function putSafe(cache, request, response) {
  if (!cache) return;
  try {
    await cache.put(request, response.clone());
  } catch {
    // Ignore Cache Storage quota or security errors; live responses still succeed.
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await openCacheSafe(cacheName);
  const cached = await matchSafe(cache, request);
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheableResponse(response)) {
    await putSafe(cache, request, response);
  }
  return response;
}

async function offlineFallback() {
  const [buildCache, demoCache] = await Promise.all([openCacheSafe(BUILD_CACHE), openCacheSafe(DEMO_CACHE)]);
  const [offline, cachedDemo] = await Promise.all([matchSafe(buildCache, OFFLINE_URL), matchSafe(demoCache, DEMO_URL)]);
  if (!offline) return Response.error();
  // A cached redirect from /offline.html to /offline cannot satisfy a navigation directly.

  const html = await offline.text();
  const body = cachedDemo ? html.replace(/<html\b/i, "<html data-demo-cached") : html;
  const headers = new Headers(offline.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  );
  return new Response(body, {
    status: offline.status,
    statusText: offline.statusText,
    headers,
  });
}

async function networkFirstNavigation(request, pathname, event) {
  const demo = isDemoPath(pathname);
  try {
    const preloaded = event?.preloadResponse ? await event.preloadResponse : undefined;
    const response = preloaded ?? (await fetch(request));
    if (demo && isCacheableResponse(response)) {
      const copy = response.clone();
      const cacheWrite = openCacheSafe(DEMO_CACHE).then((demoCache) => {
        if (!demoCache) return;
        return demoCache.put(DEMO_URL, copy).catch(() => {});
      });
      if (typeof event?.waitUntil === "function") {
        event.waitUntil(cacheWrite);
      }
    }
    return response;
  } catch {
    if (demo) {
      const demoCache = await openCacheSafe(DEMO_CACHE);
      const cachedDemo = await matchSafe(demoCache, DEMO_URL);
      if (cachedDemo) return cachedDemo;
    }
    return offlineFallback();
  }
}

const WARM_CONCURRENCY = 6;
const inFlightWarm = new Map();

function runOnceInFlight(key, task) {
  const existing = inFlightWarm.get(key);
  if (existing) return existing;
  const promise = Promise.resolve()
    .then(task)
    .finally(() => {
      inFlightWarm.delete(key);
    });
  inFlightWarm.set(key, promise);
  return promise;
}

async function warmDemoCaches(urls) {
  const [demoCache, buildCache, mediaCache] = await Promise.all([
    openCacheSafe(DEMO_CACHE),
    openCacheSafe(BUILD_CACHE),
    openCacheSafe(MEDIA_CACHE),
  ]);

  if (demoCache && !(await matchSafe(demoCache, DEMO_URL))) {
    await runOnceInFlight(DEMO_URL, async () => {
      if (await matchSafe(demoCache, DEMO_URL)) return;
      try {
        const demoResponse = await fetch(DEMO_URL, { credentials: "same-origin" });
        if (isCacheableResponse(demoResponse)) {
          await putSafe(demoCache, DEMO_URL, demoResponse);
        }
      } catch {
        // Ignore offline or transient errors while warming the demo shell.
      }
    });
  }

  if (!Array.isArray(urls)) return;
  const targets = [];
  const seen = new Set();
  for (const rawUrl of urls) {
    if (typeof rawUrl !== "string") continue;
    let parsed;
    try {
      parsed = new URL(rawUrl, self.location.origin);
    } catch {
      continue;
    }
    if (parsed.origin !== self.location.origin) continue;
    if (isExcludedPath(parsed.pathname)) continue;
    const cacheName = cacheNameForAsset(parsed.pathname);
    if (!cacheName) continue;
    const targetCache = cacheName === MEDIA_CACHE ? mediaCache : buildCache;
    if (!targetCache) continue;
    const target = `${parsed.pathname}${parsed.search}`;
    if (seen.has(target)) continue;
    seen.add(target);
    targets.push({ target, targetCache });
  }

  let cursor = 0;
  const workerCount = Math.min(WARM_CONCURRENCY, targets.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < targets.length) {
        const { target, targetCache } = targets[cursor++];
        if (await matchSafe(targetCache, target)) continue;
        await runOnceInFlight(target, async () => {
          if (await matchSafe(targetCache, target)) return;
          try {
            const response = await fetch(target, { credentials: "same-origin" });
            if (isCacheableResponse(response)) {
              await putSafe(targetCache, target, response);
            }
          } catch {
            // Ignore individual asset failures during opportunistic warming.
          }
        });
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(BUILD_CACHE).then((cache) => cache.addAll(BUILD_PRECACHE_URLS)),
      caches.open(MEDIA_CACHE).then((cache) => cache.addAll(MEDIA_PRECACHE_URLS)),
    ]).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .keys()
        .then((keys) => Promise.all(keys.filter((key) => !CACHE_NAMES.has(key)).map((key) => caches.delete(key)))),
      self.registration?.navigationPreload?.enable(),
    ]).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isExcludedPath(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request, url.pathname, event));
    return;
  }

  const cacheName = cacheNameForAsset(url.pathname);
  if (cacheName) {
    event.respondWith(cacheFirst(request, cacheName));
  }
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "WARM_DEMO") {
    const source = event.source;
    const id = event.data.id ?? null;
    event.waitUntil(
      warmDemoCaches(event.data.urls).then(() => {
        if (source && typeof source.postMessage === "function") {
          source.postMessage({ type: "DEMO_WARMED", id });
        }
      }),
    );
  }
});
