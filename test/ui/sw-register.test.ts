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

  it("filters collectDemoUrls by origin and allowed prefixes while ignoring malformed entries", async () => {
    const postMessage = vi.fn();
    const worker = { postMessage };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn().mockResolvedValue({ active: worker }),
        ready: Promise.resolve({ active: worker }),
      },
    });

    const origin = location.origin;
    const resources = [
      { name: `${origin}/_astro/app.js?v=1` },
      { name: `${origin}/demo-bags/ethiopia.webp` },
      { name: `${origin}/brand/logo.svg` },
      { name: `${origin}/sql-wasm.wasm` },
      { name: `${origin}/assets/sql-wasm.wasm` },
      { name: "https://cdn.example.com/_astro/external.js" },
      { name: "https://cdn.example.com/demo-bags/external.webp" },
      { name: `${origin}/api/bags` },
      { name: `${origin}/other/script.js` },
      { name: "http://[::1" },
    ];
    vi.spyOn(performance, "getEntriesByType").mockReturnValue(resources as unknown as PerformanceEntryList);
    vi.stubGlobal("PerformanceObserver", undefined);

    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      await registerServiceWorker();

      expect(postMessage).toHaveBeenCalledOnce();
      expect(postMessage).toHaveBeenCalledWith({
        type: "WARM_DEMO",
        urls: [
          "/_astro/app.js?v=1",
          "/demo-bags/ethiopia.webp",
          "/brand/logo.svg",
          "/sql-wasm.wasm",
          "/assets/sql-wasm.wasm",
        ],
      });
    } finally {
      window.dispatchEvent(new Event("pagehide"));
      history.replaceState(null, "", origPathname);
      vi.unstubAllGlobals();
    }
  });

  it("waits for window load before warming /demo assets when document.readyState is not complete", async () => {
    const postMessage = vi.fn();
    const worker = { postMessage };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn().mockResolvedValue({ active: worker }),
        ready: Promise.resolve({ active: worker }),
      },
    });

    const origin = location.origin;
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([
      { name: `${origin}/brand/mark.svg` },
    ] as unknown as PerformanceEntryList);
    vi.stubGlobal("PerformanceObserver", undefined);

    const origReadyState = Object.getOwnPropertyDescriptor(document, "readyState");
    Object.defineProperty(document, "readyState", { configurable: true, value: "interactive" });
    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      const pending = registerServiceWorker();
      await Promise.resolve();
      await Promise.resolve();
      expect(postMessage).not.toHaveBeenCalled();

      window.dispatchEvent(new Event("load"));
      await pending;

      expect(postMessage).toHaveBeenCalledOnce();
      expect(postMessage).toHaveBeenCalledWith({
        type: "WARM_DEMO",
        urls: ["/brand/mark.svg"],
      });
    } finally {
      window.dispatchEvent(new Event("pagehide"));
      if (origReadyState) {
        Object.defineProperty(document, "readyState", origReadyState);
      } else {
        Reflect.deleteProperty(document, "readyState");
      }
      history.replaceState(null, "", origPathname);
      vi.unstubAllGlobals();
    }
  });

  it("handles PerformanceObserver.observe errors without failing demo warming", async () => {
    const postMessage = vi.fn();
    const worker = { postMessage };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn().mockResolvedValue({ active: worker }),
        ready: Promise.resolve({ active: worker }),
      },
    });

    const origin = location.origin;
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([
      { name: `${origin}/demo-bags/kenya.webp` },
    ] as unknown as PerformanceEntryList);

    const observe = vi.fn().mockImplementation(() => {
      throw new TypeError("Unsupported entry type");
    });
    const disconnect = vi.fn();
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        observe = observe;
        disconnect = disconnect;
      },
    );

    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      const registration = await registerServiceWorker();
      expect(registration).toEqual({ active: worker });
      expect(observe).toHaveBeenCalledWith({ type: "resource", buffered: true });
      expect(postMessage).toHaveBeenCalledOnce();
      expect(postMessage).toHaveBeenCalledWith({
        type: "WARM_DEMO",
        urls: ["/demo-bags/kenya.webp"],
      });

      window.dispatchEvent(new Event("pagehide"));
      expect(disconnect).not.toHaveBeenCalled();
    } finally {
      history.replaceState(null, "", origPathname);
      vi.unstubAllGlobals();
    }
  });

  it("returns undefined cleanly when serviceWorker.register rejects", async () => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn().mockRejectedValue(new Error("SecurityError")),
        ready: Promise.resolve({ active: null }),
      },
    });

    expect(await registerServiceWorker()).toBeUndefined();
  });
});
