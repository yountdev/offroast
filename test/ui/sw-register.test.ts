import { afterEach, describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "../../src/scripts/sw";

describe("service worker registration", () => {
  const origServiceWorker = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");

  afterEach(() => {
    if (origServiceWorker) {
      Object.defineProperty(navigator, "serviceWorker", origServiceWorker);
    } else {
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
    vi.restoreAllMocks();
  });

  it("registers /sw.js with root scope", async () => {
    const register = vi.fn().mockResolvedValue({ active: null });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register, ready: Promise.resolve({ active: null }) },
    });

    await registerServiceWorker();
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  it("returns undefined cleanly when serviceWorker is unavailable", async () => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    expect(await registerServiceWorker()).toBeUndefined();
  });
});
