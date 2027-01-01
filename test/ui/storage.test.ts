import { afterEach, describe, expect, it, vi } from "vitest";
import { markInAppNav } from "../../src/lib/client";
import { safeGetItem, safeGetJson, safeRemoveByPrefix, safeRemoveItem, safeSetItem } from "../../src/lib/storage";
import { initAppNav } from "../../src/scripts/app-nav";
import { initBoard } from "../../src/scripts/board";
import { initHistory, SEARCH_DELAY } from "../../src/scripts/history";

function stubThrowingSessionStorage() {
  const securityError = () => new DOMException("The operation is insecure.", "SecurityError");
  const throwingStorage = {
    get length() {
      throw securityError();
    },
    clear() {
      throw securityError();
    },
    getItem() {
      throw securityError();
    },
    key() {
      throw securityError();
    },
    removeItem() {
      throw securityError();
    },
    setItem() {
      throw securityError();
    },
  } as unknown as Storage;
  vi.stubGlobal("sessionStorage", throwingStorage);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  try {
    sessionStorage.clear();
    localStorage.clear();
  } catch {}
});

describe("src/lib/storage.ts", () => {
  it("reads, writes, parses JSON, and removes items in sessionStorage and localStorage", () => {
    expect(safeSetItem("k1", "v1")).toBe(true);
    expect(safeGetItem("k1")).toBe("v1");
    expect(safeRemoveItem("k1")).toBe(true);
    expect(safeGetItem("k1")).toBeNull();

    expect(safeSetItem("k2", JSON.stringify({ count: 3 }), "local")).toBe(true);
    expect(safeGetJson<{ count: number }>("k2", "local")).toEqual({ count: 3 });
    expect(safeRemoveItem("k2", "local")).toBe(true);
    expect(safeGetJson("k2", "local")).toBeNull();
  });

  it("removes only keys matching a prefix in sessionStorage and localStorage", () => {
    expect(safeSetItem("demo:a", "1")).toBe(true);
    expect(safeSetItem("demo:b", "2")).toBe(true);
    expect(safeSetItem("other:c", "3")).toBe(true);
    expect(safeRemoveByPrefix("demo:")).toBe(true);
    expect(safeGetItem("demo:a")).toBeNull();
    expect(safeGetItem("demo:b")).toBeNull();
    expect(safeGetItem("other:c")).toBe("3");

    expect(safeSetItem("demo:local-1", "1", "local")).toBe(true);
    expect(safeSetItem("demo:local-2", "2", "local")).toBe(true);
    expect(safeSetItem("keep:local", "3", "local")).toBe(true);
    expect(safeRemoveByPrefix("demo:", "local")).toBe(true);
    expect(safeGetItem("demo:local-1", "local")).toBeNull();
    expect(safeGetItem("demo:local-2", "local")).toBeNull();
    expect(safeGetItem("keep:local", "local")).toBe("3");
  });

  it("returns safe defaults when JSON is corrupt or storage throws SecurityError", () => {
    sessionStorage.setItem("bad-json", "{not valid json");
    expect(safeGetJson("bad-json")).toBeNull();

    stubThrowingSessionStorage();
    expect(safeGetItem("any")).toBeNull();
    expect(safeSetItem("any", "val")).toBe(false);
    expect(safeRemoveItem("any")).toBe(false);
    expect(safeRemoveByPrefix("demo:")).toBe(false);
    expect(safeGetJson("any")).toBeNull();
  });

  it("returns safe defaults when globalThis.sessionStorage getter itself throws", () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    try {
      expect(safeGetItem("any")).toBeNull();
      expect(safeSetItem("any", "val")).toBe(false);
      expect(safeRemoveItem("any")).toBe(false);
      expect(safeRemoveByPrefix("demo:")).toBe(false);
      expect(safeGetJson("any")).toBeNull();
    } finally {
      if (desc) Object.defineProperty(globalThis, "sessionStorage", desc);
    }
  });
});

describe("restricted sessionStorage resilience", () => {
  it("keeps markInAppNav, initAppNav, initBoard, and initHistory working when sessionStorage throws", () => {
    vi.useFakeTimers();
    stubThrowingSessionStorage();

    expect(() => markInAppNav()).not.toThrow();

    document.body.innerHTML = `
      <header><a href="/board">Board</a></header>
      <div data-board data-active="sealed">
        <button type="button" data-board-tab="sealed" aria-pressed="true">Sealed</button>
        <button type="button" data-board-tab="open" aria-pressed="false">Open</button>
      </div>
      <form data-autosubmit>
        <input type="search" name="q" />
      </form>
    `;

    const stopNav = initAppNav();
    const stopBoard = initBoard();
    const go = vi.fn();
    const stopHistory = initHistory(go);

    const link = document.querySelector<HTMLAnchorElement>('a[href="/board"]')!;
    expect(() =>
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })),
    ).not.toThrow();
    expect(() => document.dispatchEvent(new Event("astro:after-swap"))).not.toThrow();

    const board = document.querySelector<HTMLElement>("[data-board]")!;
    const openTab = document.querySelector<HTMLButtonElement>('[data-board-tab="open"]')!;
    expect(() => openTab.click()).not.toThrow();
    expect(board.dataset.active).toBe("open");
    expect(openTab.getAttribute("aria-pressed")).toBe("true");

    const input = document.querySelector<HTMLInputElement>("input[type='search']")!;
    input.focus();
    input.value = "kenya";
    expect(() => input.dispatchEvent(new Event("input", { bubbles: true }))).not.toThrow();
    vi.advanceTimersByTime(SEARCH_DELAY);
    expect(go).toHaveBeenCalledWith("/all?q=kenya", { history: "replace" });

    stopHistory();
    stopBoard?.();
    stopNav();
  });

  it("does not throw on search input when history:search-focus contains corrupt JSON", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<form data-autosubmit><input type="search" name="q" /></form>`;
    const go = vi.fn();
    const stop = initHistory(go);

    sessionStorage.setItem("history:search-focus", "{broken-json");
    const input = document.querySelector<HTMLInputElement>("input[type='search']")!;
    input.focus();
    input.value = "ethiopia";
    expect(() => input.dispatchEvent(new Event("input", { bubbles: true }))).not.toThrow();
    vi.advanceTimersByTime(SEARCH_DELAY);
    expect(go).toHaveBeenCalledWith("/all?q=ethiopia", { history: "replace" });

    stop();
  });
});
