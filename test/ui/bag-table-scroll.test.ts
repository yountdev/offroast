import { afterEach, describe, expect, it, vi } from "vitest";
import { initBagTableScroll, syncBagTableScroll } from "../../src/scripts/bag-table-scroll";

interface ScrollMetrics {
  scrollWidth: number;
  clientWidth: number;
  scrollLeft: number;
  reads: number;
}

function mockScrollMetrics(
  el: HTMLElement,
  metrics: { scrollWidth: number; clientWidth: number; scrollLeft?: number },
  onRead?: () => void,
): ScrollMetrics {
  const state: ScrollMetrics = {
    scrollWidth: metrics.scrollWidth,
    clientWidth: metrics.clientWidth,
    scrollLeft: metrics.scrollLeft ?? 0,
    reads: 0,
  };
  Object.defineProperty(el, "scrollWidth", {
    configurable: true,
    get: () => {
      state.reads += 1;
      onRead?.();
      return state.scrollWidth;
    },
  });
  Object.defineProperty(el, "clientWidth", {
    configurable: true,
    get: () => {
      state.reads += 1;
      onRead?.();
      return state.clientWidth;
    },
  });
  Object.defineProperty(el, "scrollLeft", {
    configurable: true,
    get: () => {
      state.reads += 1;
      onRead?.();
      return state.scrollLeft;
    },
    set: (v: number) => {
      state.scrollLeft = v;
    },
  });
  return state;
}

function stubAnimationFrame() {
  let nextId = 1;
  const queued = new Map<number, FrameRequestCallback>();
  const request = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++;
    queued.set(id, cb);
    return id;
  });
  const cancel = vi.fn((id: number) => {
    queued.delete(id);
  });
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  return {
    request,
    cancel,
    flush() {
      const callbacks = [...queued.values()];
      queued.clear();
      for (const cb of callbacks) cb(16);
    },
    pendingCount() {
      return queued.size;
    },
  };
}

