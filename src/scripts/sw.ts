import { shouldPreloadDemo } from "../demo/preload";

const DEMO_MANIFEST_URL = "/demo-assets.json";
const MANIFEST_WARM_ID = "manifest";
const WARM_DEBOUNCE_MS = 150;

const isDemoPath = (pathname: string) => pathname.replace(/\/+$/, "") === "/demo";

const isDemoAssetPath = (pathname: string) =>
  pathname.startsWith("/_astro/") ||
  pathname.startsWith("/demo-bags/") ||
  pathname.startsWith("/brand/") ||
  pathname === "/sql-wasm.wasm" ||
  pathname.endsWith("/sql-wasm.wasm");

function normalizeDemoUrl(rawUrl: string, origin: string): string | null {
  try {
    const url = new URL(rawUrl, origin);
    if (url.origin !== origin || !isDemoAssetPath(url.pathname)) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

function collectEntryUrls(entries: Iterable<{ name: string }>, origin: string): string[] {
  const urls = new Set<string>();
  for (const entry of entries) {
    const normalized = normalizeDemoUrl(entry.name, origin);
    if (normalized) urls.add(normalized);
  }
  return [...urls];
}

async function fetchDemoManifest(origin: string): Promise<string[]> {
  if (typeof fetch !== "function") return [];
  try {
    const response = await fetch(DEMO_MANIFEST_URL, { credentials: "same-origin" });
    if (!response.ok) return [];
    const data: unknown = await response.json();
    if (!Array.isArray(data)) return [];
    const urls = new Set<string>();
    for (const item of data) {
      if (typeof item !== "string") continue;
      const normalized = normalizeDemoUrl(item, origin);
      if (normalized) urls.add(normalized);
    }
    return [...urls];
  } catch {
    return [];
  }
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
      if (worker && shouldPreloadDemo()) {
        let disposed = false;
        let flushTimer: number | undefined;
        let observer: PerformanceObserver | undefined;
        const sent = new Set<string>();
        const pending = new Set<string>();

        const onSwMessage = (event: MessageEvent) => {
          if (event.data?.type === "DEMO_WARMED" && event.data?.id === MANIFEST_WARM_ID) {
            window.dispatchEvent(new CustomEvent("demo-warm-assets", { detail: { complete: true } }));
          }
        };

        const cleanup = () => {
          disposed = true;
          if (flushTimer !== undefined) {
            window.clearTimeout(flushTimer);
            flushTimer = undefined;
          }
          pending.clear();
          observer?.disconnect();
          navigator.serviceWorker.removeEventListener?.("message", onSwMessage);
        };

        navigator.serviceWorker.addEventListener?.("message", onSwMessage);
        window.addEventListener("pagehide", cleanup, { once: true });

        const manifestUrls = await fetchDemoManifest(location.origin);
        if (disposed || !shouldPreloadDemo()) {
          if (!disposed) cleanup();
          return registration;
        }

        const initialEntries =
          typeof performance !== "undefined" && typeof performance.getEntriesByType === "function"
            ? performance.getEntriesByType("resource")
            : [];
        const initialUrls = [...new Set([...manifestUrls, ...collectEntryUrls(initialEntries, location.origin)])];
        for (const url of initialUrls) sent.add(url);
        worker.postMessage({ type: "WARM_DEMO", urls: initialUrls, id: MANIFEST_WARM_ID });

        const flushPending = () => {
          flushTimer = undefined;
          if (disposed || pending.size === 0 || !shouldPreloadDemo()) {
            pending.clear();
            return;
          }
          const urls = [...pending];
          pending.clear();
          worker.postMessage({ type: "WARM_DEMO", urls });
        };

        if (typeof PerformanceObserver !== "undefined") {
          observer = new PerformanceObserver((list) => {
            if (disposed || !shouldPreloadDemo()) return;
            let added = false;
            for (const url of collectEntryUrls(list.getEntries(), location.origin)) {
              if (!sent.has(url)) {
                sent.add(url);
                pending.add(url);
                added = true;
              }
            }
            if (added && flushTimer === undefined) {
              flushTimer = window.setTimeout(flushPending, WARM_DEBOUNCE_MS);
            }
          });
          try {
            observer.observe({ type: "resource", buffered: true });
          } catch {
            observer = undefined;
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
