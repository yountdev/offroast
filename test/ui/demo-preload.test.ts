import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import queueSnapshot from "../../src/demo/queue-snapshot.json";
import {
  classifyDemoError,
  OFFLINE_SCREEN_ERROR,
  OFFLINE_VIEW_DESCRIPTION,
  OFFLINE_VIEW_TITLE,
  shouldPreloadDemo,
} from "../../src/demo/preload";

const DEMO_SVELTE_SOURCE = readFileSync(resolve(process.cwd(), "src/demo/Demo.svelte"), "utf8");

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

describe("Demo.svelte offline recovery and lazy boot", () => {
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
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("does not eagerly import DEMO_LOADERS or loadActionDefinitions on boot", async () => {
    expect(DEMO_SVELTE_SOURCE).not.toContain("DEMO_LOADERS");
    expect(DEMO_SVELTE_SOURCE).not.toContain("loadActionDefinitions");
    expect(DEMO_SVELTE_SOURCE).not.toContain("scheduleDemoPreload");

    const loadActionDefinitions = vi.fn().mockResolvedValue({});
    const loadMock = vi.fn().mockResolvedValue(mockScreen());

    vi.doMock("../../src/demo/database", () => ({
      open: vi.fn().mockResolvedValue({ db: {}, seededToday: null, image: vi.fn(), restart: vi.fn() }),
      reset: vi.fn(),
    }));
    vi.doMock("../../src/demo/load", () => ({
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
      loadActionDefinitions,
    }));

    const [{ render }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    render(Demo);

    await vi.waitFor(() => {
      expect(loadMock).toHaveBeenCalledOnce();
    });
    expect(loadActionDefinitions).not.toHaveBeenCalled();
  });

  it("keeps the active view mounted, restores the hash, and shows an offline toast with Retry on offline chunk failure", async () => {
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
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
    }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const [{ render }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    const { container } = render(Demo);

    await vi.waitFor(() => {
      expect(container.querySelector("[data-up-next-error]")).not.toBeNull();
    });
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
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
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
      load: loadMock,
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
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
