const CACHE_VERSION = "v1";
const STATIC_CACHE = `offroast-static-${CACHE_VERSION}`;
const DEMO_CACHE = `offroast-demo-${CACHE_VERSION}`;
const CACHE_NAMES = new Set([STATIC_CACHE, DEMO_CACHE]);

const OFFLINE_URL = "/offline.html";
const DEMO_URL = "/demo";

const PRECACHE_URLS = [
  OFFLINE_URL,
  "/brand/favicon.svg?v=2",
  "/brand/wordmark.svg?v=2",
  "/brand/wordmark-reversed.svg?v=2",
];

const isDemoPath = (pathname) => pathname === "/demo" || pathname === "/demo/";

const isExcludedPath = (pathname) =>
  pathname === "/sw.js" ||
  pathname === "/_actions" ||
  pathname.startsWith("/_actions/") ||
  pathname === "/api" ||
  pathname.startsWith("/api/");

const isCacheFirstAsset = (pathname) =>
  pathname === OFFLINE_URL ||
  pathname.startsWith("/_astro/") ||
  pathname.startsWith("/demo-bags/") ||
  pathname.startsWith("/brand/") ||
  pathname === "/sql-wasm.wasm" ||
  pathname.endsWith("/sql-wasm.wasm");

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

async function cacheFirst(request) {
  const cache = await openCacheSafe(STATIC_CACHE);
  const cached = await matchSafe(cache, request);
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheableResponse(response)) {
    await putSafe(cache, request, response);
  }
  return response;
}

async function offlineFallback() {
  const [staticCache, demoCache] = await Promise.all([openCacheSafe(STATIC_CACHE), openCacheSafe(DEMO_CACHE)]);
  const [offline, cachedDemo] = await Promise.all([
    matchSafe(staticCache, OFFLINE_URL),
    matchSafe(demoCache, DEMO_URL),
  ]);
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

async function networkFirstNavigation(request, pathname) {
  if (isDemoPath(pathname)) {
    try {
      const response = await fetch(request);
      if (isCacheableResponse(response)) {
        const demoCache = await openCacheSafe(DEMO_CACHE);
        await putSafe(demoCache, DEMO_URL, response);
      }
      return response;
    } catch {
      const demoCache = await openCacheSafe(DEMO_CACHE);
      const cachedDemo = await matchSafe(demoCache, DEMO_URL);
      if (cachedDemo) return cachedDemo;
      return offlineFallback();
    }
  }

  try {
    return await fetch(request);
  } catch {
    return offlineFallback();
  }
}

async function warmDemoCaches(urls) {
  const [demoCache, staticCache] = await Promise.all([openCacheSafe(DEMO_CACHE), openCacheSafe(STATIC_CACHE)]);

  if (demoCache && !(await matchSafe(demoCache, DEMO_URL))) {
    try {
      const demoResponse = await fetch(DEMO_URL, { credentials: "same-origin" });
      if (isCacheableResponse(demoResponse)) {
        await putSafe(demoCache, DEMO_URL, demoResponse);
      }
    } catch {
      // Ignore offline or transient errors while warming the demo shell.
    }
  }

  if (!staticCache || !Array.isArray(urls)) return;
  await Promise.all(
    urls.map(async (rawUrl) => {
      if (typeof rawUrl !== "string") return;
      let parsed;
      try {
        parsed = new URL(rawUrl, self.location.origin);
      } catch {
        return;
      }
      if (parsed.origin !== self.location.origin) return;
      if (isExcludedPath(parsed.pathname) || !isCacheFirstAsset(parsed.pathname)) return;
      const target = `${parsed.pathname}${parsed.search}`;
      if (await matchSafe(staticCache, target)) return;
      try {
        const response = await fetch(target, { credentials: "same-origin" });
        if (isCacheableResponse(response)) {
          await putSafe(staticCache, target, response);
        }
      } catch {
        // Ignore individual asset failures during opportunistic warming.
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !CACHE_NAMES.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isExcludedPath(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request, url.pathname));
    return;
  }

  if (isCacheFirstAsset(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "WARM_DEMO") {
    event.waitUntil(warmDemoCaches(event.data.urls));
  }
});
