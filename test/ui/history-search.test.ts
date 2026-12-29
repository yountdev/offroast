import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initHistory, initHistoryPage, SEARCH_DELAY } from "../../src/scripts/history";
import History from "../../src/views/History.svelte";

const FORM = `<form data-autosubmit>
  <input type="search" name="q" />
  <select name="state"><option value=""></option><option value="open">Open</option></select>
</form>`;

describe("History search", () => {
  let go: ReturnType<typeof vi.fn<(href: string) => void>>;
  beforeEach(() => {
    vi.useFakeTimers();
    go = vi.fn();
    vi.stubGlobal("location", { pathname: "/all", search: "", hash: "", replace: go, assign: go });
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  const mount = (search = "") => {
    (location as { search: string }).search = search;
    document.body.innerHTML = FORM;
    const stop = initHistory();
    return Object.assign(document.querySelector<HTMLInputElement>("input")!, { stop });
  };

  it("cancels the old search and binds the new form after an Astro swap", () => {
    for (const value of ["old", "new"]) {
      document.body.innerHTML = FORM;
      initHistoryPage(go);
      const input = document.querySelector("input")!;
      input.value = value;
      input.dispatchEvent(new Event("input"));
      if (value === "old") document.dispatchEvent(new Event("astro:before-swap"));
    }
    vi.advanceTimersByTime(SEARCH_DELAY);
    expect(go).toHaveBeenCalledTimes(1);
    expect(go.mock.calls[0][0]).toContain("q=new");
    document.dispatchEvent(new Event("astro:before-swap"));
  });

  it("submits after typing pauses, replacing the history entry", () => {
    const input = mount();
    input.focus();
    input.value = "eth";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(SEARCH_DELAY - 1);
    expect(go).not.toHaveBeenCalled();
    input.value = "ethi";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(SEARCH_DELAY);
    expect(go).toHaveBeenCalledOnce();
    expect(go).toHaveBeenCalledWith("/all?q=ethi");
    expect(location.replace).toBe(go);
  });

  it("restores focus, caret and typed-ahead text after the reload", () => {
    const first = mount();
    first.focus();
    first.value = "eth";
    first.setSelectionRange(3, 3);
    first.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(SEARCH_DELAY);
    first.value = "ethio";
    first.setSelectionRange(5, 5);
    first.dispatchEvent(new Event("input", { bubbles: true }));
    go.mockClear();

    const input = mount("?q=eth");
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("ethio");
    expect(input.selectionStart).toBe(5);
    vi.advanceTimersByTime(SEARCH_DELAY);
    expect(go).toHaveBeenCalledWith("/all?q=ethio");
  });

  it("does not steal focus when the page came from another filter", () => {
    sessionStorage.setItem("history:search-focus", JSON.stringify({ sent: "eth", value: "eth", start: 3, end: 3 }));
    const input = mount("?state=open");
    expect(document.activeElement).not.toBe(input);
    expect(sessionStorage.length).toBe(0);
  });

  it("cancels a pending debounced search on cleanup", () => {
    const input = mount();
    input.focus();
    input.value = "eth";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.stop();
    vi.advanceTimersByTime(SEARCH_DELAY * 2);
    expect(go).not.toHaveBeenCalled();
  });

  it("drops the page parameter when a filter dropdown or search query changes", () => {
    mount("?state=open&page=3");
    const select = document.querySelector("select")!;
    select.value = "open";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(go).toHaveBeenCalledWith("/all?state=open");

    go.mockClear();
    const input2 = mount("?q=eth&page=2");
    input2.focus();
    input2.value = "ethi";
    input2.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(SEARCH_DELAY);
    expect(go).toHaveBeenCalledWith("/all?q=ethi");
  });

  it("toggles the More filters panel and closes an open filter sheet on select change", () => {
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
      <dialog id="history-filters" open data-filter-sheet>
        <select name="state"><option value=""></option><option value="open">Open</option></select>
        <button type="button" data-more-filters aria-expanded="false" aria-controls="history-more-filters">More filters</button>
        <div id="history-more-filters" data-more-panel class="sm:hidden"></div>
      </dialog>
    </form>`;
    const sheet = document.querySelector<HTMLDialogElement>("[data-filter-sheet]")!;
    const closeSpy = vi.spyOn(sheet, "close");

    const stop = initHistory(go);
    const moreBtn = document.querySelector<HTMLButtonElement>("[data-more-filters]")!;
    const morePanel = document.querySelector<HTMLElement>("[data-more-panel]")!;

    moreBtn.click();
    expect(moreBtn.getAttribute("aria-expanded")).toBe("true");
    expect(morePanel.classList.contains("sm:hidden")).toBe(false);

    moreBtn.click();
    expect(moreBtn.getAttribute("aria-expanded")).toBe("false");
    expect(morePanel.classList.contains("sm:hidden")).toBe(true);

    const select = document.querySelector("select")!;
    select.value = "open";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(closeSpy).toHaveBeenCalledWith("navigate");
    expect(go).toHaveBeenCalledWith("/all?state=open", { history: "push" });
    stop();
  });

  it("swaps history results in place while typing without replacing the focused search input", async () => {
    document.body.innerHTML = `<span data-history-count>10 bags</span>
      <form data-autosubmit>
        <input type="search" name="q" />
        <span data-clear-all-slot></span>
      </form>
      <div data-history-results><p>All bags</p></div>`;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      redirected: false,
      text: async () =>
        `<span data-history-count>2 of 10 bags</span>
         <span data-clear-all-slot><a href="/all">Clear</a></span>
         <div data-history-results><p>Filtered bags</p></div>`,
    });
    vi.stubGlobal("fetch", fetchMock);
    const replaceState = vi.spyOn(history, "replaceState").mockImplementation(() => {});

    const stop = initHistory(go);
    const input = document.querySelector<HTMLInputElement>("input[type='search']")!;
    input.focus();
    input.value = "eth";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);

    expect(go).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(document.querySelector("input[type='search']")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(document.querySelector("[data-history-count]")?.textContent).toBe("2 of 10 bags");
    expect(document.querySelector("[data-history-results]")?.textContent).toBe("Filtered bags");
    expect(replaceState).toHaveBeenCalledWith(history.state, "", "/all?q=eth");
    replaceState.mockRestore();
    stop();
  });

  it("aborts an in-flight liveSwap when the user clears back to currentSearch or changes a select filter", async () => {
    document.body.innerHTML = `<span data-history-count>10 bags</span>
      <form data-autosubmit>
        <input type="search" name="q" />
        <select name="state"><option value=""></option><option value="open">Open</option></select>
        <a data-clear-filters href="/all?q=old">Clear</a>
      </form>
      <div data-history-results><p>All bags</p></div>`;
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise(() => {});
    });
    vi.stubGlobal("fetch", fetchMock);

    const stop = initHistory(go);
    const input = document.querySelector<HTMLInputElement>("input[type='search']")!;
    input.focus();
    input.value = "eth";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(signal?.aborted).toBe(false);

    // Clearing back to "" matches currentSearch and must still abort the stale fetch.
    input.value = "";
    input.dispatchEvent(new Event("search", { bubbles: true }));
    expect(signal?.aborted).toBe(true);

    // Changing a select filter while a liveSwap is in flight aborts it before navigating.
    input.value = "eth";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
    expect(signal?.aborted).toBe(false);
    const select = document.querySelector("select")!;
    select.value = "open";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(signal?.aborted).toBe(true);
    expect(go).toHaveBeenCalledWith("/all?q=eth&state=open", { history: "push" });
    stop();
  });
});

describe("History mobile filter button", () => {
  afterEach(cleanup);

  const renderHistory = (search = "") => {
    const data = {
      bags: [],
      totalCount: 0,
      filteredCount: 0,
      totalGrams: 0,
      gramsOnHand: 0,
      firstRoast: null,
      page: 1,
      pageSize: 50,
      totalPages: 1,
      options: {
        roasters: [{ id: 1, name: "Sey" }],
        origins: [{ id: 2, name: "Ethiopia" }],
        tags: [],
        regions: [],
        producers: [],
      },
      settings: {
        weekly_grams: 200,
        rest_window_enabled: true,
        rest_min_days: 18,
        rest_max_days: 42,
        up_next_enabled: true,
        show_roast_level: false,
        agtron_enabled: false,
        coffee_name_enabled: false,
        price_tracking: false,
        currency: "USD",
      },
      inNotes: new Set<number>(),
    };
    render(History, { props: { data, search } as never });
  };

  it("renders a filter icon button targeting the filter sheet without counting search text", () => {
    renderHistory("?q=sey");
    const button = screen.getByRole("button", { name: "Filters" });
    expect(button.getAttribute("data-sheet-trigger")).toBe("history-filters");
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.getAttribute("aria-controls")).toBe("history-filters");
    expect(button.textContent?.trim()).toBe("");
    const sheet = document.getElementById("history-filters");
    expect(sheet?.tagName).toBe("DIALOG");
    expect(sheet?.hasAttribute("data-mobile-sheet")).toBe(true);
    expect(sheet?.getAttribute("aria-labelledby")).toBe("history-filters-title");
  });

  it("shows the active filter count across primary and secondary filters and preserves q when clearing filters", () => {
    renderHistory("?q=washed&roaster=1&caffeine=decaf");
    const button = screen.getByRole("button", { name: "Filters (2 active)" });
    expect(button.textContent?.trim()).toBe("2");
    const sheet = document.getElementById("history-filters")!;
    const clearInSheet = sheet.querySelector<HTMLAnchorElement>("a[href*='/all']");
    expect(clearInSheet?.getAttribute("href")).toBe("/all?q=washed");
  });
});
