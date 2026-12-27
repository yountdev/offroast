import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initHistory, initHistoryPage, SEARCH_DELAY } from "../../src/scripts/history";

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

  it("does not navigate when a select filter changes", () => {
    mount();
    const select = document.querySelector("select")!;
    select.value = "open";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    vi.advanceTimersByTime(SEARCH_DELAY * 2);
    expect(go).not.toHaveBeenCalled();
  });

  it("navigates with selected filter parameters on explicit form submit", () => {
    mount();
    const form = document.querySelector("form")!;
    const select = document.querySelector("select")!;
    select.value = "open";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(go).not.toHaveBeenCalled();

    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(go).toHaveBeenCalledOnce();
    expect(go).toHaveBeenCalledWith("/all?state=open");
    expect(location.assign).toBe(go);
  });
});
