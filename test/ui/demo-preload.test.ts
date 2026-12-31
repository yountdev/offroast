import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import queueSnapshot from "../../src/demo/queue-snapshot.json";
import {
  classifyDemoError,
  OFFLINE_SCREEN_ERROR,
  OFFLINE_VIEW_DESCRIPTION,
  OFFLINE_VIEW_TITLE,
  scheduleDemoPreload,
  shouldPreloadDemo,
} from "../../src/demo/preload";

describe("shouldPreloadDemo", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns true when online and Data Saver is off or unsupported", () => {
    expect(shouldPreloadDemo({ onLine: true })).toBe(true);
    expect(shouldPreloadDemo({ onLine: true, connection: { saveData: false } })).toBe(true);
    expect(shouldPreloadDemo({})).toBe(true);
  });

  it("returns false when offline", () => {
    expect(shouldPreloadDemo({ onLine: false })).toBe(false);
    expect(shouldPreloadDemo({ onLine: false, connection: { saveData: false } })).toBe(false);
  });

  it("returns false when Data Saver is enabled", () => {
    expect(shouldPreloadDemo({ onLine: true, connection: { saveData: true } })).toBe(false);
  });

  it("returns false during SSR when window is unavailable", () => {
    vi.stubGlobal("window", undefined);
    expect(shouldPreloadDemo({ onLine: true })).toBe(false);
  });
});

describe("scheduleDemoPreload", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("skips scheduling when offline or saveData is enabled", () => {
    const task = vi.fn().mockResolvedValue({});
    const ric = vi.fn();
    vi.stubGlobal("requestIdleCallback", ric);

    scheduleDemoPreload([task], { navigator: { onLine: false } });
    scheduleDemoPreload([task], { navigator: { onLine: true, connection: { saveData: true } } });

    expect(ric).not.toHaveBeenCalled();
    expect(task).not.toHaveBeenCalled();
  });

  it("runs tasks in batches via requestIdleCallback, swallows errors, and dispatches demo-warm-assets", async () => {
    const callbacks: Array<() => void> = [];
    const ric = vi.fn((cb: () => void) => {
      callbacks.push(cb);
      return callbacks.length;
    });
    const cic = vi.fn();
    vi.stubGlobal("requestIdleCallback", ric);
    vi.stubGlobal("cancelIdleCallback", cic);

    const warmSpy = vi.fn();
    window.addEventListener("demo-warm-assets", warmSpy);

    const order: string[] = [];
    const tasks = [
      vi.fn(async () => {
        order.push("t1");
      }),
      vi.fn(async () => {
        order.push("t2-fail");
        throw new TypeError("Failed to fetch dynamically imported module");
      }),
      vi.fn(() => {
        order.push("t3-sync-throw");
        throw new Error("sync failure");
      }),
      vi.fn(async () => {
        order.push("t4");
      }),
    ];

    const onBatchComplete = vi.fn();
    const cancel = scheduleDemoPreload(tasks, {
      batchSize: 2,
      navigator: { onLine: true },
      onBatchComplete,
    });

    try {
      expect(ric).toHaveBeenCalledTimes(1);
      expect(order).toEqual([]);

      callbacks.shift()?.();
      await vi.waitFor(() => expect(onBatchComplete).toHaveBeenCalledTimes(1));
      expect(order).toEqual(["t1", "t2-fail"]);
      expect(warmSpy).toHaveBeenCalledTimes(1);
      expect(ric).toHaveBeenCalledTimes(2);

      callbacks.shift()?.();
      await vi.waitFor(() => expect(onBatchComplete).toHaveBeenCalledTimes(2));
      expect(order).toEqual(["t1", "t2-fail", "t3-sync-throw", "t4"]);
      expect(warmSpy).toHaveBeenCalledTimes(2);
      expect(ric).toHaveBeenCalledTimes(2);
    } finally {
      cancel();
      window.removeEventListener("demo-warm-assets", warmSpy);
    }
  });

  it("falls back to setTimeout when requestIdleCallback is unavailable", async () => {
    vi.useFakeTimers();
    const origRic = Object.getOwnPropertyDescriptor(window, "requestIdleCallback");
    Object.defineProperty(window, "requestIdleCallback", { configurable: true, value: undefined });

    try {
      const task = vi.fn().mockResolvedValue({});
      const onBatchComplete = vi.fn();
      const cancel = scheduleDemoPreload([task], {
        fallbackDelay: 50,
        navigator: { onLine: true },
        onBatchComplete,
      });

      expect(task).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(50);
      expect(task).toHaveBeenCalledOnce();
      expect(onBatchComplete).toHaveBeenCalledOnce();
      cancel();
    } finally {
      if (origRic) Object.defineProperty(window, "requestIdleCallback", origRic);
      else Reflect.deleteProperty(window, "requestIdleCallback");
    }
  });

  it("stops scheduling further batches when cancelled or when going offline mid-run", async () => {
    const callbacks: Array<() => void> = [];
    const ric = vi.fn((cb: () => void) => {
      callbacks.push(cb);
      return callbacks.length;
    });
    const cic = vi.fn();
    vi.stubGlobal("requestIdleCallback", ric);
    vi.stubGlobal("cancelIdleCallback", cic);

    const nav = { onLine: true };
    const t1 = vi.fn(async () => {
      nav.onLine = false;
    });
    const t2 = vi.fn().mockResolvedValue({});

    const onBatchComplete = vi.fn();
    scheduleDemoPreload([t1, t2], { batchSize: 1, navigator: nav, onBatchComplete });
    callbacks.shift()?.();
    await vi.waitFor(() => expect(onBatchComplete).toHaveBeenCalledTimes(1));

    expect(t1).toHaveBeenCalledOnce();
    expect(t2).not.toHaveBeenCalled();
    expect(ric).toHaveBeenCalledTimes(1);

    // Also verify explicit cancel cancels a pending idle callback.
    const t3 = vi.fn().mockResolvedValue({});
    const cancel = scheduleDemoPreload([t3], { batchSize: 1, navigator: { onLine: true } });
    cancel();
    expect(cic).toHaveBeenCalledOnce();
    expect(t3).not.toHaveBeenCalled();
  });
});

