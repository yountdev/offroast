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

  it("toggles the More filters panel and submits immediately on desktop select change", () => {
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
      <dialog data-mobile-sheet-dialog open>
        <div id="history-filters" data-mobile-sheet data-filter-sheet>
          <select name="state"><option value=""></option><option value="open">Open</option></select>
          <button type="button" data-more-filters aria-expanded="false" aria-controls="history-more-filters"><span data-more-filters-label>More filters</span></button>
          <div id="history-more-filters" data-more-panel hidden></div>
        </div>
      </dialog>
    </form>`;
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    );
    const sheet = document.querySelector<HTMLElement>("[data-filter-sheet]")!;
    const dialog = sheet.closest("dialog")!;
    const closeSpy = vi.spyOn(dialog, "close");

    const stop = initHistory(go);
    const moreBtn = document.querySelector<HTMLButtonElement>("[data-more-filters]")!;
    const morePanel = document.querySelector<HTMLElement>("[data-more-panel]")!;

    moreBtn.click();
    expect(moreBtn.getAttribute("aria-expanded")).toBe("true");
    expect(morePanel.hidden).toBe(false);

    moreBtn.click();
    expect(moreBtn.getAttribute("aria-expanded")).toBe("false");
    expect(morePanel.hidden).toBe(true);

    const select = document.querySelector("select")!;
    select.value = "open";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(closeSpy).toHaveBeenCalledWith("navigate");
    expect(go).toHaveBeenCalledWith("/all?state=open", { history: "push" });
    stop();
  });

  it("keeps the mobile filter sheet open across multiple select changes until Apply filters is submitted", () => {
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
      <dialog data-mobile-sheet-dialog open>
        <div id="history-filters" data-mobile-sheet data-filter-sheet>
          <select name="state" class="text-muted"><option value=""></option><option value="sealed">Sealed</option></select>
          <select name="roaster" class="text-muted"><option value=""></option><option value="1">Sey</option></select>
          <button type="button" data-more-filters aria-expanded="false" aria-controls="history-more-filters"><span data-more-filters-label>More filters</span></button>
          <div id="history-more-filters" data-more-panel hidden>
            <select name="caffeine" class="text-muted"><option value=""></option><option value="decaf">Decaf</option></select>
          </div>
          <a data-clear-filters class="hidden" href="/all">Clear</a>
          <button type="submit" data-apply-filters>Apply filters</button>
        </div>
      </dialog>
    </form>`;
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    );
    const form = document.querySelector<HTMLFormElement>("form")!;
    const sheet = document.querySelector<HTMLElement>("[data-filter-sheet]")!;
    const dialog = sheet.closest("dialog")!;
    const closeSpy = vi.spyOn(dialog, "close");

    const stop = initHistory(go);
    const stateSelect = form.querySelector("select[name='state']") as unknown as HTMLSelectElement;
    const roasterSelect = form.querySelector("select[name='roaster']") as unknown as HTMLSelectElement;
    const caffeineSelect = form.querySelector("select[name='caffeine']") as unknown as HTMLSelectElement;
    const moreLabel = form.querySelector<HTMLElement>("[data-more-filters-label]")!;
    const clearLink = form.querySelector<HTMLAnchorElement>("[data-clear-filters]")!;

    stateSelect.value = "sealed";
    stateSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(go).not.toHaveBeenCalled();
    expect(closeSpy).not.toHaveBeenCalled();
    expect(stateSelect.classList.contains("border-ink")).toBe(true);
    expect(clearLink.classList.contains("hidden")).toBe(false);

    roasterSelect.value = "1";
    roasterSelect.dispatchEvent(new Event("change", { bubbles: true }));
    caffeineSelect.value = "decaf";
    caffeineSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(go).not.toHaveBeenCalled();
    expect(closeSpy).not.toHaveBeenCalled();
    expect(moreLabel.textContent).toBe("More filters (1)");

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(closeSpy).toHaveBeenCalledWith("navigate");
    expect(go).toHaveBeenCalledOnce();
    expect(go).toHaveBeenCalledWith("/all?state=sealed&roaster=1&caffeine=decaf", { history: "push" });
    stop();
  });

  it("restores staged mobile select values when the filter sheet is dismissed without applying", () => {
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
      <dialog data-mobile-sheet-dialog open>
        <div id="history-filters" data-mobile-sheet data-filter-sheet>
          <select name="state" class="text-muted"><option value=""></option><option value="sealed">Sealed</option></select>
          <a data-clear-filters class="hidden" href="/all">Clear</a>
        </div>
      </dialog>
    </form>`;
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    );
    const sheet = document.querySelector<HTMLElement>("[data-filter-sheet]")!;
    const stop = initHistory(go);
    const stateSelect = sheet.querySelector("select[name='state']") as unknown as HTMLSelectElement;
    const clearLink = sheet.querySelector<HTMLAnchorElement>("[data-clear-filters]")!;

    stateSelect.value = "sealed";
    stateSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(stateSelect.value).toBe("sealed");
    expect(clearLink.classList.contains("hidden")).toBe(false);

    sheet.dispatchEvent(new Event("close"));

    expect(stateSelect.value).toBe("");
    expect(clearLink.classList.contains("hidden")).toBe(true);
    expect(go).not.toHaveBeenCalled();
    stop();
  });

  it("closes a wrapped dialog[data-mobile-sheet-dialog] when applying filters from a div sheet", () => {
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
      <dialog data-mobile-sheet-dialog open>
        <div id="history-filters" data-mobile-sheet data-filter-sheet>
          <select name="state" class="text-muted"><option value=""></option><option value="sealed">Sealed</option></select>
          <button type="submit" data-apply-filters>Apply filters</button>
        </div>
      </dialog>
    </form>`;
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    );
    const form = document.querySelector<HTMLFormElement>("form")!;
    const dialog = document.querySelector<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]")!;
    const sheet = document.querySelector<HTMLElement>("[data-filter-sheet]")!;
    const closeSpy = vi.spyOn(dialog, "close").mockImplementation(() => {
      dialog.open = false;
      sheet.dispatchEvent(new Event("close"));
    });

    const stop = initHistory(go);
    const stateSelect = form.querySelector("select[name='state']") as unknown as HTMLSelectElement;
    stateSelect.value = "sealed";
    stateSelect.dispatchEvent(new Event("change", { bubbles: true }));

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(closeSpy).toHaveBeenCalledWith("navigate");
    expect(stateSelect.value).toBe("sealed");
    expect(go).toHaveBeenCalledWith("/all?state=sealed", { history: "push" });
    stop();
  });

  it("swaps history results in place while typing without replacing the focused search input", async () => {
    document.body.innerHTML = `<span data-history-count>10 bags</span>
      <form data-autosubmit>
        <input type="search" name="q" />
        <span data-clear-all-slot></span>
      </form>
      <span role="status" aria-live="polite" aria-atomic="true" class="sr-only" data-history-status></span>
      <div data-history-results data-history-summary="10 bags"><p>All bags</p></div>`;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      redirected: false,
      text: async () =>
        `<span data-history-count>2 of 10 bags</span>
         <span data-clear-all-slot><a href="/all">Clear</a></span>
         <div data-history-results data-history-summary="2 of 10 bags"><p>Filtered bags</p></div>`,
    });
    vi.stubGlobal("fetch", fetchMock);
    const replaceState = vi.spyOn(history, "replaceState").mockImplementation(() => {});

    const status = document.querySelector<HTMLElement>("[data-history-status]")!;
    const stop = initHistory(go);
    const input = document.querySelector<HTMLInputElement>("input[type='search']")!;
    input.focus();
    input.value = "eth";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
    vi.advanceTimersToNextFrame();

    expect(go).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(document.querySelector("input[type='search']")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(document.querySelector("[data-history-count]")?.textContent).toBe("2 of 10 bags");
    expect(document.querySelector("[data-history-results]")?.textContent).toBe("Filtered bags");
    expect(document.querySelector("[data-history-status]")).toBe(status);
    expect(status.textContent).toBe("2 of 10 bags");
    expect(replaceState).toHaveBeenCalledWith(history.state, "", "/all?q=eth");
    replaceState.mockRestore();
    stop();
  });

  it("announces filtered counts, zero-match states, cleared searches, and repeated identical counts in the persistent status region", async () => {
    document.body.innerHTML = `<span data-history-count>10 bags</span>
      <form data-autosubmit>
        <input type="search" name="q" />
        <span data-clear-all-slot></span>
      </form>
      <span role="status" aria-live="polite" aria-atomic="true" class="sr-only" data-history-status></span>
      <div data-history-results data-history-summary="10 bags"><p>All bags</p></div>`;

    const responses = [
      `<span data-history-count>2 of 10 bags</span>
       <span data-clear-all-slot><a href="/all">Clear</a></span>
       <div data-history-results data-history-summary="2 of 10 bags"><p>Two bags</p></div>`,
      `<span data-history-count>2 of 10 bags</span>
       <span data-clear-all-slot><a href="/all">Clear</a></span>
       <div data-history-results data-history-summary="2 of 10 bags"><p>Still two bags</p></div>`,
      `<span data-history-count>0 of 10 bags</span>
       <span data-clear-all-slot><a href="/all">Clear</a></span>
       <div data-history-results data-history-summary="No bags match these filters."><p>No bags match these filters.</p></div>`,
      `<span data-history-count>0 of 10 bags</span>
       <span data-clear-all-slot><a href="/all">Clear</a></span>
       <div data-history-results data-history-summary="No bags match these filters."><p>No bags match these filters.</p></div>`,
      `<span data-history-count>10 bags</span>
       <span data-clear-all-slot></span>
       <div data-history-results data-history-summary="10 bags"><p>All bags</p></div>`,
    ];
    let call = 0;
    const fetchMock = vi.fn().mockImplementation(async () => ({
      ok: true,
      redirected: false,
      text: async () => responses[call++]!,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const replaceState = vi.spyOn(history, "replaceState").mockImplementation(() => {});

    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const caf = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const status = document.querySelector<HTMLElement>("[data-history-status]")!;
    const stop = initHistory(go);
    const input = document.querySelector<HTMLInputElement>("input[type='search']")!;
    input.focus();

    const flushFrame = () => {
      const cb = frames.shift();
      expect(cb).toBeDefined();
      cb!(16);
    };

    // 1. Filtered count
    input.value = "eth";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
    expect(status.textContent).toBe("");
    flushFrame();
    expect(document.querySelector("[data-history-status]")).toBe(status);
    expect(status.textContent).toBe("2 of 10 bags");

    // 2. Repeated identical count clears and re-announces on next animation frame
    input.value = "ethi";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
    expect(status.textContent).toBe("");
    flushFrame();
    expect(document.querySelector("[data-history-status]")).toBe(status);
    expect(status.textContent).toBe("2 of 10 bags");

    // 3. Zero-match state
    input.value = "zzzz";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
    expect(status.textContent).toBe("");
    flushFrame();
    expect(status.textContent).toBe("No bags match these filters.");

    // 4. Repeated zero-match state clears and re-announces on next animation frame
    input.value = "zzzzz";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
    expect(status.textContent).toBe("");
    flushFrame();
    expect(status.textContent).toBe("No bags match these filters.");

    // 5. Clearing search while focused announces restored total count
    input.value = "";
    input.dispatchEvent(new Event("search", { bubbles: true }));
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(5);
    });
    await Promise.resolve();
    expect(status.textContent).toBe("");
    flushFrame();
    expect(document.querySelector("[data-history-status]")).toBe(status);
    expect(status.textContent).toBe("10 bags");

    raf.mockRestore();
    caf.mockRestore();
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

  it("auto-closes the mobile filter sheet when the viewport resizes to desktop width", () => {
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
      <dialog data-mobile-sheet-dialog open>
        <div id="history-filters" data-mobile-sheet data-filter-sheet>
          <select name="state"><option value=""></option><option value="open">Open</option></select>
        </div>
      </dialog>
    </form>`;
    const mql = new EventTarget() as MediaQueryList;
    Object.defineProperty(mql, "matches", { value: false, configurable: true });
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue(mql));

    const sheet = document.querySelector<HTMLElement>("[data-filter-sheet]")!;
    const dialog = sheet.closest("dialog")!;
    const closeSpy = vi.spyOn(dialog, "close");

    const stop = initHistory(go);

    const stillMobile = Object.assign(new Event("change"), { matches: false });
    mql.dispatchEvent(stillMobile);
    expect(closeSpy).not.toHaveBeenCalled();

    const toDesktop = Object.assign(new Event("change"), { matches: true });
    mql.dispatchEvent(toDesktop);
    expect(closeSpy).toHaveBeenCalledOnce();
    expect(closeSpy).toHaveBeenCalledWith("navigate");

    closeSpy.mockClear();
    stop();
    mql.dispatchEvent(Object.assign(new Event("change"), { matches: true }));
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it("closes the filter sheet on regular link clicks and handles data-clear-filters with and without committed filters", () => {
    // 1. No committed filters: non-link click is ignored, regular link closes sheet,
    // and data-clear-filters prevents navigation, restores staged selects, and closes the sheet.
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
      <dialog data-mobile-sheet-dialog open>
        <div id="history-filters" data-mobile-sheet data-filter-sheet>
          <p data-sheet-note>Filter options</p>
          <select name="state" class="text-muted"><option value=""></option><option value="sealed">Sealed</option></select>
          <a data-sheet-help href="/help/history">Help</a>
          <a data-clear-filters class="hidden" href="/all">Clear</a>
        </div>
      </dialog>
    </form>`;
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    );
    const sheet = document.querySelector<HTMLElement>("[data-filter-sheet]")!;
    const dialog = sheet.closest("dialog")!;
    const closeSpy = vi.spyOn(dialog, "close");
    const stop = initHistory(go);

    const note = sheet.querySelector<HTMLElement>("[data-sheet-note]")!;
    note.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(closeSpy).not.toHaveBeenCalled();

    const helpLink = sheet.querySelector<HTMLAnchorElement>("[data-sheet-help]")!;
    const helpClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    helpLink.dispatchEvent(helpClick);
    expect(helpClick.defaultPrevented).toBe(false);
    expect(closeSpy).toHaveBeenCalledOnce();
    expect(closeSpy).toHaveBeenCalledWith("navigate");

    // Re-open the sheet, stage a filter without committing, then click data-clear-filters.
    dialog.open = true;
    closeSpy.mockClear();
    const stateSelect = sheet.querySelector("select[name='state']") as unknown as HTMLSelectElement;
    const clearLink = sheet.querySelector<HTMLAnchorElement>("[data-clear-filters]")!;
    stateSelect.value = "sealed";
    stateSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(clearLink.classList.contains("hidden")).toBe(false);

    const clearStagedClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    clearLink.dispatchEvent(clearStagedClick);
    expect(clearStagedClick.defaultPrevented).toBe(true);
    expect(stateSelect.value).toBe("");
    expect(clearLink.classList.contains("hidden")).toBe(true);
    expect(closeSpy).toHaveBeenCalledOnce();
    expect(closeSpy).toHaveBeenCalledWith("navigate");
    stop();

    // 2. With a committed filter: data-clear-filters allows navigation, sets applying=true, and closes the sheet.
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
      <dialog data-mobile-sheet-dialog open>
        <div id="history-filters" data-mobile-sheet data-filter-sheet>
          <select name="state"><option value=""></option><option value="sealed" selected>Sealed</option></select>
          <a data-clear-filters href="/all">Clear</a>
        </div>
      </dialog>
    </form>`;
    const committedSheet = document.querySelector<HTMLElement>("[data-filter-sheet]")!;
    const committedDialog = committedSheet.closest("dialog")!;
    const committedCloseSpy = vi.spyOn(committedDialog, "close");
    const stopCommitted = initHistory(go);
    const committedSelect = committedSheet.querySelector("select[name='state']") as unknown as HTMLSelectElement;
    const committedClear = committedSheet.querySelector<HTMLAnchorElement>("[data-clear-filters]")!;

    // Stage a different value before clicking Clear; applying=true must prevent close from restoring initial value.
    committedSelect.value = "";
    const clearCommittedClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    committedClear.dispatchEvent(clearCommittedClick);
    expect(clearCommittedClick.defaultPrevented).toBe(false);
    expect(committedCloseSpy).toHaveBeenCalledOnce();
    expect(committedCloseSpy).toHaveBeenCalledWith("navigate");
    expect(committedSelect.value).toBe("");
    stopCommitted();
  });

  it.each([
    ["non-OK response", () => Promise.resolve({ ok: false, status: 500, redirected: false, text: async () => "" })],
    ["redirected response", () => Promise.resolve({ ok: true, status: 200, redirected: true, text: async () => "" })],
    [
      "missing [data-history-results] container",
      () =>
        Promise.resolve({
          ok: true,
          status: 200,
          redirected: false,
          text: async () => "<main><p>Unexpected page</p></main>",
        }),
    ],
    ["network error", () => Promise.reject(new TypeError("Failed to fetch"))],
  ] as const)("falls back to full navigation with saved search focus on liveSwap %s", async (_, makeFetch) => {
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
    </form>
    <div data-history-results><p>All bags</p></div>`;
    vi.stubGlobal("fetch", vi.fn().mockImplementation(makeFetch));

    const stop = initHistory(go);
    const input = document.querySelector<HTMLInputElement>("input[type='search']")!;
    input.focus();
    input.value = "eth";
    input.setSelectionRange(3, 3);
    input.dispatchEvent(new Event("input", { bubbles: true }));

    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);

    expect(go).toHaveBeenCalledOnce();
    expect(go).toHaveBeenCalledWith("/all?q=eth", { history: "replace" });
    const saved = JSON.parse(sessionStorage.getItem("history:search-focus") ?? "null");
    expect(saved).toMatchObject({ sent: "eth", value: "eth", start: 3, end: 3 });
    stop();
  });

  it("does not fall back to full navigation when liveSwap fetch rejects with AbortError", async () => {
    document.body.innerHTML = `<form data-autosubmit>
      <input type="search" name="q" />
    </form>
    <div data-history-results><p>All bags</p></div>`;
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError")));

    const stop = initHistory(go);
    const input = document.querySelector<HTMLInputElement>("input[type='search']")!;
    input.focus();
    input.value = "eth";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    await vi.advanceTimersByTimeAsync(SEARCH_DELAY);

    expect(go).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("history:search-focus")).toBeNull();
    stop();
  });
});

