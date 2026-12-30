import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ListTabs from "../../src/components/settings/ListTabs.svelte";
import { LIST_PAGES, type ListKey } from "../../src/components/settings/pages";
import queueSnapshot from "../../src/demo/queue-snapshot.json";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";

const FADE_LEFT_CLASS = "[mask-image:linear-gradient(to_right,transparent,#000_2rem)]";
const FADE_RIGHT_CLASS = "[mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)]";
const FADE_BOTH_CLASS = "[mask-image:linear-gradient(to_right,transparent,#000_2rem,#000_calc(100%-2rem),transparent)]";

function mockScrollMetrics(el: HTMLElement, metrics: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => metrics.scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => metrics.clientWidth });
  Object.defineProperty(el, "scrollLeft", {
    configurable: true,
    get: () => metrics.scrollLeft,
    set: (value: number) => {
      metrics.scrollLeft = value;
    },
  });
  return metrics;
}

describe("ListTabs", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("renders Coffee lists tabs on one scrollable row with aria-current on the active tab", () => {
    render(ListTabs, { props: { list: "roasters" } });

    const nav = screen.getByRole("navigation", { name: "Coffee lists" });
    expect(nav.classList.contains("flex-nowrap")).toBe(true);
    expect(nav.classList.contains("overflow-x-auto")).toBe(true);
    expect(nav.classList.contains("flex-wrap")).toBe(false);
    expect(nav.classList.contains("[scrollbar-width:none]")).toBe(true);

    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(Object.keys(LIST_PAGES).length);

    for (const [key, page] of Object.entries(LIST_PAGES) as [ListKey, (typeof LIST_PAGES)[ListKey]][]) {
      const link = screen.getByRole("link", { name: page.label });
      expect(link.getAttribute("href")).toBe(page.href);
      expect(link.getAttribute("aria-current")).toBe(key === "roasters" ? "page" : null);
      expect(link.classList.contains("min-h-11")).toBe(true);
      expect(link.classList.contains("shrink-0")).toBe(true);
      expect(link.classList.contains("whitespace-nowrap")).toBe(true);
    }
  });

  test("scrolls the active tab into view on mount for tasting_note and when switching tabs", async () => {
    const scrollIntoView = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });

    try {
      const { rerender } = render(ListTabs, { props: { list: "tasting_note" } });
      await tick();

      const tastingNotesLink = screen.getByRole("link", { name: LIST_PAGES.tasting_note.label });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenLastCalledWith({ inline: "nearest", block: "nearest" });
      expect(scrollIntoView.mock.instances[0]).toBe(tastingNotesLink);

      await rerender({ list: "origins" });
      await tick();

      const originsLink = screen.getByRole("link", { name: LIST_PAGES.origins.label });
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      expect(scrollIntoView).toHaveBeenLastCalledWith({ inline: "nearest", block: "nearest" });
      expect(scrollIntoView.mock.instances[1]).toBe(originsLink);
    } finally {
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });

  test("handles missing scrollIntoView gracefully", async () => {
    const original = HTMLElement.prototype.scrollIntoView;
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    try {
      render(ListTabs, { props: { list: "tasting_note" } });
      await tick();
      expect(screen.getByRole("link", { name: LIST_PAGES.tasting_note.label }).getAttribute("aria-current")).toBe(
        "page",
      );
    } finally {
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });

  test("toggles edge fade classes with scroll position, 1px tolerance, and resize", async () => {
    const callbacks: ResizeObserverCallback[] = [];
    const disconnect = vi.fn();

    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {
        disconnect();
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    const { unmount } = render(ListTabs, { props: { list: "roasters" } });
    const nav = screen.getByRole("navigation", { name: "Coffee lists" });

    // No overflow: no fade mask.
    const metrics = mockScrollMetrics(nav, { scrollWidth: 350, clientWidth: 350, scrollLeft: 0 });
    await fireEvent.scroll(nav);
    expect(nav.classList.contains(FADE_LEFT_CLASS)).toBe(false);
    expect(nav.classList.contains(FADE_RIGHT_CLASS)).toBe(false);
    expect(nav.classList.contains(FADE_BOTH_CLASS)).toBe(false);

    // Overflow on right only (start of scroll).
    metrics.scrollWidth = 420;
    metrics.scrollLeft = 0;
    callbacks[0]?.([], {} as ResizeObserver);
    await tick();
    expect(nav.classList.contains(FADE_RIGHT_CLASS)).toBe(true);
    expect(nav.classList.contains(FADE_LEFT_CLASS)).toBe(false);
    expect(nav.classList.contains(FADE_BOTH_CLASS)).toBe(false);

    // 1px tolerance on left edge: still right-only fade.
    metrics.scrollLeft = 1;
    await fireEvent.scroll(nav);
    expect(nav.classList.contains(FADE_RIGHT_CLASS)).toBe(true);
    expect(nav.classList.contains(FADE_BOTH_CLASS)).toBe(false);

    // Mid-scroll: both edges fade.
    metrics.scrollLeft = 35;
    await fireEvent.scroll(nav);
    expect(nav.classList.contains(FADE_BOTH_CLASS)).toBe(true);
    expect(nav.classList.contains(FADE_LEFT_CLASS)).toBe(false);
    expect(nav.classList.contains(FADE_RIGHT_CLASS)).toBe(false);

    // 1px tolerance at right end (420 - 350 - 69 = 1): left-only fade.
    metrics.scrollLeft = 69;
    await fireEvent.scroll(nav);
    expect(nav.classList.contains(FADE_LEFT_CLASS)).toBe(true);
    expect(nav.classList.contains(FADE_RIGHT_CLASS)).toBe(false);
    expect(nav.classList.contains(FADE_BOTH_CLASS)).toBe(false);

    // Viewport widens via window resize so tabs fit again: no fade mask.
    metrics.clientWidth = 420;
    metrics.scrollLeft = 0;
    window.dispatchEvent(new Event("resize"));
    await tick();
    expect(nav.classList.contains(FADE_LEFT_CLASS)).toBe(false);
    expect(nav.classList.contains(FADE_RIGHT_CLASS)).toBe(false);
    expect(nav.classList.contains(FADE_BOTH_CLASS)).toBe(false);

    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});

describe("Demo Roasters rest-window hint", () => {
  const mockSettingsScreen = (list: ListKey, restEnabled: boolean) => ({
    path: LIST_PAGES[list].href,
    search: "",
    hash: "",
    today: queueSnapshot.today,
    rewindOn: false,
    settings: queueSnapshot.settings,
    page: {
      view: "Settings" as const,
      list,
      options: { roasters: [], origins: [], tags: [] },
      rest: { ...DEFAULT_REST_CONFIG, enabled: restEnabled },
    },
  });

  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = "";
    const resetBtn = document.createElement("button");
    resetBtn.setAttribute("data-demo-reset", "");
    document.body.appendChild(resetBtn);
    history.replaceState(null, "", "/demo#/settings/roasters");
  });

  afterEach(async () => {
    const [{ cleanup: cleanupDynamic }, { dismissToasts }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/lib/toast"),
    ]);
    dismissToasts();
    cleanupDynamic();
    vi.doUnmock("../../src/demo/database");
    vi.doUnmock("../../src/demo/load");
    vi.doUnmock("../../src/demo/actions");
    vi.doUnmock("../../src/demo/preload");
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  async function renderDemoList(list: ListKey, restEnabled: boolean) {
    history.replaceState(null, "", `/demo#${LIST_PAGES[list].href}`);
    vi.doMock("../../src/demo/database", () => ({
      open: vi.fn().mockResolvedValue({ db: {}, seededToday: null, image: vi.fn(), restart: vi.fn() }),
      reset: vi.fn(),
    }));
    vi.doMock("../../src/demo/load", () => ({
      DEMO_LOADERS: [],
      load: vi.fn().mockResolvedValue(mockSettingsScreen(list, restEnabled)),
    }));
    vi.doMock("../../src/demo/actions", () => ({
      connect: vi.fn(),
      loadActionDefinitions: () => Promise.resolve(),
    }));
    vi.doMock("../../src/demo/preload", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../../src/demo/preload")>();
      return {
        ...actual,
        scheduleDemoPreload: vi.fn(() => () => {}),
      };
    });

    const [{ render: renderDynamic }, { default: Demo }] = await Promise.all([
      import("@testing-library/svelte"),
      import("../../src/demo/Demo.svelte"),
    ]);
    const result = renderDynamic(Demo);
    await vi.waitFor(() => {
      expect(result.container.querySelector(".settings-intro")).not.toBeNull();
    });
    return result;
  }

  test("shows the disabled rest-window hint with a /demo#/settings/rest link on Roasters when rest windows are off", async () => {
    const { container } = await renderDemoList("roasters", false);
    const intro = container.querySelector(".settings-intro");
    expect(intro?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      `${LIST_PAGES.roasters.intro} Turn on rest windows in Rest windows to set minimums.`,
    );
    const link = intro?.querySelector("a");
    expect(link?.textContent).toBe("Rest windows");
    expect(link?.getAttribute("href")).toBe("/demo#/settings/rest");
  });

  test("omits the disabled rest-window hint on Roasters when rest windows are enabled", async () => {
    const { container } = await renderDemoList("roasters", true);
    const intro = container.querySelector(".settings-intro");
    expect(intro?.textContent?.replace(/\s+/g, " ").trim()).toBe(LIST_PAGES.roasters.intro);
    expect(intro?.querySelector("a")).toBeNull();
  });

  test("omits the disabled rest-window hint on other Coffee lists", async () => {
    const { container } = await renderDemoList("origins", false);
    const intro = container.querySelector(".settings-intro");
    expect(intro?.textContent?.replace(/\s+/g, " ").trim()).toBe(LIST_PAGES.origins.intro);
    expect(intro?.querySelector("a")).toBeNull();
  });
});
