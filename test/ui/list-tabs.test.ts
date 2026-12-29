import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ListTabs from "../../src/components/settings/ListTabs.svelte";
import { LIST_PAGES, type ListKey } from "../../src/components/settings/pages";
import queueSnapshot from "../../src/demo/queue-snapshot.json";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";

describe("ListTabs", () => {
  afterEach(cleanup);

  test("renders Coffee lists tabs on one scrollable row with aria-current on the active tab", () => {
    render(ListTabs, { props: { list: "roasters" } });

    const nav = screen.getByRole("navigation", { name: "Coffee lists" });
    expect(nav.classList.contains("flex-nowrap")).toBe(true);
    expect(nav.classList.contains("overflow-x-auto")).toBe(true);
    expect(nav.classList.contains("flex-wrap")).toBe(false);

    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(Object.keys(LIST_PAGES).length);

    for (const [key, page] of Object.entries(LIST_PAGES) as [ListKey, (typeof LIST_PAGES)[ListKey]][]) {
      const link = screen.getByRole("link", { name: page.label });
      expect(link.getAttribute("href")).toBe(page.href);
      expect(link.getAttribute("aria-current")).toBe(key === "roasters" ? "page" : null);
      expect(link.classList.contains("min-h-11")).toBe(true);
      expect(link.classList.contains("shrink-0")).toBe(true);
      expect(link.classList.contains("whitespace-nowrap")).toBe(true);
      expect(link.classList.contains("-mb-px")).toBe(true);
    }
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
