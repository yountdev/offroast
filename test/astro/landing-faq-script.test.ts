// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const scriptPath = "../../src/components/landing/Landing.astro?astro&type=script&index=0&lang.ts";

interface MockItemMetrics {
  summaryHeight: number;
  answerHeight: number;
}

const DEFAULT_METRICS: MockItemMetrics[] = [
  { summaryHeight: 56, answerHeight: 84 },
  { summaryHeight: 56, answerHeight: 48 },
  { summaryHeight: 56, answerHeight: 112 },
  { summaryHeight: 56, answerHeight: 72 },
  { summaryHeight: 56, answerHeight: 60 },
];

function buildFaqDom(itemCount = DEFAULT_METRICS.length) {
  const items = Array.from(
    { length: itemCount },
    (_, i) => `
      <details name="offroast-faq"${i === 0 ? " open" : ""}>
        <summary>Question ${i + 1}</summary>
        <p>Answer ${i + 1}</p>
      </details>
    `,
  ).join("");

  document.body.innerHTML = `
    <div class="landing">
      <div class="answers">${items}</div>
    </div>
  `;
}

function makeRect(width: number, height: number): DOMRect {
  return {
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    right: width,
    bottom: height,
    left: 0,
    toJSON: () => ({}),
  };
}

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  callback: ResizeObserverCallback;
  observed: Element[] = [];
  disconnected = false;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }

  observe(target: Element) {
    this.observed.push(target);
  }

  unobserve() {}

  disconnect() {
    this.disconnected = true;
  }

  trigger(entries: Partial<ResizeObserverEntry>[]) {
    this.callback(entries as ResizeObserverEntry[], this as unknown as ResizeObserver);
  }
}

let origFonts: FontFaceSet | undefined;
let origResizeObserver: typeof ResizeObserver | undefined;

beforeEach(() => {
  vi.resetModules();
  MockResizeObserver.instances = [];
  origFonts = document.fonts;
  origResizeObserver = globalThis.ResizeObserver;
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: new Promise<void>(() => {}) },
  });
});

afterEach(() => {
  document.body.innerHTML = "";
  Object.defineProperty(document, "fonts", { configurable: true, value: origFonts });
  if (origResizeObserver) {
    vi.stubGlobal("ResizeObserver", origResizeObserver);
  } else {
    vi.unstubAllGlobals();
  }
  vi.restoreAllMocks();
});

