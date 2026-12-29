// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vitest";

const scriptPath = "../../src/components/nav/PublicFooter.astro?astro&type=script&index=0&lang.ts";

interface MockResizeObserverInstance {
  callback: ResizeObserverCallback;
  observed: Element[];
  disconnect: ReturnType<typeof vi.fn>;
}

interface MockIntersectionObserverInstance {
  callback: IntersectionObserverCallback;
  options: IntersectionObserverInit | undefined;
  observed: Element[];
  disconnect: ReturnType<typeof vi.fn>;
  trigger: (isIntersecting: boolean) => void;
}

function installObserverMocks() {
  const resizeObservers: MockResizeObserverInstance[] = [];
  const intersectionObservers: MockIntersectionObserverInstance[] = [];

  class MockResizeObserver {
    callback: ResizeObserverCallback;
    observed: Element[] = [];
    disconnect = vi.fn();

    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
      resizeObservers.push(this);
    }

    observe(target: Element) {
      this.observed.push(target);
    }

    unobserve() {}
  }

  class MockIntersectionObserver {
    callback: IntersectionObserverCallback;
    options: IntersectionObserverInit | undefined;
    observed: Element[] = [];
    disconnect = vi.fn();

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.callback = callback;
      this.options = options;
      intersectionObservers.push(this);
    }

    observe(target: Element) {
      this.observed.push(target);
    }

    unobserve() {}
    takeRecords() {
      return [];
    }

    trigger(isIntersecting: boolean) {
      const target = this.observed[0];
      this.callback([{ isIntersecting, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
  }

  vi.stubGlobal("ResizeObserver", MockResizeObserver);
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

  return { resizeObservers, intersectionObservers };
}

function setPointerCoarse(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(pointer: coarse)" ? matches : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

function setViewportMetrics(opts: { innerHeight: number; scrollHeight: number; scrollY: number }) {
  let scrollHeightReads = 0;

  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: opts.innerHeight,
  });
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    writable: true,
    value: opts.scrollY,
  });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    get: () => {
      scrollHeightReads += 1;
      return opts.scrollHeight;
    },
  });

  return {
    getScrollHeightReads: () => scrollHeightReads,
    resetScrollHeightReads: () => {
      scrollHeightReads = 0;
    },
    setScrollHeight: (height: number) => {
      opts.scrollHeight = height;
    },
    setInnerHeight: (height: number) => {
      opts.innerHeight = height;
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: height,
      });
    },
    setScrollY: (y: number) => {
      opts.scrollY = y;
      Object.defineProperty(window, "scrollY", {
        configurable: true,
        writable: true,
        value: y,
      });
    },
  };
}

