import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installBagImagePreload } from "../../src/lib/preload-bag-image";

const created: Array<{ src: string; decoding: string; onerror: (() => void) | null }> = [];

beforeEach(() => {
  vi.useFakeTimers();
  created.length = 0;
  vi.stubGlobal(
    "Image",
    class MockImage {
      src = "";
      decoding = "";
      onerror: (() => void) | null = null;
      constructor() {
        created.push(this);
      }
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("installBagImagePreload", () => {
  it("preloads on hover after brief intent delay, cancels on quick leave, and deduplicates", () => {
    const cleanup = installBagImagePreload(document);
    const link = document.createElement("a");
    link.href = "/bags/1";
    link.dataset.bagImage = "/api/bags/1/image?v=key1";
    document.body.appendChild(link);

    // Quick sweep across the link shouldn't fire a preload.
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(30);
    link.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(100);
    expect(created).toHaveLength(0);

    // Sustained hover preloads once.
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(70);
    expect(created).toHaveLength(1);
    expect(created[0].src).toBe("/api/bags/1/image?v=key1");

    // Hovering again does not create a duplicate Image.
    link.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(70);
    expect(created).toHaveLength(1);

    cleanup();
  });

  it("preloads immediately on pointerdown and focusin", () => {
    const cleanup = installBagImagePreload(document);
    const a = document.createElement("a");
    a.href = "/bags/2";
    a.dataset.bagImage = "/api/bags/2/image?v=key2";
    const b = document.createElement("a");
    b.href = "/bags/3";
    b.dataset.bagImage = "/api/bags/3/image?v=key3";
    document.body.appendChild(a);
    document.body.appendChild(b);

    a.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    expect(created.map((img) => img.src)).toEqual(["/api/bags/2/image?v=key2"]);

    b.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(created.map((img) => img.src)).toEqual(["/api/bags/2/image?v=key2", "/api/bags/3/image?v=key3"]);

    cleanup();
  });

  it("evicts failed preloads so a later interaction can retry", () => {
    const cleanup = installBagImagePreload(document);
    const link = document.createElement("a");
    link.href = "/bags/4";
    link.dataset.bagImage = "/api/bags/4/image?v=key4";
    document.body.appendChild(link);

    link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    expect(created).toHaveLength(1);

    created[0].onerror?.();
    link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    expect(created).toHaveLength(2);

    cleanup();
  });
});