function stubResizeObserver() {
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

  const emit = (entries: { target: Element; width: number; height?: number }[]) => {
    const payload = entries.map(
      ({ target, width, height = 100 }) =>
        ({
          target,
          contentRect: { width, height } as DOMRectReadOnly,
        }) as ResizeObserverEntry,
    );
    callbacks[0]?.(payload, {} as ResizeObserver);
  };

  return { observed, disconnect, emit };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("bag-table-scroll", () => {
  it("toggles data-scroll-right without redundant attribute writes", () => {
    const wrap = document.createElement("div");
    const metrics = mockScrollMetrics(wrap, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 });
    const setAttr = vi.spyOn(wrap, "setAttribute");
    const removeAttr = vi.spyOn(wrap, "removeAttribute");

    syncBagTableScroll(wrap);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);
    expect(setAttr).toHaveBeenCalledTimes(1);
    expect(removeAttr).toHaveBeenCalledTimes(0);

    // Still overflowing: no redundant setAttribute
    metrics.scrollLeft = 50;
    syncBagTableScroll(wrap);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);
    expect(setAttr).toHaveBeenCalledTimes(1);
    expect(removeAttr).toHaveBeenCalledTimes(0);

    // Reached right edge within 1px tolerance: single removeAttribute
    metrics.scrollLeft = 199;
    syncBagTableScroll(wrap);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(false);
    expect(setAttr).toHaveBeenCalledTimes(1);
    expect(removeAttr).toHaveBeenCalledTimes(1);

    // Still no overflow: no redundant removeAttribute
    metrics.scrollWidth = 1000;
    metrics.scrollLeft = 0;
    syncBagTableScroll(wrap);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(false);
    expect(setAttr).toHaveBeenCalledTimes(1);
    expect(removeAttr).toHaveBeenCalledTimes(1);
  });

  it("coalesces scroll bursts into one animation frame and batches reads before writes", () => {
    document.body.innerHTML = `
      <div data-bag-table-wrap id="w1"><table data-bag-table></table></div>
      <div data-bag-table-wrap id="w2"><table data-bag-table></table></div>
    `;
    const wrap1 = document.getElementById("w1")!;
    const wrap2 = document.getElementById("w2")!;
    const events: string[] = [];
    const metrics1 = mockScrollMetrics(wrap1, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 }, () =>
      events.push("read:w1"),
    );
    const metrics2 = mockScrollMetrics(wrap2, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 }, () =>
      events.push("read:w2"),
    );
    const raf = stubAnimationFrame();

    const setAttr1 = vi.spyOn(wrap1, "setAttribute");
    const removeAttr1 = vi.spyOn(wrap1, "removeAttribute");
    const origSet2 = wrap2.setAttribute.bind(wrap2);
    const origRemove2 = wrap2.removeAttribute.bind(wrap2);
    vi.spyOn(wrap2, "setAttribute").mockImplementation((name, value) => {
      events.push("write:w2");
      return origSet2(name, value);
    });
    const removeAttr2 = vi.spyOn(wrap2, "removeAttribute").mockImplementation((name) => {
      events.push("write:w2");
      return origRemove2(name);
    });

    const stop = initBagTableScroll(document);
    // Initial sync runs synchronously with batched reads before writes
    expect(wrap1.hasAttribute("data-scroll-right")).toBe(true);
    expect(wrap2.hasAttribute("data-scroll-right")).toBe(true);
    expect(raf.request).not.toHaveBeenCalled();

    // Reset counters after initial sync
    metrics1.reads = 0;
    metrics2.reads = 0;
    setAttr1.mockClear();
    removeAttr1.mockClear();
    removeAttr2.mockClear();
    events.length = 0;

    // Simulate a 20-event scroll burst on wrap1 (still overflowing) and 5 events on wrap2 (reaches end)
    for (let i = 1; i <= 20; i++) {
      metrics1.scrollLeft = i * 5;
      wrap1.dispatchEvent(new Event("scroll"));
    }
    for (let i = 1; i <= 5; i++) {
      metrics2.scrollLeft = 160 + i * 10;
      wrap2.dispatchEvent(new Event("scroll"));
    }

    // Only one animation frame scheduled, no synchronous reads or writes during the burst
    expect(raf.request).toHaveBeenCalledTimes(1);
    expect(metrics1.reads).toBe(0);
    expect(metrics2.reads).toBe(0);
    expect(setAttr1).not.toHaveBeenCalled();
    expect(removeAttr2).not.toHaveBeenCalled();

    raf.flush();

    // Single read cycle (3 properties) per dirty wrap instead of 60 + 15
    expect(metrics1.reads).toBe(3);
    expect(metrics2.reads).toBe(3);
    // Zero redundant writes on wrap1, one removal on wrap2
    expect(setAttr1).not.toHaveBeenCalled();
    expect(removeAttr1).not.toHaveBeenCalled();
    expect(removeAttr2).toHaveBeenCalledTimes(1);
    expect(wrap1.hasAttribute("data-scroll-right")).toBe(true);
    expect(wrap2.hasAttribute("data-scroll-right")).toBe(false);

    // All reads completed before any write
    const firstWriteIdx = events.findIndex((e) => e.startsWith("write:"));
    const lastReadIdx = events.findLastIndex((e) => e.startsWith("read:"));
    expect(firstWriteIdx).toBeGreaterThan(lastReadIdx);

    stop();
  });

  it("filters ResizeObserver updates by width, queues only the owning wrap, and tracks zero-width transitions", () => {
    document.body.innerHTML = `
      <div data-bag-table-wrap id="w1"><table data-bag-table id="t1"></table></div>
      <div data-bag-table-wrap id="w2"><table data-bag-table id="t2"></table></div>
    `;
    const wrap1 = document.getElementById("w1")!;
    const table1 = document.getElementById("t1")!;
    const wrap2 = document.getElementById("w2")!;
    const table2 = document.getElementById("t2")!;
    const metrics1 = mockScrollMetrics(wrap1, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 });
    const metrics2 = mockScrollMetrics(wrap2, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 });
    const raf = stubAnimationFrame();
    const ro = stubResizeObserver();

    const setAttr1 = vi.spyOn(wrap1, "setAttribute");
    const removeAttr1 = vi.spyOn(wrap1, "removeAttribute");

    const stop = initBagTableScroll(document);
    expect(ro.observed).toEqual([wrap1, table1, wrap2, table2]);

    metrics1.reads = 0;
    metrics2.reads = 0;
    setAttr1.mockClear();
    removeAttr1.mockClear();

    // Initial ResizeObserver notifications record widths without scheduling redundant work
    ro.emit([
      { target: wrap1, width: 1000, height: 400 },
      { target: table1, width: 1200, height: 400 },
      { target: wrap2, width: 1000, height: 400 },
      { target: table2, width: 1200, height: 400 },
    ]);
    expect(raf.request).not.toHaveBeenCalled();

    // 10 height-only resizes (e.g., row expansion) trigger zero reads and zero writes
    for (let i = 1; i <= 10; i++) {
      ro.emit([
        { target: wrap1, width: 1000.2, height: 400 + i * 24 },
        { target: table1, width: 1199.8, height: 400 + i * 24 },
      ]);
    }
    expect(raf.request).not.toHaveBeenCalled();
    expect(metrics1.reads).toBe(0);
    expect(metrics2.reads).toBe(0);
    expect(setAttr1).not.toHaveBeenCalled();
    expect(removeAttr1).not.toHaveBeenCalled();

    // Width change on table1 queues only wrap1, leaving wrap2 untouched
    metrics1.scrollWidth = 1000;
    ro.emit([{ target: table1, width: 1000, height: 640 }]);
    expect(raf.request).toHaveBeenCalledTimes(1);
    raf.flush();
    expect(metrics1.reads).toBe(3);
    expect(metrics2.reads).toBe(0);
    expect(wrap1.hasAttribute("data-scroll-right")).toBe(false);
    expect(removeAttr1).toHaveBeenCalledTimes(1);

    // Width drops to 0 when desktop table hides below 64rem, then returns to 1000
    metrics1.scrollWidth = 1200;
    ro.emit([{ target: wrap1, width: 0, height: 0 }]);
    raf.flush();
    expect(wrap1.hasAttribute("data-scroll-right")).toBe(true);

    metrics1.scrollWidth = 1000;
    ro.emit([{ target: wrap1, width: 1000, height: 400 }]);
    raf.flush();
    expect(wrap1.hasAttribute("data-scroll-right")).toBe(false);

    stop();
    expect(ro.disconnect).toHaveBeenCalledTimes(1);
  });

  it("falls back to synchronous flushing when requestAnimationFrame is undefined", () => {
    document.body.innerHTML = `<div data-bag-table-wrap><table data-bag-table></table></div>`;
    const wrap = document.querySelector<HTMLElement>("[data-bag-table-wrap]")!;
    const metrics = mockScrollMetrics(wrap, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 });
    vi.stubGlobal("requestAnimationFrame", undefined);

    const stop = initBagTableScroll(document);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);

    metrics.scrollLeft = 200;
    wrap.dispatchEvent(new Event("scroll"));
    expect(wrap.hasAttribute("data-scroll-right")).toBe(false);

    stop();
  });

  it("cancels pending frames and ignores late callbacks after cleanup", () => {
    document.body.innerHTML = `<div data-bag-table-wrap><table data-bag-table></table></div>`;
    const wrap = document.querySelector<HTMLElement>("[data-bag-table-wrap]")!;
    const metrics = mockScrollMetrics(wrap, { scrollWidth: 1200, clientWidth: 1000, scrollLeft: 0 });
    const ro = stubResizeObserver();

    const captured: FrameRequestCallback[] = [];
    const cancel = vi.fn();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      captured.push(cb);
      return 42;
    });
    vi.stubGlobal("cancelAnimationFrame", cancel);

    const stop = initBagTableScroll(document);
    metrics.reads = 0;

    metrics.scrollLeft = 200;
    wrap.dispatchEvent(new Event("scroll"));
    expect(captured).toHaveLength(1);

    stop();
    expect(cancel).toHaveBeenCalledWith(42);
    expect(ro.disconnect).toHaveBeenCalledTimes(1);

    // Late animation frame callback after cleanup is ignored
    captured[0]?.(16);
    expect(metrics.reads).toBe(0);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);

    // Scroll events after cleanup are ignored
    wrap.dispatchEvent(new Event("scroll"));
    expect(metrics.reads).toBe(0);
    expect(wrap.hasAttribute("data-scroll-right")).toBe(true);
  });

  it("syncs synchronously when document.fonts finishes loading unless cleaned up", async () => {
    const fontsDesc = Object.getOwnPropertyDescriptor(document, "fonts");
    let resolveFonts!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });
    Object.defineProperty(document, "fonts", { configurable: true, value: { status: "loading", ready } });

    try {
      document.body.innerHTML = `<div data-bag-table-wrap><table data-bag-table></table></div>`;
      const wrap = document.querySelector<HTMLElement>("[data-bag-table-wrap]")!;
      const metrics = mockScrollMetrics(wrap, { scrollWidth: 1000, clientWidth: 1000, scrollLeft: 0 });
      const raf = stubAnimationFrame();

      const stop = initBagTableScroll(document);
      expect(wrap.hasAttribute("data-scroll-right")).toBe(false);

      metrics.scrollWidth = 1200;
      resolveFonts();
      await ready;

      expect(wrap.hasAttribute("data-scroll-right")).toBe(true);
      expect(raf.request).not.toHaveBeenCalled();
      stop();
    } finally {
      if (fontsDesc) Object.defineProperty(document, "fonts", fontsDesc);
      else Reflect.deleteProperty(document, "fonts");
    }
  });

  it("returns a no-op cleanup when no bag tables exist", () => {
    const stop = initBagTableScroll(document);
    expect(() => stop()).not.toThrow();
  });
});
