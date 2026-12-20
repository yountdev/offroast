import { cleanup, render } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("svelte-sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("svelte-sonner")>();
  return { ...actual, toast: toastMock };
});

import ToastHost from "../../src/components/ToastHost.svelte";
import { LATEST_CHANGELOG_ENTRY } from "../../src/data/changelog";
import { notifyIfUpdated } from "../../src/lib/toast";

const KEY = "offroast-build";

beforeEach(() => {
  localStorage.clear();
  toastMock.mockClear();
  toastMock.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("notifyIfUpdated", () => {
  it("records the version on first visit without toasting", () => {
    notifyIfUpdated({ version: "1.2.0", commit: "aaaaaaa", preview: false });
    expect(localStorage.getItem(KEY)).toBe("1.2.0");
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("announces only minor or major releases in prod, with the latest feature", () => {
    localStorage.setItem(KEY, "1.2.0");
    notifyIfUpdated({ version: "1.2.0", commit: "bbbbbbb", preview: false });
    notifyIfUpdated({ version: "1.2.4", commit: "bbbbbbb", preview: false });
    expect(toastMock).not.toHaveBeenCalled();

    notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    expect(localStorage.getItem(KEY)).toBe("1.3.0");
    expect(toastMock).toHaveBeenCalledWith(
      "v1.3.0",
      expect.objectContaining({ id: "app-updated", description: LATEST_CHANGELOG_ENTRY?.title, class: expect.stringContaining("offroast-toast-release"), duration: 6000 }),
    );
  });

  it("stays silent in prod if the latest changelog entry was already seen", () => {
    localStorage.setItem(KEY, "1.2.0");
    if (LATEST_CHANGELOG_ENTRY) localStorage.setItem("offroast:changelog-seen", LATEST_CHANGELOG_ENTRY.id);
    notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    expect(toastMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBe("1.3.0");
  });

  it("announces dev/preview updates on build number change with commit+build", () => {
    localStorage.setItem(KEY, "aaaaaaa+1");
    notifyIfUpdated({ version: "1.3.0-dev", commit: "aaaaaaa", build: "2", preview: true });
    expect(localStorage.getItem(KEY)).toBe("aaaaaaa+2");
    expect(toastMock).toHaveBeenCalledWith(
      "Updated to aaaaaaa+2",
      expect.objectContaining({ id: "app-updated", description: undefined }),
    );
  });

  it("stays silent on a rollback and keeps the higher version", () => {
    localStorage.setItem(KEY, "1.4.0");
    notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    expect(toastMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBe("1.4.0");
  });

  it("waits while another toast is showing", () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, "1.2.0");
    const other = document.body.appendChild(document.createElement("li"));
    other.setAttribute("data-sonner-toast", "");
    notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    expect(toastMock).not.toHaveBeenCalled();
    other.remove();
    vi.advanceTimersByTime(5000);
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it("keys off commit SHA and build on previews", () => {
    localStorage.setItem(KEY, "aaaaaaa+1");
    notifyIfUpdated({ version: "1.2.0-dev", commit: "bbbbbbb", preview: true });
    expect(localStorage.getItem(KEY)).toBe("bbbbbbb+1");
    expect(toastMock).toHaveBeenCalledWith(
      "Updated to bbbbbbb+1",
      expect.objectContaining({ id: "app-updated", description: undefined, duration: 6000 }),
    );
  });

  it("cancels a pending retry", () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, "1.2.0");
    const other = document.body.appendChild(document.createElement("li"));
    other.setAttribute("data-sonner-toast", "");
    const cancel = notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    cancel();
    other.remove();
    vi.advanceTimersByTime(20000);
    expect(toastMock).not.toHaveBeenCalled();
  });

  describe("on a phone", () => {
    beforeEach(() => {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query }));
    });

    it("stays silent for a minor release and remembers it", () => {
      localStorage.setItem(KEY, "1.2.0");
      notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
      expect(toastMock).not.toHaveBeenCalled();
      expect(localStorage.getItem(KEY)).toBe("1.3.0");
    });

    it("announces a major (breaking) release", () => {
      localStorage.setItem(KEY, "1.9.0");
      notifyIfUpdated({ version: "2.0.0", commit: "ccccccc", preview: false });
      expect(toastMock).toHaveBeenCalledWith("v2.0.0", expect.objectContaining({ id: "app-updated" }));
    });

    it("stays silent on previews", () => {
      localStorage.setItem(KEY, "aaaaaaa");
      notifyIfUpdated({ version: "1.2.0-dev", commit: "bbbbbbb", preview: true });
      expect(toastMock).not.toHaveBeenCalled();
    });
  });

  it("skips unknown commits and placeholder versions", () => {
    notifyIfUpdated({ version: "1.2.0-dev", commit: "unknown", preview: true });
    notifyIfUpdated({ version: "0.0.0", commit: "aaaaaaa", preview: false });
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("invokes requestIdleCallback bound to window and cleans up on unmount", () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, "1.4.0-old");

    const cancel = vi.fn();
    let pending: IdleRequestCallback | null = null;
    const ric = vi.fn(function (this: unknown, cb: IdleRequestCallback) {
      if (this !== window) throw new TypeError("Illegal invocation");
      pending = cb;
      return 42;
    });
    vi.stubGlobal("requestIdleCallback", ric);
    vi.stubGlobal("cancelIdleCallback", cancel);

    const { unmount } = render(ToastHost);
    vi.advanceTimersByTime(3000);
    expect(ric).toHaveBeenCalledTimes(1);

    pending!({ didTimeout: false, timeRemaining: () => 50 });
    expect(toastMock).toHaveBeenCalledWith(
      "v1.5.0-test",
      expect.objectContaining({ id: "app-updated", description: LATEST_CHANGELOG_ENTRY?.title }),
    );

    unmount();
    expect(cancel).toHaveBeenCalledWith(42);
  });
});
