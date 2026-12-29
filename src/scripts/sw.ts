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
      const [ready] = await Promise.all([navigator.serviceWorker.ready, waitForLoad()]);
      const worker = ready.active ?? registration.active;
      if (worker) {
        const sent = new Set<string>();
        let warmedShell = false;
        const warm = () => {
          const urls = collectDemoUrls(location.origin).filter((u) => !sent.has(u));
          if (urls.length === 0 && warmedShell) return;
          warmedShell = true;
          for (const u of urls) sent.add(u);
          worker.postMessage({ type: "WARM_DEMO", urls });
        };
        warm();
        window.addEventListener("demo-warm-assets", warm);
        let observer: PerformanceObserver | undefined;
        if (typeof PerformanceObserver !== "undefined") {
          observer = new PerformanceObserver(() => warm());
          try {
            observer.observe({ type: "resource", buffered: true });
          } catch {
            observer = undefined;
          }
        }
        window.addEventListener(
          "pagehide",
          () => {
            window.removeEventListener("demo-warm-assets", warm);
            observer?.disconnect();
          },
          { once: true },
        );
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
