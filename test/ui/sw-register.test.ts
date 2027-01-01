import { afterEach, describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "../../src/scripts/sw";

describe("service worker registration", () => {
  const origServiceWorker = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  const origOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
  const origConnection = Object.getOwnPropertyDescriptor(navigator, "connection");

  afterEach(() => {
    vi.useRealTimers();
    if (origServiceWorker) {
      Object.defineProperty(navigator, "serviceWorker", origServiceWorker);
    } else {
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
    if (origOnLine) {
      Object.defineProperty(navigator, "onLine", origOnLine);
    } else {
      Reflect.deleteProperty(navigator, "onLine");
    }
    if (origConnection) {
      Object.defineProperty(navigator, "connection", origConnection);
    } else {
      Reflect.deleteProperty(navigator, "connection");
    }
    vi.unstubAllGlobals();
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

  it("warms demo assets from /demo-assets.json once on boot, uses incremental debounced observation, and emits demo-warm-assets on DEMO_WARMED", async () => {
    vi.useFakeTimers();
    const postMessage = vi.fn();
    const worker = { postMessage };
    const register = vi.fn().mockResolvedValue({ active: worker });
    const swListeners = new Set<(event: MessageEvent) => void>();
    const addEventListener = vi.fn((type: string, fn: (event: MessageEvent) => void) => {
      if (type === "message") swListeners.add(fn);
    });
    const removeEventListener = vi.fn((type: string, fn: (event: MessageEvent) => void) => {
      if (type === "message") swListeners.delete(fn);
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        controller: worker,
        register,
        ready: Promise.resolve({ active: worker }),
        addEventListener,
        removeEventListener,
      },
    });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(["/_astro/Demo.initial.js", "/_astro/Board.lazy.js", "/_astro/Demo.css"]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const origin = location.origin;
    const getEntriesSpy = vi
      .spyOn(performance, "getEntriesByType")
      .mockReturnValue([
        { name: `${origin}/_astro/Demo.initial.js` },
        { name: `${origin}/demo-bags/1.webp` },
      ] as unknown as PerformanceEntryList);

    let observerCallback: ((list: { getEntries: () => Array<{ name: string }> }) => void) | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(cb: (list: { getEntries: () => Array<{ name: string }> }) => void) {
          observerCallback = cb;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );

    const warmEvents: CustomEvent[] = [];
    const onWarm = (event: Event) => warmEvents.push(event as CustomEvent);
    window.addEventListener("demo-warm-assets", onWarm);

    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      await registerServiceWorker();

      expect(fetchMock).toHaveBeenCalledWith("/demo-assets.json", { credentials: "same-origin" });
      expect(getEntriesSpy).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenLastCalledWith({
        type: "WARM_DEMO",
        id: "manifest",
        urls: ["/_astro/Demo.initial.js", "/_astro/Board.lazy.js", "/_astro/Demo.css", "/demo-bags/1.webp"],
      });
      expect(observe).toHaveBeenCalledWith({ type: "resource", buffered: true });

      // Receiving DEMO_WARMED from SW dispatches demo-warm-assets with complete: true.
      for (const fn of swListeners) fn({ data: { type: "DEMO_WARMED", id: "manifest" } } as MessageEvent);
      expect(warmEvents).toHaveLength(1);
      expect(warmEvents[0]?.detail).toEqual({ complete: true });

      // Observer callbacks read only list.getEntries(), never rescanning performance.getEntriesByType, and debounce.
      observerCallback?.({
        getEntries: () => [{ name: `${origin}/_astro/Demo.initial.js` }, { name: `${origin}/demo-bags/2.webp` }],
      });
      observerCallback?.({
        getEntries: () => [{ name: `${origin}/demo-bags/3.webp` }],
      });
      expect(getEntriesSpy).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(150);
      expect(postMessage).toHaveBeenCalledTimes(2);
      expect(postMessage).toHaveBeenLastCalledWith({
        type: "WARM_DEMO",
        urls: ["/demo-bags/2.webp", "/demo-bags/3.webp"],
      });

      // Duplicate observation without new URLs should not re-post.
      observerCallback?.({
        getEntries: () => [{ name: `${origin}/demo-bags/2.webp` }],
      });
      await vi.advanceTimersByTimeAsync(150);
      expect(postMessage).toHaveBeenCalledTimes(2);

      // Cleanup on pagehide disconnects observer and removes SW listener.
      window.dispatchEvent(new Event("pagehide"));
      expect(disconnect).toHaveBeenCalledOnce();
      expect(removeEventListener).toHaveBeenCalledWith("message", expect.any(Function));
    } finally {
      window.removeEventListener("demo-warm-assets", onWarm);
      history.replaceState(null, "", origPathname);
    }
  });

  it("skips manifest fetch and warming when offline or Data Saver is enabled", async () => {
    const postMessage = vi.fn();
    const worker = { postMessage };
    const register = vi.fn().mockResolvedValue({ active: worker });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register, ready: Promise.resolve({ active: worker }) },
    });

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      await registerServiceWorker();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(postMessage).not.toHaveBeenCalled();

      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
      await registerServiceWorker();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(postMessage).not.toHaveBeenCalled();
    } finally {
      history.replaceState(null, "", origPathname);
    }
  });

  it("handles missing demo-assets.json gracefully during local dev", async () => {
    const postMessage = vi.fn();
    const worker = { postMessage };
    const register = vi.fn().mockResolvedValue({ active: worker });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register, ready: Promise.resolve({ active: worker }) },
    });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Not Found", { status: 404 })));
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([
      { name: `${location.origin}/_astro/Demo.dev.js` },
    ] as unknown as PerformanceEntryList);

    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      await registerServiceWorker();
      expect(postMessage).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenCalledWith({
        type: "WARM_DEMO",
        id: "manifest",
        urls: ["/_astro/Demo.dev.js"],
      });
    } finally {
      window.dispatchEvent(new Event("pagehide"));
      history.replaceState(null, "", origPathname);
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
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));

    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      await registerServiceWorker();

      expect(postMessage).toHaveBeenCalledOnce();
      expect(postMessage).toHaveBeenCalledWith({
        type: "WARM_DEMO",
        id: "manifest",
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
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));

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
        id: "manifest",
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
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));

    const origPathname = location.pathname;
    history.replaceState(null, "", "/demo");

    try {
      const registration = await registerServiceWorker();
      expect(registration).toEqual({ active: worker });
      expect(observe).toHaveBeenCalledWith({ type: "resource", buffered: true });
      expect(postMessage).toHaveBeenCalledOnce();
      expect(postMessage).toHaveBeenCalledWith({
        type: "WARM_DEMO",
        id: "manifest",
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
