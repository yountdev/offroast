import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import queueSnapshot from "../../src/demo/queue-snapshot.json";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";

const EMPTY_OPTIONS = {
  roasters: [],
  origins: [],
  processes: [],
  varieties: [],
  tasting_notes: [],
};

const settingsScreen = (path: "/settings" | "/settings/bags") => ({
  path,
  search: "",
  hash: "",
  today: queueSnapshot.today,
  rewindOn: false,
  settings: queueSnapshot.settings,
  page: {
    view: "Settings" as const,
    list: undefined,
    prices: null,
    initialSeller: "",
    rest: DEFAULT_REST_CONFIG,
    options: EMPTY_OPTIONS,
  },
});

describe("Demo.svelte viewport widening on #/settings", () => {
  let resetBtn: HTMLButtonElement;
  let origMatchMedia: typeof window.matchMedia;

  beforeEach(() => {
    vi.resetModules();
    origMatchMedia = window.matchMedia;
    document.body.innerHTML = "";
    resetBtn = document.createElement("button");
    resetBtn.setAttribute("data-demo-reset", "");
    document.body.appendChild(resetBtn);
    history.replaceState(null, "", "/demo#/settings");
  });

  afterEach(async () => {
    const [{ cleanup }, { dismissToasts }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/lib/toast"),
    ]);
    dismissToasts();
    cleanup();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: origMatchMedia,
    });
    vi.doUnmock("../../src/demo/database");
    vi.doUnmock("../../src/demo/load");
    vi.doUnmock("../../src/demo/actions");
    vi.doUnmock("../../src/demo/preload");
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("loads BagSettings when widening from phone to desktop on #/settings and cleans up listener on unmount", async () => {
    let matches = false;
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const addEventListener = vi.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type === "change" && typeof cb === "function") listeners.add(cb as (event: MediaQueryListEvent) => void);
    });
    const removeEventListener = vi.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type === "change" && typeof cb === "function") listeners.delete(cb as (event: MediaQueryListEvent) => void);
    });

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        media: query,
        get matches() {
          return matches;
        },
        addEventListener,
        removeEventListener,
      })),
    });

    const loadMock = vi.fn(async () => settingsScreen(matches ? "/settings/bags" : "/settings"));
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

    const [{ render, screen }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    const mounted = render(Demo);

    await vi.waitFor(() => {
      expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    });
    expect(loadMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { name: "Bag details" })).toBeNull();
    expect(addEventListener).toHaveBeenCalledWith("change", expect.any(Function));

    // Narrow change does not re-render.
    for (const cb of listeners) cb({ matches: false } as MediaQueryListEvent);
    expect(loadMock).toHaveBeenCalledTimes(1);

    // Widening to desktop re-renders and loads BagSettings.
    matches = true;
    for (const cb of listeners) cb({ matches: true } as MediaQueryListEvent);

    await vi.waitFor(() => {
      expect(screen.getByRole("heading", { name: "Bag details" })).toBeTruthy();
    });
    expect(loadMock).toHaveBeenCalledTimes(2);

    // Further wide events on /settings/bags do not re-render.
    for (const cb of listeners) cb({ matches: true } as MediaQueryListEvent);
    expect(loadMock).toHaveBeenCalledTimes(2);

    mounted.unmount();
    expect(removeEventListener).toHaveBeenCalledWith("change", expect.any(Function));
    expect(listeners.size).toBe(0);
  });

  it("handles environments where window.matchMedia is undefined", async () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    const loadMock = vi.fn(async () => settingsScreen("/settings/bags"));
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

    const [{ render, screen }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    const mounted = render(Demo);

    await vi.waitFor(() => {
      expect(screen.getByRole("heading", { name: "Bag details" })).toBeTruthy();
    });
    mounted.unmount();
  });
});
