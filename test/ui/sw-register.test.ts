import { afterEach, describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "../../src/scripts/sw";

describe("service worker registration", () => {
  const origServiceWorker = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");

  afterEach(() => {
    if (origServiceWorker) {
      Object.defineProperty(navigator, "serviceWorker", origServiceWorker);
    } else {
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
    vi.restoreAllMocks();
  });

  it("registers /sw.js with root scope", async () => {
    const register = vi.fn().mockResolvedValue({ active: null });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register, ready: Promise.resolve({ active: null }) },
    });

    await registerServiceWorker();
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  it("returns undefined cleanly when serviceWorker is unavailable", async () => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    expect(await registerServiceWorker()).toBeUndefined();
  });

  it("warms newly preloaded /_astro/* chunks on /demo even when a service worker controller was already active", async () => {
    const postMessage = vi.fn();
    const worker = { postMessage };
    const register = vi.fn().mockResolvedValue({ active: worker });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        controller: worker,
        register,
        ready: Promise.resolve({ active: worker }),
      },
    });

    const origin = location.origin;
    const resources = [{ name: `${origin}/_astro/Demo.initial.js` }];
    vi.spyOn(performance, "getEntriesByType").mockImplementation(() => resources as unknown as PerformanceEntryList);

    let observerCallback: (() => void) | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(cb: () => void) {
          observerCallback = cb;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );

    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      await registerServiceWorker();

      expect(postMessage).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenLastCalledWith({
        type: "WARM_DEMO",
        urls: ["/_astro/Demo.initial.js"],
      });
      expect(observe).toHaveBeenCalledWith({ type: "resource", buffered: true });

      // Simulate a lazy chunk loading during idle preloading
      resources.push({ name: `${origin}/_astro/History.lazy.js` });
      observerCallback?.();

      expect(postMessage).toHaveBeenCalledTimes(2);
      expect(postMessage).toHaveBeenLastCalledWith({
        type: "WARM_DEMO",
        urls: ["/_astro/History.lazy.js"],
      });

      // Duplicate observation without new URLs should not re-post
      observerCallback?.();
      expect(postMessage).toHaveBeenCalledTimes(2);

      // demo-warm-assets event also warms newly loaded chunks
      resources.push({ name: `${origin}/_astro/actions.lazy.js` });
      window.dispatchEvent(new Event("demo-warm-assets"));
      expect(postMessage).toHaveBeenCalledTimes(3);
      expect(postMessage).toHaveBeenLastCalledWith({
        type: "WARM_DEMO",
        urls: ["/_astro/actions.lazy.js"],
      });

      // Cleanup on pagehide
      window.dispatchEvent(new Event("pagehide"));
      expect(disconnect).toHaveBeenCalledOnce();
    } finally {
      history.replaceState(null, "", origPathname);
      vi.unstubAllGlobals();
    }
  });
});
