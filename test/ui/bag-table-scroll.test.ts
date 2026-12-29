import { afterEach, describe, expect, it, vi } from "vitest";
import { initBagTableScroll, syncBagTableScroll } from "../../src/scripts/bag-table-scroll";

function mockScrollMetrics(
  el: HTMLElement,
  metrics: { scrollWidth: number; clientWidth: number; scrollLeft?: number },
) {
  Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => metrics.scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => metrics.clientWidth });
  Object.defineProperty(el, "scrollLeft", {
    configurable: true,
    get: () => metrics.scrollLeft ?? 0,
    set: (v: number) => {
      metrics.scrollLeft = v;
    },
  });
  return metrics;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("bag-table-scroll", () => {
  it("toggles data-scroll-right based on remaining horizontal overflow", () => {
    const wrap = document.createElement("div");
    const metrics = mockScrollMetrics(wrap, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 });

    syncBagTableScroll(wrap);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);

    metrics.scrollLeft = 199;
    syncBagTableScroll(wrap);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(false);

    metrics.scrollWidth = 1000;
    metrics.scrollLeft = 0;
    syncBagTableScroll(wrap);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(false);
  });

  it("tracks scroll and ResizeObserver updates and cleans up listeners", () => {
    document.body.innerHTML = `<div data-bag-table-wrap><table data-bag-table></table></div>`;
    const wrap = document.querySelector<HTMLElement>("[data-bag-table-wrap]")!;
    const table = document.querySelector<HTMLElement>("[data-bag-table]")!;
    const metrics = mockScrollMetrics(wrap, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 });

    const observed: Element[] = [];
    const callbacks: ResizeObserverCallback[] = [];
    const disconnect = vi.fn();

    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {
        disconnect();
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    const stop = initBagTableScroll(document);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);
    expect(observed).toEqual([wrap, table]);

    metrics.scrollLeft = 200;
    wrap.dispatchEvent(new Event("scroll"));
    expect(wrap.hasAttribute("data-scroll-right")).toBe(false);

    metrics.scrollLeft = 0;
    metrics.scrollWidth = 1250;
    callbacks[0]?.([], {} as ResizeObserver);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);

    stop();
    expect(disconnect).toHaveBeenCalledTimes(1);

    metrics.scrollLeft = 250;
    wrap.dispatchEvent(new Event("scroll"));
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);
  });

  it("returns a no-op cleanup when no bag tables exist", () => {
    const stop = initBagTableScroll(document);
    expect(() => stop()).not.toThrow();
  });
});