describe("classifyDemoError", () => {
  it("classifies browser dynamic-import and fetch errors as offline", () => {
    expect(
      classifyDemoError(new TypeError("Failed to fetch dynamically imported module: /_astro/Stats.js"), {
        online: true,
      }),
    ).toBe("offline");
    expect(
      classifyDemoError(new TypeError("error loading dynamically imported module: /_astro/History.js"), {
        online: true,
      }),
    ).toBe("offline");
    expect(classifyDemoError(new TypeError("Importing a module script failed."), { online: true })).toBe("offline");
    expect(classifyDemoError(new TypeError("Load failed"), { online: true })).toBe("offline");
    expect(classifyDemoError(new Error("Unable to preload CSS for /_astro/Stats.css"), { online: true })).toBe(
      "offline",
    );
    const chunkErr = new Error("Loading chunk 42 failed");
    chunkErr.name = "ChunkLoadError";
    expect(classifyDemoError(chunkErr, { online: true })).toBe("offline");
  });

  it("classifies generic errors as offline when navigator.onLine is false", () => {
    expect(classifyDemoError(new Error("Request aborted"), { online: false })).toBe("offline");
  });

  it("classifies IndexedDB and storage errors as storage even while offline", () => {
    const quota = new DOMException("The quota has been exceeded.", "QuotaExceededError");
    expect(classifyDemoError(quota, { online: false })).toBe("storage");
    expect(classifyDemoError(new Error("IndexedDB transaction failed"), { online: false })).toBe("storage");
    expect(classifyDemoError(new Error("SQLite database is locked"), { online: false })).toBe("storage");
    expect(classifyDemoError(new Error("Something unexpected"), { online: true })).toBe("storage");
  });
});

