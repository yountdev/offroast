import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import queueSnapshot from "../../src/demo/queue-snapshot.json";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";

const EMPTY_OPTIONS = {
  roasters: [],
  origins: [],
  processes: [],
  varieties: [],
  tasting_notes: [],
};

const queueScreen = () => ({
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

const settingsScreen = () => ({
  path: "/settings",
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

const rewindUnavailableScreen = () => ({
  path: "/rewind",
  search: "",
  hash: "",
  today: queueSnapshot.today,
  rewindOn: false,
  settings: queueSnapshot.settings,
  page: {
    view: "Rewind" as const,
    status: "disabled" as const,
  },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Demo.svelte and DemoBanner.svelte shell integration", () => {
  const cleanups: Array<() => void> = [];
  const explicitHashChanges = new WeakSet<Event>();

  function dispatchHashChange(init?: HashChangeEventInit) {
    const event = new HashChangeEvent("hashchange", init);
    explicitHashChanges.add(event);
    window.dispatchEvent(event);
  }

  // happy-dom dispatches an async hashchange when history.replaceState changes the hash,
  // unlike browsers where replaceState never fires hashchange. Keep a capture listener for
  // the suite so those synthetic macrotasks never fire into the current or next test.
  const suppressSyntheticHashChange = (event: Event) => {
    if (!explicitHashChanges.has(event)) event.stopImmediatePropagation();
  };

  beforeAll(() => {
    window.addEventListener("hashchange", suppressSyntheticHashChange, true);
  });

  afterAll(() => {
    window.removeEventListener("hashchange", suppressSyntheticHashChange, true);
  });

  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = "";
    document.title = "";
    localStorage.clear();
    sessionStorage.clear();
    history.replaceState(null, "", "/demo#/");
  });

  afterEach(async () => {
    while (cleanups.length > 0) cleanups.pop()?.();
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    document.title = "";
    document.body.innerHTML = "";
  });

  async function mountDemoShell(options?: {
    preview?: { pr: string; sha: string } | null;
    initialAddedCount?: number;
    loadImpl?: () => Promise<unknown>;
    onRestart?: () => void;
  }) {
    let addedCount = options?.initialAddedCount ?? 0;
    const preview = options?.preview ?? null;

    const firstMock = vi.fn(async () => addedCount);
    const prepareMock = vi.fn(() => ({ first: firstMock }));
    const restartMock = vi.fn(async () => {
      options?.onRestart?.();
    });
    const store = {
      db: { prepare: prepareMock },
      seededToday: null,
      image: vi.fn(),
      restart: restartMock,
    };
    const loadMock = vi.fn(options?.loadImpl ?? (async () => queueScreen()));

    vi.doMock("../../src/demo/database", () => ({
      open: vi.fn().mockResolvedValue(store),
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

    const [
      { render, screen },
      { tick },
      { showToast },
      { guardUnsavedChanges },
      { default: DemoBanner },
      { default: Demo },
    ] = await Promise.all([
      import("@testing-library/svelte"),
      import("svelte"),
      import("../../src/lib/toast"),
      import("../../src/lib/unsaved"),
      import("../../src/demo/DemoBanner.svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);

    const bannerMount = render(DemoBanner, { props: { preview } });
    const resetBeforeMount = document.querySelector<HTMLButtonElement>("[data-demo-reset]");
    expect(resetBeforeMount?.disabled).toBe(true);

    const demoMount = render(Demo, { props: { preview } });

    return {
      bannerMount,
      demoMount,
      screen,
      tick,
      showToast,
      guardUnsavedChanges,
      loadMock,
      prepareMock,
      firstMock,
      restartMock,
      setAddedCount(next: number) {
        addedCount = next;
      },
    };
  }

  it("syncs DemoBanner DOM across 0, 1, 2, and back to 0 custom bags and enables reset on mount", async () => {
    const shell = await mountDemoShell({ initialAddedCount: 0 });

    const resetButton = document.querySelector<HTMLButtonElement>("[data-demo-reset]");
    const banner = document.querySelector<HTMLElement>("[data-demo-banner]");
    const privacy = document.querySelector<HTMLElement>("[data-demo-privacy]");
    const counter = document.querySelector<HTMLElement>("[data-demo-added-count]");
    const signup = document.querySelector<HTMLAnchorElement>("[data-demo-signup]");

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(1);
      expect(document.title).toBe("Queue / Off Roast demo");
    });

    expect(resetButton?.disabled).toBe(false);
    expect(shell.prepareMock).toHaveBeenCalledTimes(1);
    expect(banner?.hasAttribute("data-has-added")).toBe(false);
    expect(privacy?.hidden).toBe(false);
    expect(counter?.hidden).toBe(true);
    expect(signup?.textContent).toBe("Create account");

    // 1 custom bag: singular grammar, hide privacy note, swap CTA.
    shell.setAddedCount(1);
    window.dispatchEvent(new Event("demo-refresh"));
    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(2);
      expect(counter?.textContent?.trim()).toBe("1 bag added");
    });
    expect(banner?.hasAttribute("data-has-added")).toBe(true);
    expect(privacy?.hidden).toBe(true);
    expect(counter?.hidden).toBe(false);
    expect(signup?.textContent).toBe("Keep your bags");

    // 2 custom bags: plural grammar.
    shell.setAddedCount(2);
    window.dispatchEvent(new Event("demo-refresh"));
    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(3);
      expect(counter?.textContent?.trim()).toBe("2 bags added");
    });
    expect(banner?.hasAttribute("data-has-added")).toBe(true);
    expect(privacy?.hidden).toBe(true);
    expect(counter?.hidden).toBe(false);
    expect(signup?.textContent).toBe("Keep your bags");

    // Back to 0 custom bags: restore privacy note and Create account CTA.
    shell.setAddedCount(0);
    window.dispatchEvent(new Event("demo-refresh"));
    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(4);
      expect(banner?.hasAttribute("data-has-added")).toBe(false);
    });
    expect(privacy?.hidden).toBe(false);
    expect(counter?.hidden).toBe(true);
    expect(signup?.textContent).toBe("Create account");
  });

  it("skips syncBanner database queries in preview mode while enabling the reset button", async () => {
    const shell = await mountDemoShell({
      preview: { pr: "123", sha: "deadbee" },
      initialAddedCount: 3,
    });

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(1);
      expect(document.title).toBe("Queue / PR #123");
    });

    const resetButton = document.querySelector<HTMLButtonElement>("[data-demo-reset]");
    expect(resetButton?.disabled).toBe(false);
    expect(document.querySelector("[data-demo-banner]")).toBeNull();
    expect(shell.prepareMock).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("demo-refresh"));
    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(2);
    });
    expect(shell.prepareMock).not.toHaveBeenCalled();
  });

  it("does nothing when the user cancels the demo reset confirmation", async () => {
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);

    history.replaceState(null, "", "/demo#/settings");
    localStorage.setItem("demo:notes-by-family", "floral");
    sessionStorage.setItem("demo:draft", "in-progress");

    const shell = await mountDemoShell({ initialAddedCount: 1 });
    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(1);
    });

    shell.showToast("Saved draft");
    expect(document.querySelector("[data-toast-title]")?.textContent).toBe("Saved draft");

    const resetButton = document.querySelector<HTMLButtonElement>("[data-demo-reset]");
    resetButton?.click();
    await shell.tick();

    expect(confirmSpy).toHaveBeenCalledWith("Reset the demo? This clears your changes and photos in this browser.");
    expect(shell.restartMock).not.toHaveBeenCalled();
    expect(shell.loadMock).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("demo:notes-by-family")).toBe("floral");
    expect(sessionStorage.getItem("demo:draft")).toBe("in-progress");
    expect(location.pathname).toBe("/demo");
    expect(location.hash).toBe("#/settings");
    expect(document.querySelector("[data-toast-title]")?.textContent).toBe("Saved draft");
  });

  it("restarts the demo, clears only demo storage keys, dismisses toasts, resets URL, and re-renders", async () => {
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmSpy);

    history.replaceState(null, "", "/demo#/settings");
    localStorage.setItem("demo:notes-by-family", "citrus");
    localStorage.setItem("app:unrelated", "keep-local");
    sessionStorage.setItem("demo:scroll", "240");
    sessionStorage.setItem("demo:filter", "washed");
    sessionStorage.setItem("other:session", "keep-session");

    let shell!: Awaited<ReturnType<typeof mountDemoShell>>;
    shell = await mountDemoShell({
      initialAddedCount: 2,
      onRestart: () => {
        shell.setAddedCount(0);
      },
    });

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(1);
      expect(document.querySelector("[data-demo-added-count]")?.textContent?.trim()).toBe("2 bags added");
    });

    shell.showToast("Unsaved notice");
    expect(document.querySelector("[data-toast-title]")?.textContent).toBe("Unsaved notice");

    const resetButton = document.querySelector<HTMLButtonElement>("[data-demo-reset]");
    resetButton?.click();

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(2);
      expect(document.querySelector("[data-demo-banner]")?.hasAttribute("data-has-added")).toBe(false);
    });

    expect(confirmSpy).toHaveBeenCalledWith("Reset the demo? This clears your changes and photos in this browser.");
    expect(shell.restartMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-toast-title]")).toBeNull();
    expect(localStorage.getItem("demo:notes-by-family")).toBeNull();
    expect(localStorage.getItem("app:unrelated")).toBe("keep-local");
    expect(sessionStorage.getItem("demo:scroll")).toBeNull();
    expect(sessionStorage.getItem("demo:filter")).toBeNull();
    expect(sessionStorage.getItem("other:session")).toBe("keep-session");
    expect(location.pathname).toBe("/demo");
    expect(location.hash).toBe("");
    expect(document.querySelector<HTMLElement>("[data-demo-privacy]")?.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>("[data-demo-added-count]")?.hidden).toBe(true);
    expect(document.querySelector<HTMLAnchorElement>("[data-demo-signup]")?.textContent).toBe("Create account");
  });

  it("cancels stale render results when overlapping load calls resolve out of order", async () => {
    const staleLoad = deferred<ReturnType<typeof settingsScreen>>();
    const freshLoad = deferred<ReturnType<typeof rewindUnavailableScreen>>();
    let callCount = 0;

    const shell = await mountDemoShell({
      loadImpl: () => {
        callCount += 1;
        if (callCount === 1) return Promise.resolve(queueScreen());
        if (callCount === 2) return staleLoad.promise;
        return freshLoad.promise;
      },
    });

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(1);
      expect(document.title).toBe("Queue / Off Roast demo");
    });

    // Trigger first (slow) navigation to Settings.
    history.replaceState(null, "", "/demo#/settings");
    dispatchHashChange();

    // Immediately trigger second (fast) navigation to Rewind before the first resolves.
    history.replaceState(null, "", "/demo#/rewind");
    dispatchHashChange();

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(3);
    });

    // Resolve the newer request first.
    freshLoad.resolve(rewindUnavailableScreen());
    await vi.waitFor(() => {
      expect(document.title).toBe("Rewind / Off Roast demo");
      expect(shell.screen.getByRole("heading", { name: "Off Roast Rewind" })).toBeTruthy();
    });

    // Resolve the stale Settings request afterwards; it must not overwrite screenData or document.title.
    staleLoad.resolve(settingsScreen());
    await Promise.resolve();
    await Promise.resolve();
    await shell.tick();

    expect(document.title).toBe("Rewind / Off Roast demo");
    expect(shell.screen.getByRole("heading", { name: "Off Roast Rewind" })).toBeTruthy();
    expect(shell.screen.queryByRole("heading", { name: "Settings" })).toBeNull();
  });

  it("guards hashchange and demo-refresh with canLeaveDemo when unsaved changes exist", async () => {
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);

    const shell = await mountDemoShell({
      loadImpl: async () => (location.hash === "#/settings" ? settingsScreen() : queueScreen()),
    });

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(1);
      expect(document.title).toBe("Queue / Off Roast demo");
    });

    const removeGuard = shell.guardUnsavedChanges(() => true);
    cleanups.push(removeGuard);

    // 1. Declining confirm on hashchange restores event.oldURL and skips render().
    const initialURL = `${location.origin}/demo#/`;
    history.replaceState(null, "", "/demo#/settings");
    dispatchHashChange({
      oldURL: initialURL,
      newURL: `${location.origin}/demo#/settings`,
    });
    await shell.tick();

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenLastCalledWith("Discard unsaved changes?");
    expect(location.href).toBe(initialURL);
    expect(location.hash).toBe("#/");
    expect(shell.loadMock).toHaveBeenCalledTimes(1);

    // 2. Accepting confirm on hashchange keeps the new URL and runs render().
    confirmSpy.mockReturnValueOnce(true);
    history.replaceState(null, "", "/demo#/settings");
    dispatchHashChange({
      oldURL: initialURL,
      newURL: `${location.origin}/demo#/settings`,
    });

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(2);
      expect(document.title).toBe("Settings / Off Roast demo");
    });
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(location.hash).toBe("#/settings");

    // 3. Declining confirm on demo-refresh skips render().
    confirmSpy.mockReturnValueOnce(false);
    window.dispatchEvent(new Event("demo-refresh"));
    await shell.tick();

    expect(confirmSpy).toHaveBeenCalledTimes(3);
    expect(confirmSpy).toHaveBeenLastCalledWith("Discard unsaved changes?");
    expect(shell.loadMock).toHaveBeenCalledTimes(2);

    // 4. Accepting confirm on demo-refresh runs render().
    confirmSpy.mockReturnValueOnce(true);
    window.dispatchEvent(new Event("demo-refresh"));

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(3);
    });
    expect(confirmSpy).toHaveBeenCalledTimes(4);
  });

  it("renders header [data-back] with returnTo fallback and marks Settings active on Order view", async () => {
    const orderScreen = () => ({
      path: "/orders/74",
      search: "?from=%2Fbags%2F36",
      hash: "",
      today: queueSnapshot.today,
      rewindOn: false,
      settings: { ...queueSnapshot.settings, price_tracking: true },
      page: {
        view: "Order" as const,
        data: {
          order: {
            id: 74,
            title: "Sey order",
            seller: "Sey",
            box: false,
            ordered_on: "2026-12-10",
            total_cents: 4000,
            items_cents: null,
            shipping_cents: 0,
            tax_cents: 0,
            discount_cents: 0,
            note: null,
            expected: 1,
            missing: 0,
            missing_cents: 0,
            split: "weight" as const,
            bags: [
              {
                id: 36,
                name: "Karimikui AA",
                roaster: "Sey",
                roaster_id: 1,
                amount_g: 250,
                roast_date: "2026-12-08",
                item_cents: null,
                order_id: 74,
                cost_cents: 4000,
                cost_per_100g_cents: 1600,
              },
            ],
            lines: [{ label: "Coffee", cents: 4000 }],
          },
          sellers: ["Sey"],
          unlinkedBags: [],
          returnTo: "/bags/36",
        },
      },
    });

    history.replaceState(null, "", "/demo#/orders/74?from=%2Fbags%2F36");
    const shell = await mountDemoShell({ loadImpl: async () => orderScreen() });

    await vi.waitFor(() => {
      expect(shell.loadMock).toHaveBeenCalledTimes(1);
      expect(document.title).toBe("Order / Off Roast demo");
    });

    const backLink = document.querySelector<HTMLAnchorElement>("a[data-back]");
    expect(backLink).not.toBeNull();
    expect(backLink?.getAttribute("href")).toBe("/demo#/bags/36");

    const desktopSettings = document.querySelector<HTMLAnchorElement>("[data-settings-link]");
    expect(desktopSettings?.getAttribute("aria-current")).toBe("page");

    const tabSettings = document.querySelector<HTMLAnchorElement>('nav[data-tabbar] a[href="/demo#/settings"]');
    expect(tabSettings?.getAttribute("aria-current")).toBe("page");
  });
});