function mountFooter() {
  document.body.innerHTML = "<div><footer><page-end></page-end></footer></div>";
  const footer = document.querySelector("footer")!;
  const pageEnd = document.querySelector("page-end")!;
  return { footer, pageEnd };
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-at-footer");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PublicFooter page-end script", () => {
  test("does not set up observers or listeners on fine-pointer devices", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const { resizeObservers, intersectionObservers } = installObserverMocks();
    setPointerCoarse(false);
    setViewportMetrics({ innerHeight: 800, scrollHeight: 600, scrollY: 0 });
    const addSpy = vi.spyOn(window, "addEventListener");

    const { footer } = mountFooter();

    expect(resizeObservers).toHaveLength(0);
    expect(intersectionObservers).toHaveLength(0);
    expect(addSpy).not.toHaveBeenCalled();
    expect(footer.hasAttribute("data-fits")).toBe(false);
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(false);
  });

  test("toggles data-fits on connect, resize, and ResizeObserver without reading layout on scroll", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const { resizeObservers, intersectionObservers } = installObserverMocks();
    setPointerCoarse(true);
    const metrics = setViewportMetrics({ innerHeight: 800, scrollHeight: 600, scrollY: 0 });

    const { footer, pageEnd } = mountFooter();
    const rectSpy = vi.spyOn(pageEnd, "getBoundingClientRect");

    expect(resizeObservers).toHaveLength(1);
    expect(resizeObservers[0].observed).toEqual([document.body]);
    expect(intersectionObservers).toHaveLength(1);
    expect(intersectionObservers[0].options).toEqual({ rootMargin: "0px 0px 200px 0px" });
    expect(intersectionObservers[0].observed).toEqual([pageEnd]);

    // Initial connection sets data-fits because scrollHeight (600) <= innerHeight (800).
    expect(footer.hasAttribute("data-fits")).toBe(true);

    // Body grows taller than viewport via ResizeObserver -> data-fits turns off.
    metrics.setScrollHeight(2000);
    resizeObservers[0].callback([], resizeObservers[0] as unknown as ResizeObserver);
    expect(footer.hasAttribute("data-fits")).toBe(false);

    // Viewport resizes taller than document -> data-fits turns back on.
    metrics.setInnerHeight(2200);
    window.dispatchEvent(new Event("resize"));
    expect(footer.hasAttribute("data-fits")).toBe(true);

    // Shrink viewport back so page is tall again.
    metrics.setInnerHeight(800);
    window.dispatchEvent(new Event("resize"));
    expect(footer.hasAttribute("data-fits")).toBe(false);

    // Active scrolling must trigger zero scrollHeight or getBoundingClientRect reads.
    metrics.resetScrollHeightReads();
    rectSpy.mockClear();

    intersectionObservers[0].trigger(false);
    for (let y = 100; y <= 1000; y += 100) {
      metrics.setScrollY(y);
      window.dispatchEvent(new Event("scroll"));
    }

    expect(metrics.getScrollHeightReads()).toBe(0);
    expect(rectSpy).not.toHaveBeenCalled();
  });

  test("tracks html[data-at-footer] via IntersectionObserver on tall pages and disconnects cleanly", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const { resizeObservers, intersectionObservers } = installObserverMocks();
    setPointerCoarse(true);
    const metrics = setViewportMetrics({ innerHeight: 800, scrollHeight: 2400, scrollY: 0 });
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const { pageEnd } = mountFooter();
    const rectSpy = vi.spyOn(pageEnd, "getBoundingClientRect");
    const io = intersectionObservers[0];
    const ro = resizeObservers[0];

    const countEvents = (spy: typeof addSpy, name: string) =>
      spy.mock.calls.filter(([type]) => String(type) === name).length;

    // No scroll listener attached at initial load when not yet intersecting.
    expect(countEvents(addSpy, "scroll")).toBe(0);
    io.trigger(false);
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(false);

    // Enter 200px threshold while scrolled past 0 -> data-at-footer turns on.
    metrics.resetScrollHeightReads();
    metrics.setScrollY(1500);
    io.trigger(true);
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(true);
    expect(countEvents(addSpy, "scroll")).toBe(1);

    // Scroll back above threshold -> data-at-footer turns off and scroll listener is removed.
    metrics.setScrollY(900);
    io.trigger(false);
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(false);
    expect(countEvents(removeSpy, "scroll")).toBe(1);

    // Enter threshold again, then remove page-end -> observers disconnect and attribute clears.
    metrics.setScrollY(1600);
    io.trigger(true);
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(true);

    pageEnd.remove();
    expect(ro.disconnect).toHaveBeenCalledTimes(1);
    expect(io.disconnect).toHaveBeenCalledTimes(1);
    expect(countEvents(removeSpy, "resize")).toBeGreaterThanOrEqual(1);
    expect(countEvents(removeSpy, "scroll")).toBeGreaterThanOrEqual(2);
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(false);

    // Zero layout geometry reads occurred during intersection and scroll transitions.
    expect(metrics.getScrollHeightReads()).toBe(0);
    expect(rectSpy).not.toHaveBeenCalled();
  });

  test("handles short scrollable pages where page-end already intersects at scrollY === 0", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const { intersectionObservers } = installObserverMocks();
    setPointerCoarse(true);
    const metrics = setViewportMetrics({ innerHeight: 800, scrollHeight: 920, scrollY: 0 });

    const { pageEnd } = mountFooter();
    const rectSpy = vi.spyOn(pageEnd, "getBoundingClientRect");
    const io = intersectionObservers[0];

    metrics.resetScrollHeightReads();

    // Already intersects at scrollY === 0, so data-at-footer must stay off.
    io.trigger(true);
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(false);

    // Scrolling past 0 turns data-at-footer on without re-triggering IntersectionObserver.
    metrics.setScrollY(40);
    window.dispatchEvent(new Event("scroll"));
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(true);

    // Scrolling back to 0 turns data-at-footer off again.
    metrics.setScrollY(0);
    window.dispatchEvent(new Event("scroll"));
    expect(document.documentElement.hasAttribute("data-at-footer")).toBe(false);

    // Still zero layout geometry reads during scroll.
    expect(metrics.getScrollHeightReads()).toBe(0);
    expect(rectSpy).not.toHaveBeenCalled();
  });
});