describe("Demo.svelte offline recovery and idle preloading", () => {
  let resetBtn: HTMLButtonElement;

  const mockScreen = () => ({
    path: "/",
    search: "",
    hash: "",
    today: queueSnapshot.today,
    rewindOn: false,
    settings: queueSnapshot.settings,
    page: {
      view: "Queue" as const,
      data: queueSnapshot.data,
    },
  });

  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = "";
    resetBtn = document.createElement("button");
    resetBtn.setAttribute("data-demo-reset", "");
    document.body.appendChild(resetBtn);
    history.replaceState(null, "", "/demo#/");
  });

  afterEach(async () => {
    const [{ cleanup }, { dismissToasts }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/lib/toast"),
    ]);
    dismissToasts();
    cleanup();
    vi.doUnmock("../../src/demo/database");
    vi.doUnmock("../../src/demo/load");
    vi.doUnmock("../../src/demo/actions");
    vi.doUnmock("../../src/demo/preload");
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("keeps the active view mounted, restores the hash, and shows an offline toast with Retry on offline chunk failure", async () => {
    const scheduleSpy = vi.fn<(tasks: ReadonlyArray<() => Promise<unknown>>) => () => void>(() => () => {});
    const loadMock = vi
      .fn()
      .mockResolvedValueOnce(mockScreen())
      .mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module: /_astro/History.js"))
      .mockResolvedValueOnce(mockScreen());

    vi.doMock("../../src/demo/database", () => ({
      open: vi.fn().mockResolvedValue({ db: {}, seededToday: null, image: vi.fn(), restart: vi.fn() }),
      reset: vi.fn(),
    }));
    vi.doMock("../../src/demo/load", () => ({
      DEMO_LOADERS: [() => Promise.resolve()],
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
      loadActionDefinitions: () => Promise.resolve(),
    }));
    vi.doMock("../../src/demo/preload", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../../src/demo/preload")>();
      return {
        ...actual,
        scheduleDemoPreload: scheduleSpy,
      };
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const [{ render }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    const { container } = render(Demo);

    await vi.waitFor(() => {
      expect(scheduleSpy).toHaveBeenCalledOnce();
    });
    expect(scheduleSpy.mock.calls[0]?.[0]).toContain((await import("../../src/demo/load")).DEMO_LOADERS[0]);
    expect(container.querySelector("main")).not.toBeNull();
    expect(container.textContent).not.toContain("browser storage");

    // Simulate navigating to #/all while offline and failing to fetch chunk
    history.replaceState(null, "", "/demo#/all");
    window.dispatchEvent(new HashChangeEvent("hashchange"));

    await vi.waitFor(() => {
      expect(document.querySelector("[data-toast-title]")?.textContent).toBe(OFFLINE_VIEW_TITLE);
    });
    expect(document.querySelector("[data-toast-description]")?.textContent).toBe(OFFLINE_VIEW_DESCRIPTION);
    // Active Queue screen stays mounted and is NOT replaced by the Demo error alert
    expect(container.querySelector("main > [role='alert']")).toBeNull();
    expect(container.querySelector("[data-up-next-error]")).not.toBeNull();
    expect(container.textContent).not.toContain("browser storage");
    // Previous hash was restored
    expect(location.hash).toBe("#/");

    // Clicking Retry attempts the failed navigation again
    const retryBtn = document.querySelector("[data-toast-action]") as HTMLButtonElement | null;
    expect(retryBtn?.textContent).toBe("Retry");
    retryBtn?.click();

    await vi.waitFor(() => {
      expect(loadMock).toHaveBeenCalledTimes(3);
    });
    consoleError.mockRestore();
  });

  it("shows an offline-specific alert with Refresh page when initial render fails offline", async () => {
    const loadMock = vi.fn().mockRejectedValue(new TypeError("Importing a module script failed."));
    vi.doMock("../../src/demo/database", () => ({
      open: vi.fn().mockResolvedValue({ db: {}, seededToday: null, image: vi.fn(), restart: vi.fn() }),
      reset: vi.fn(),
    }));
    vi.doMock("../../src/demo/load", () => ({
      DEMO_LOADERS: [],
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
      loadActionDefinitions: () => Promise.resolve(),
    }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const [{ render, screen }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    const { container } = render(Demo);

    await vi.waitFor(() => {
      expect(container.querySelector("main [role='alert']")?.textContent).toContain(OFFLINE_SCREEN_ERROR);
    });
    expect(screen.getByRole("button", { name: "Refresh page" })).toBeTruthy();
    expect(container.querySelector("main [role='alert']")?.textContent).not.toContain("browser storage");
    consoleError.mockRestore();
  });

  it("shows the storage error alert when a storage error occurs", async () => {
    const loadMock = vi.fn().mockRejectedValue(new DOMException("Quota exceeded", "QuotaExceededError"));
    vi.doMock("../../src/demo/database", () => ({
      open: vi.fn().mockResolvedValue({ db: {}, seededToday: null, image: vi.fn(), restart: vi.fn() }),
      reset: vi.fn(),
    }));
    vi.doMock("../../src/demo/load", () => ({
      DEMO_LOADERS: [],
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
      loadActionDefinitions: () => Promise.resolve(),
    }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const [{ render, screen }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    const { container } = render(Demo);

    await vi.waitFor(() => {
      expect(container.querySelector("main [role='alert']")?.textContent).toContain(
        "check that browser storage is enabled",
      );
    });
    expect(screen.getByRole("button", { name: "Refresh page" })).toBeTruthy();
    consoleError.mockRestore();
  });

  it("clears data-side-motion with no unhandled rejection when startViewTransition aborts", async () => {
    const loadMock = vi
      .fn()
      .mockResolvedValueOnce({ ...mockScreen(), path: "/settings/bags" })
      .mockResolvedValueOnce({ ...mockScreen(), path: "/settings/app" });

    vi.doMock("../../src/demo/database", () => ({
      open: vi.fn().mockResolvedValue({ db: {}, seededToday: null, image: vi.fn(), restart: vi.fn() }),
      reset: vi.fn(),
    }));
    vi.doMock("../../src/demo/load", () => ({
      DEMO_LOADERS: [],
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
      loadActionDefinitions: () => Promise.resolve(),
    }));
    vi.doMock("../../src/demo/preload", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../../src/demo/preload")>();
      return { ...actual, scheduleDemoPreload: () => () => {} };
    });

    let rejectReady!: (err: unknown) => void;
    let rejectFinished!: (err: unknown) => void;
    const ready = new Promise<void>((_resolve, reject) => {
      rejectReady = reject;
    });
    const finished = new Promise<void>((_resolve, reject) => {
      rejectFinished = reject;
    });
    const startViewTransition = vi.fn((cb: () => Promise<void> | void) => ({
      ready,
      finished,
      updateCallbackDone: Promise.resolve().then(cb),
      skipTransition: vi.fn(),
    }));
    const origStartViewTransition = Object.getOwnPropertyDescriptor(document, "startViewTransition");
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: startViewTransition,
    });

    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const [{ render }, { default: Demo }] = await Promise.all([
        import("@testing-library/svelte"),
        import("../../src/demo/Demo.svelte"),
      ]);
      render(Demo);

      await vi.waitFor(() => {
        expect(loadMock).toHaveBeenCalledTimes(1);
      });

      window.dispatchEvent(new HashChangeEvent("hashchange"));

      await vi.waitFor(() => {
        expect(startViewTransition).toHaveBeenCalledOnce();
      });
      expect(document.documentElement.hasAttribute("data-side-motion")).toBe(true);

      const abortErr = new DOMException("Transition was skipped", "AbortError");
      rejectReady(abortErr);
      rejectFinished(abortErr);

      await vi.waitFor(() => {
        expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
      document.documentElement.removeAttribute("data-side-motion");
      if (origStartViewTransition) Object.defineProperty(document, "startViewTransition", origStartViewTransition);
      else Reflect.deleteProperty(document, "startViewTransition");
    }
  });

  it("completes demo reset cleanly when localStorage and sessionStorage throw SecurityError", async () => {
    const restartMock = vi.fn().mockResolvedValue(undefined);
    const loadMock = vi.fn().mockResolvedValue(mockScreen());

    vi.doMock("../../src/demo/database", () => ({
      open: vi.fn().mockResolvedValue({ db: {}, seededToday: null, image: vi.fn(), restart: restartMock }),
      reset: vi.fn(),
    }));
    vi.doMock("../../src/demo/load", () => ({
      DEMO_LOADERS: [],
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
      loadActionDefinitions: () => Promise.resolve(),
    }));
    vi.doMock("../../src/demo/preload", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../../src/demo/preload")>();
      return { ...actual, scheduleDemoPreload: () => () => {} };
    });
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );

    const [{ render }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    const { container } = render(Demo);

    await vi.waitFor(() => {
      expect(loadMock).toHaveBeenCalledTimes(1);
    });

    history.replaceState(null, "", "/demo#/all");
    expect(location.hash).toBe("#/all");
    loadMock.mockClear();

    const localDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const sessionDesc = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    const throwSecurity = {
      configurable: true,
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    };
    Object.defineProperty(globalThis, "localStorage", throwSecurity);
    Object.defineProperty(globalThis, "sessionStorage", throwSecurity);

    try {
      resetBtn.click();

      await vi.waitFor(() => {
        expect(restartMock).toHaveBeenCalledOnce();
        expect(loadMock).toHaveBeenCalled();
      });
      expect(location.pathname).toBe("/demo");
      expect(location.hash).toBe("");
      expect(container.querySelector("main [role='alert']")?.textContent?.trim() ?? "").toBe("");
    } finally {
      if (localDesc) Object.defineProperty(globalThis, "localStorage", localDesc);
      if (sessionDesc) Object.defineProperty(globalThis, "sessionStorage", sessionDesc);
      vi.unstubAllGlobals();
    }
  });
});