describe("History mobile filter button", () => {
  afterEach(cleanup);

  const renderHistory = (search = "", overrides: { totalCount?: number; filteredCount?: number } = {}) => {
    const data = {
      bags: [],
      totalCount: overrides.totalCount ?? 0,
      filteredCount: overrides.filteredCount ?? 0,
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

  it("renders a persistent, initially empty status region outside results and exposes derived summary text", () => {
    renderHistory("", { totalCount: 0, filteredCount: 0 });
    const status = document.querySelector<HTMLElement>("[data-history-status]");
    const results = document.querySelector<HTMLElement>("[data-history-results]");
    expect(status).not.toBeNull();
    expect(status!.getAttribute("role")).toBe("status");
    expect(status!.getAttribute("aria-live")).toBe("polite");
    expect(status!.getAttribute("aria-atomic")).toBe("true");
    expect(status!.classList.contains("sr-only")).toBe(true);
    expect(status!.textContent).toBe("");
    expect(results?.contains(status)).toBe(false);
    expect(results?.getAttribute("data-history-summary")).toBe("0 bags");

    cleanup();
    renderHistory("?q=eth", { totalCount: 10, filteredCount: 2 });
    expect(document.querySelector("[data-history-status]")?.textContent).toBe("");
    expect(document.querySelector("[data-history-results]")?.getAttribute("data-history-summary")).toBe("2 of 10 bags");

    cleanup();
    renderHistory("?q=zzz", { totalCount: 10, filteredCount: 0 });
    expect(document.querySelector("[data-history-status]")?.textContent).toBe("");
    expect(document.querySelector("[data-history-results]")?.getAttribute("data-history-summary")).toBe(
      "No bags match these filters.",
    );
  });

  it("renders a filter icon button targeting the filter sheet without counting search text", () => {
    renderHistory("?q=sey");
    const button = screen.getByRole("button", { name: "Filters" });
    expect(button.getAttribute("data-sheet-trigger")).toBe("history-filters");
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.getAttribute("aria-controls")).toBe("history-filters");
    expect(button.textContent?.trim()).toBe("");
    const sheet = document.getElementById("history-filters");
    expect(sheet?.tagName).toBe("DIV");
    expect(sheet?.hasAttribute("data-mobile-sheet")).toBe(true);
    expect(sheet?.getAttribute("role")).toBeNull();
    expect(sheet?.getAttribute("data-sheet-labelledby")).toBe("history-filters-title");
    expect(sheet?.getAttribute("aria-labelledby")).toBeNull();
  });

  it("shows the active filter count across primary and secondary filters and preserves q when clearing filters", () => {
    renderHistory("?q=washed&roaster=1&caffeine=decaf");
    const button = screen.getByRole("button", { name: "Filters (2 active)" });
    expect(button.textContent?.trim()).toBe("2");
    const sheet = document.getElementById("history-filters")!;
    const clearInSheet = sheet.querySelector<HTMLAnchorElement>("a[data-clear-filters]");
    expect(clearInSheet?.getAttribute("href")).toBe("/all?q=washed");
  });

  it("collapses More filters by default and expands automatically when a secondary filter is active", () => {
    renderHistory("?state=sealed");
    const moreBtn = document.querySelector<HTMLButtonElement>("[data-more-filters]")!;
    const morePanel = document.querySelector<HTMLElement>("[data-more-panel]")!;
    expect(moreBtn.getAttribute("aria-expanded")).toBe("false");
    expect(morePanel.hidden).toBe(true);
    expect(document.querySelector<HTMLButtonElement>("[data-apply-filters]")?.textContent?.trim()).toBe(
      "Apply filters",
    );

    cleanup();
    renderHistory("?caffeine=decaf");
    const expandedBtn = document.querySelector<HTMLButtonElement>("[data-more-filters]")!;
    const expandedPanel = document.querySelector<HTMLElement>("[data-more-panel]")!;
    expect(expandedBtn.getAttribute("aria-expanded")).toBe("true");
    expect(expandedPanel.hidden).toBe(false);
    expect(expandedBtn.textContent?.trim()).toBe("More filters (1)");
  });

  it("renders removable mobile active filter chips and a Clear link preserving q", () => {
    renderHistory("?q=eth");
    const emptyRow = document.querySelector<HTMLElement>("[data-active-filters]")!;
    expect(emptyRow.classList.contains("hidden")).toBe(true);

    cleanup();
    renderHistory("?q=eth&state=sealed&roaster=1&page=2");
    const chipRow = document.querySelector<HTMLElement>("[data-active-filters]")!;
    expect(chipRow.classList.contains("hidden")).toBe(false);
    expect(chipRow.textContent).toContain("State: Sealed");
    expect(chipRow.textContent).toContain("Roaster: Sey");

    const removeState = chipRow.querySelector<HTMLAnchorElement>("[data-remove-filter='state']")!;
    expect(removeState.getAttribute("aria-label")).toBe("Remove State: Sealed filter");
    expect(removeState.getAttribute("href")).toBe("/all?q=eth&roaster=1");

    const removeRoaster = chipRow.querySelector<HTMLAnchorElement>("[data-remove-filter='roaster']")!;
    expect(removeRoaster.getAttribute("aria-label")).toBe("Remove Roaster: Sey filter");
    expect(removeRoaster.getAttribute("href")).toBe("/all?q=eth&state=sealed");

    const clearChips = chipRow.querySelector<HTMLAnchorElement>("[data-clear-active-filters]")!;
    expect(clearChips.getAttribute("href")).toBe("/all?q=eth");
  });
});