describe("Landing.astro FAQ reserve script", () => {
  test("batches all DOM writes before layout reads and computes tallest single-open height in one pass", async () => {
    buildFaqDom();

    const ops: string[] = [];
    const borderTop = 1;
    const borderBottom = 1;

    const origSetAttr = Element.prototype.setAttribute;
    vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (
      this: Element,
      name: string,
      value: string,
    ) {
      if (this.tagName === "DETAILS" && name === "open") {
        ops.push(this.isConnected ? "write:connected:open" : "write:detached:open");
      }
      return origSetAttr.call(this, name, value);
    });

    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.classList.contains("answers") && !this.classList.contains("probe")) {
        return makeRect(600, 380);
      }
      if (this.classList.contains("probe")) {
        ops.push("read:probe:rect");
        const details = [...this.querySelectorAll("details")];
        const total = details.reduce((sum, el, idx) => {
          const m = DEFAULT_METRICS[idx];
          const isOpen = el.hasAttribute("open");
          return sum + m.summaryHeight + (isOpen ? m.answerHeight : 0) + borderBottom;
        }, borderTop);
        return makeRect(600, total);
      }
      if (this.tagName === "SUMMARY") {
        const probe = this.closest(".probe");
        if (probe) {
          ops.push("read:summary:rect");
          const details = [...probe.querySelectorAll("details")];
          const idx = details.indexOf(this.parentElement as unknown as HTMLDetailsElement);
          return makeRect(600, DEFAULT_METRICS[idx]?.summaryHeight ?? 0);
        }
      }
      return makeRect(0, 0);
    });

    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.tagName === "DETAILS" && this.closest(".probe")) {
          ops.push("read:details:clientHeight");
          const details = [...this.closest(".probe")!.querySelectorAll("details")];
          const idx = details.indexOf(this as unknown as HTMLDetailsElement);
          const m = DEFAULT_METRICS[idx];
          return m.summaryHeight + (this.hasAttribute("open") ? m.answerHeight : 0);
        }
        return origClientHeight?.get?.call(this) ?? 0;
      },
    });

    try {
      await import(/* @vite-ignore */ scriptPath);
    } finally {
      if (origClientHeight) {
        Object.defineProperty(HTMLElement.prototype, "clientHeight", origClientHeight);
      }
    }

    // All 5 items must be opened while detached before any probe layout read occurs.
    const firstReadIdx = ops.findIndex((op) => op.startsWith("read:"));
    expect(firstReadIdx).toBe(5);
    expect(ops.slice(0, 5)).toEqual(Array(5).fill("write:detached:open"));
    expect(ops.filter((op) => op === "write:connected:open")).toEqual([]);
    expect(ops.filter((op) => op === "read:probe:rect")).toHaveLength(1);

    // Expected tallest single-open height:
    // borderTop (1) + 5 * (56 + 1) + maxAnswer (112) = 1 + 285 + 112 = 398
    const list = document.querySelector(".answers") as unknown as HTMLElement;
    expect(list.style.minHeight).toBe("398px");
    expect(document.querySelector(".probe")).toBeNull();
  });

  test("removes .probe in finally even when geometry measurement throws", async () => {
    buildFaqDom();

    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.classList.contains("probe")) {
        throw new Error("Simulated layout failure");
      }
      if (this.classList.contains("answers")) {
        return makeRect(500, 300);
      }
      return makeRect(0, 0);
    });

    await expect(import(/* @vite-ignore */ scriptPath)).rejects.toThrow("Simulated layout failure");
    expect(document.querySelector(".probe")).toBeNull();
  });

  test("reads width from ResizeObserver entry without querying offsetWidth, coalesces frames, and disconnects on pagehide", async () => {
    buildFaqDom();

    const list = document.querySelector(".answers") as unknown as HTMLElement;
    const offsetWidthSpy = vi.fn(() => 600);
    Object.defineProperty(list, "offsetWidth", { configurable: true, get: offsetWidthSpy });

    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.classList.contains("probe")) {
        const w = Number.parseFloat((this as unknown as HTMLElement).style.width);
        // Narrower width wraps taller
        return makeRect(w, w < 500 ? 600 : 400);
      }
      if (this.classList.contains("answers")) {
        return makeRect(600, 300);
      }
      if (this.tagName === "SUMMARY") {
        return makeRect(600, 50);
      }
      return makeRect(0, 0);
    });

    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.tagName === "DETAILS" && this.closest(".probe")) {
          return 70;
        }
        return origClientHeight?.get?.call(this) ?? 0;
      },
    });

    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafCallbacks.delete(id);
    });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });

    try {
      await import(/* @vite-ignore */ scriptPath);

      expect(MockResizeObserver.instances).toHaveLength(1);
      const observer = MockResizeObserver.instances[0];
      offsetWidthSpy.mockClear();

      // Same width should not schedule a frame.
      observer.trigger([{ borderBoxSize: [{ inlineSize: 600, blockSize: 300 }] as unknown as ResizeObserverSize[] }]);
      expect(rafCallbacks.size).toBe(0);

      // Two rapid resize events coalesce into one rAF callback.
      observer.trigger([{ borderBoxSize: [{ inlineSize: 480, blockSize: 300 }] as unknown as ResizeObserverSize[] }]);
      observer.trigger([{ borderBoxSize: [{ inlineSize: 360, blockSize: 300 }] as unknown as ResizeObserverSize[] }]);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(rafCallbacks.size).toBe(1);
      expect(offsetWidthSpy).not.toHaveBeenCalled();

      // Flush the coalesced frame and verify minHeight updated for width 360 without reading offsetWidth.
      for (const cb of [...rafCallbacks.values()]) cb(16);
      rafCallbacks.clear();
      expect(offsetWidthSpy).not.toHaveBeenCalled();
      // allOpenHeight(600) - 5 * 20 + 20 = 520
      expect(list.style.minHeight).toBe("520px");

      // pagehide cancels pending frame and disconnects observer.
      observer.trigger([{ contentRect: makeRect(320, 300) }]);
      expect(rafCallbacks.size).toBe(1);
      window.dispatchEvent(new Event("pagehide"));
      expect(observer.disconnected).toBe(true);
      expect(rafCallbacks.size).toBe(0);
    } finally {
      if (origClientHeight) {
        Object.defineProperty(HTMLElement.prototype, "clientHeight", origClientHeight);
      }
    }
  });

  test("skips setting minHeight when width is zero or there are no details items", async () => {
    // Case 1: zero details items
    buildFaqDom(0);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(makeRect(600, 100));
    await import(/* @vite-ignore */ scriptPath);
    let list = document.querySelector(".answers") as unknown as HTMLElement;
    expect(list.style.minHeight).toBe("");
    expect(document.querySelector(".probe")).toBeNull();

    // Case 2: zero width
    vi.resetModules();
    buildFaqDom(3);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(makeRect(0, 0));
    await import(/* @vite-ignore */ scriptPath);
    list = document.querySelector(".answers") as unknown as HTMLElement;
    expect(list.style.minHeight).toBe("");
    expect(document.querySelector(".probe")).toBeNull();

    // Case 3: missing .answers container
    vi.resetModules();
    document.body.innerHTML = `<div class="landing"></div>`;
    await expect(import(/* @vite-ignore */ scriptPath)).resolves.toBeDefined();
  });
});
