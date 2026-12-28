const isDemoPath = (pathname: string) => pathname.replace(/\/+$/, "") === "/demo";

function collectDemoUrls(origin: string): string[] {
  const urls = new Set<string>();
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") {
    return [];
  }
  for (const entry of performance.getEntriesByType("resource")) {
    try {
      const url = new URL(entry.name, origin);
      if (url.origin !== origin) continue;
      if (
        url.pathname.startsWith("/_astro/") ||
        url.pathname.startsWith("/demo-bags/") ||
        url.pathname.startsWith("/brand/") ||
        url.pathname === "/sql-wasm.wasm" ||
        url.pathname.endsWith("/sql-wasm.wasm")
      ) {
        urls.add(`${url.pathname}${url.search}`);
      }
    } catch {
      // Ignore malformed performance entries.
    }
  }
  return [...urls];
}

function waitForLoad(): Promise<void> {
  if (typeof document === "undefined" || document.readyState === "complete") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.addEventListener("load", () => resolve(), { once: true });
  });
}

/** @internal */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return undefined;
  try {
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    if (typeof location !== "undefined" && isDemoPath(location.pathname)) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      const [ready] = await Promise.all([navigator.serviceWorker.ready, waitForLoad()]);
      const worker = ready.active ?? registration.active;
      if (worker) {
        const sent = new Set<string>();
        const warm = () => {
          const urls = collectDemoUrls(location.origin).filter((u) => !sent.has(u));
          if (urls.length === 0 && sent.size > 0) return;
          for (const u of urls) sent.add(u);
          worker.postMessage({ type: "WARM_DEMO", urls });
        };
        warm();
        if (!hadController && typeof PerformanceObserver !== "undefined") {
          const observer = new PerformanceObserver(() => warm());
          try {
            observer.observe({ type: "resource", buffered: true });
            window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
          } catch {
            // Ignore browsers that do not support buffered resource observation.
          }
        }
      }
    }
    return registration;
  } catch {
    return undefined;
  }
}

if (typeof window !== "undefined") {
  void registerServiceWorker();
}
