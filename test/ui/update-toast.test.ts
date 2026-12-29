import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LATEST_CHANGELOG_ENTRY } from "../../src/data/changelog";
import { localizeBuildTimes } from "../../src/lib/build-time";
import { dismissToasts, initToastHost, notifyIfUpdated, showToast } from "../../src/lib/toast";
import { guardUnsavedChanges } from "../../src/lib/unsaved";
import { actions } from "../helpers/astro-actions";

const KEY = "offroast-build";

function getToasts(): HTMLLIElement[] {
  return [...document.querySelectorAll<HTMLLIElement>("[data-toast]")];
}

function getToastParts(el: HTMLLIElement) {
  return {
    id: el.dataset.toastId,
    title: el.querySelector<HTMLElement>("[data-toast-title]")?.textContent,
    description: el.querySelector<HTMLElement>("[data-toast-description]")?.textContent,
    action: el.querySelector<HTMLButtonElement>("[data-toast-action]"),
    close: el.querySelector<HTMLButtonElement>("[data-toast-close]"),
    duration: el.style.getPropertyValue("--toast-duration"),
  };
}

beforeEach(() => {
  localStorage.clear();
  dismissToasts();
  document.body.innerHTML = `<section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
});

afterEach(() => {
  dismissToasts();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("notifyIfUpdated", () => {
  it("records the version on first visit without toasting", () => {
    notifyIfUpdated({ version: "1.2.0", commit: "aaaaaaa", preview: false });
    expect(localStorage.getItem(KEY)).toBe("1.2.0");
    expect(getToasts()).toHaveLength(0);
  });

  it("announces only minor or major releases in prod, with the latest feature", () => {
    localStorage.setItem(KEY, "1.2.0");
    notifyIfUpdated({ version: "1.2.0", commit: "bbbbbbb", preview: false });
    notifyIfUpdated({ version: "1.2.4", commit: "bbbbbbb", preview: false });
    expect(getToasts()).toHaveLength(0);

    notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    expect(localStorage.getItem(KEY)).toBe("1.3.0");
    const toasts = getToasts();
    expect(toasts).toHaveLength(1);
    const parts = getToastParts(toasts[0]);
    expect(parts.id).toBe("app-updated");
    expect(parts.title).toBe("v1.3.0");
    expect(parts.description).toBe(LATEST_CHANGELOG_ENTRY?.title);
    expect(parts.duration).toBe("6000ms");
    expect(toasts[0].classList.contains("offroast-toast-release")).toBe(true);
    expect(parts.action?.textContent).toBe("Changelog");
  });

  it("stays silent in prod if the latest changelog entry was already seen", () => {
    localStorage.setItem(KEY, "1.2.0");
    if (LATEST_CHANGELOG_ENTRY) localStorage.setItem("offroast:changelog-seen", LATEST_CHANGELOG_ENTRY.id);
    notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    expect(getToasts()).toHaveLength(0);
    expect(localStorage.getItem(KEY)).toBe("1.3.0");
  });

  it("announces dev/preview updates on build number change with commit+build", () => {
    localStorage.setItem(KEY, "aaaaaaa+1");
    notifyIfUpdated({ version: "1.3.0-dev", commit: "aaaaaaa", build: "2", preview: true });
    expect(localStorage.getItem(KEY)).toBe("aaaaaaa+2");
    const toasts = getToasts();
    expect(toasts).toHaveLength(1);
    const parts = getToastParts(toasts[0]);
    expect(parts.id).toBe("app-updated");
    expect(parts.title).toBe("Updated to aaaaaaa+2");
    expect(parts.description).toBeUndefined();
  });

  it("stays silent on a rollback and keeps the higher version", () => {
    localStorage.setItem(KEY, "1.4.0");
    notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    expect(getToasts()).toHaveLength(0);
    expect(localStorage.getItem(KEY)).toBe("1.4.0");
  });

  it("waits while another toast is showing", () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, "1.2.0");
    const other = document.body.appendChild(document.createElement("li"));
    other.setAttribute("data-toast", "");
    notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    expect(document.querySelector('[data-toast-id="app-updated"]')).toBeNull();
    other.remove();
    vi.advanceTimersByTime(5000);
    expect(document.querySelector('[data-toast-id="app-updated"]')).not.toBeNull();
  });

  it("keys off commit SHA and build on previews", () => {
    localStorage.setItem(KEY, "aaaaaaa+1");
    notifyIfUpdated({ version: "1.2.0-dev", commit: "bbbbbbb", preview: true });
    expect(localStorage.getItem(KEY)).toBe("bbbbbbb+1");
    const toasts = getToasts();
    expect(toasts).toHaveLength(1);
    const parts = getToastParts(toasts[0]);
    expect(parts.id).toBe("app-updated");
    expect(parts.title).toBe("Updated to bbbbbbb+1");
    expect(parts.description).toBeUndefined();
    expect(parts.duration).toBe("6000ms");
  });

  it("cancels a pending retry", () => {
    vi.useFakeTimers();
    localStorage.setItem(KEY, "1.2.0");
    const other = document.body.appendChild(document.createElement("li"));
    other.setAttribute("data-toast", "");
    const cancel = notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
    cancel();
    other.remove();
    vi.advanceTimersByTime(20000);
    expect(document.querySelector('[data-toast-id="app-updated"]')).toBeNull();
  });

  describe("on a phone", () => {
    beforeEach(() => {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query }));
    });

    it("stays silent for a minor release and remembers it", () => {
      localStorage.setItem(KEY, "1.2.0");
      notifyIfUpdated({ version: "1.3.0", commit: "ccccccc", preview: false });
      expect(getToasts()).toHaveLength(0);
      expect(localStorage.getItem(KEY)).toBe("1.3.0");
    });

    it("announces a major (breaking) release", () => {
      localStorage.setItem(KEY, "1.9.0");
      notifyIfUpdated({ version: "2.0.0", commit: "ccccccc", preview: false });
      const toasts = getToasts();
      expect(toasts).toHaveLength(1);
      expect(getToastParts(toasts[0])).toMatchObject({ id: "app-updated", title: "v2.0.0" });
    });

    it("stays silent on previews", () => {
      localStorage.setItem(KEY, "aaaaaaa");
      notifyIfUpdated({ version: "1.2.0-dev", commit: "bbbbbbb", preview: true });
      expect(getToasts()).toHaveLength(0);
    });
  });

  it("skips unknown commits and placeholder versions", () => {
    notifyIfUpdated({ version: "1.2.0-dev", commit: "unknown", preview: true });
    notifyIfUpdated({ version: "0.0.0", commit: "aaaaaaa", preview: false });
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(getToasts()).toHaveLength(0);
  });

  it("invokes requestIdleCallback bound to window and cleans up on dispose", () => {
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

    const dispose = initToastHost();
    vi.advanceTimersByTime(3000);
    expect(ric).toHaveBeenCalledTimes(1);

    pending!({ didTimeout: false, timeRemaining: () => 50 });
    const toasts = getToasts();
    expect(toasts).toHaveLength(1);
    expect(getToastParts(toasts[0])).toMatchObject({
      id: "app-updated",
      title: "v1.5.0-test",
      description: LATEST_CHANGELOG_ENTRY?.title,
    });

    dispose();
    expect(cancel).toHaveBeenCalledWith(42);
  });
});

describe("showToast", () => {
  it("bounds undo toasts to 8000ms with a countdown bar style and auto-dismisses", () => {
    vi.useFakeTimers();
    showToast("El Paraiso opened.", {
      undo: { type: "state", id: 7, state: "sealed", opened_on: null, emptied_on: null },
    });

    const toasts = getToasts();
    expect(toasts).toHaveLength(1);
    const toastEl = toasts[0];
    const parts = getToastParts(toastEl);
    expect(parts.id).toBe("bag-7");
    expect(parts.title).toBe("Opened");
    expect(parts.description).toBe("El Paraiso");
    expect(parts.action?.textContent).toBe("Undo");
    expect(parts.duration).toBe("8000ms");
    expect(toastEl.classList.contains("offroast-toast-open")).toBe(true);
    expect(toastEl.classList.contains("offroast-toast-persistent")).toBe(false);
    expect(toastEl.getAttribute("role")).toBeNull();
    expect(toastEl.getAttribute("aria-live")).toBeNull();
    expect(toastEl.getAttribute("aria-atomic")).toBeNull();
    expect(document.querySelector('[data-toast-live="polite"]')?.textContent).toBe("Opened: El Paraiso");

    vi.advanceTimersByTime(7999);
    expect(getToasts()).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(getToasts()).toHaveLength(0);
  });

  it("pauses the 8000ms undo toast timer on hover and focus and resumes afterward", () => {
    vi.useFakeTimers();
    const dispose = initToastHost();
    try {
      showToast("El Paraiso thawed.", {
        undo: { type: "freeze", id: 8 },
      });
      const list = document.querySelector<HTMLOListElement>("[data-toast-list]")!;
      const undoBtn = list.querySelector<HTMLButtonElement>("[data-toast-action]")!;
      const outside = document.createElement("button");
      document.body.appendChild(outside);

      vi.advanceTimersByTime(3000);
      list.dispatchEvent(new MouseEvent("mouseenter"));
      vi.advanceTimersByTime(10000);
      expect(getToasts()).toHaveLength(1);

      list.dispatchEvent(new MouseEvent("mouseleave"));
      vi.advanceTimersByTime(2000);
      undoBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: outside }));
      vi.advanceTimersByTime(10000);
      expect(getToasts()).toHaveLength(1);

      undoBtn.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
      vi.advanceTimersByTime(2999);
      expect(getToasts()).toHaveLength(1);

      vi.advanceTimersByTime(1);
      expect(getToasts()).toHaveLength(0);
      outside.remove();
    } finally {
      dispose();
    }
  });

  it("never reloads an unrelated route or dirty form when clicking Undo outside Board", async () => {
    actions.bags.freeze = vi.fn().mockResolvedValue({ data: { ok: true } });
    const reload = vi.spyOn(location, "reload").mockImplementation(() => {});
    const originalPath = location.pathname + location.search + location.hash;

    try {
      history.replaceState(null, "", "/");
      showToast("Las Flores thawed.", {
        undo: { type: "freeze", id: 21 },
      });

      // Navigate to an unrelated form route before clicking Undo.
      history.replaceState(null, "", "/add");
      const undoBtn = getToastParts(getToasts()[0]).action!;
      undoBtn.click();

      await vi.waitFor(() => expect(actions.bags.freeze).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(getToastParts(getToasts()[0]).title).toBe("Undone."));
      expect(reload).not.toHaveBeenCalled();

      // Even on the originating route, a dirty form with unsaved changes must not reload.
      dismissToasts();
      const unguard = guardUnsavedChanges(() => true);
      try {
        showToast("Las Flores thawed.", {
          undo: { type: "freeze", id: 22 },
        });
        getToastParts(getToasts()[0]).action!.click();

        await vi.waitFor(() => expect(actions.bags.freeze).toHaveBeenCalledTimes(2));
        await vi.waitFor(() => expect(getToastParts(getToasts()[0]).title).toBe("Undone."));
        expect(reload).not.toHaveBeenCalled();
      } finally {
        unguard();
      }
    } finally {
      history.replaceState(null, "", originalPath);
    }
  });

  it("keeps standard, link, and error toast durations, live announcements, and timer styles", () => {
    showToast("Undone.");
    showToast("Saved.", { link: { label: "View", href: "/bags/1" } });
    showToast("Couldn’t save.", { error: true });

    const [standard, link, error] = getToasts();
    expect(getToastParts(standard)).toMatchObject({
      title: "Undone.",
      duration: "4500ms",
    });
    expect(standard.classList.contains("offroast-toast-open")).toBe(true);
    expect(standard.getAttribute("role")).toBeNull();

    expect(getToastParts(link)).toMatchObject({
      title: "Saved.",
      duration: "6000ms",
    });
    expect(link.classList.contains("offroast-toast-open")).toBe(true);
    expect(getToastParts(link).action?.textContent).toBe("View");
    expect(document.querySelector('[data-toast-live="polite"]')?.textContent).toBe("Saved.");

    expect(getToastParts(error)).toMatchObject({
      title: "Error",
      description: "Couldn’t save.",
      duration: "6500ms",
    });
    expect(error.classList.contains("offroast-toast-error")).toBe(true);
    expect(error.getAttribute("role")).toBeNull();
    expect(document.querySelector('[data-toast-live="assertive"]')?.textContent).toBe("Error: Couldn’t save.");
  });

  it("respects an explicit duration override on undo toasts", () => {
    showToast("El Paraiso opened.", {
      undo: { type: "thaw", id: 9 },
      duration: 12000,
    });

    const [toastEl] = getToasts();
    expect(getToastParts(toastEl)).toMatchObject({
      id: "bag-9",
      title: "Opened",
      duration: "12000ms",
    });
    expect(toastEl.classList.contains("offroast-toast-open")).toBe(true);
    expect(toastEl.classList.contains("offroast-toast-persistent")).toBe(false);
  });

  it("deduplicates by id, caps visible toasts at 4, and dismisses via close or dismissToasts", () => {
    showToast("El Paraiso opened.", { id: "bag-1" });
    showToast("El Paraiso frozen.", { id: "bag-1" });
    expect(getToasts()).toHaveLength(1);
    expect(getToastParts(getToasts()[0]).title).toBe("Frozen");

    showToast("Second");
    showToast("Third");
    showToast("Fourth");
    showToast("Fifth");
    expect(getToasts()).toHaveLength(4);
    expect(getToasts().map((el) => getToastParts(el).title)).toEqual(["Second", "Third", "Fourth", "Fifth"]);

    getToastParts(getToasts()[0]).close?.click();
    expect(getToasts()).toHaveLength(3);

    dismissToasts();
    expect(getToasts()).toHaveLength(0);
  });

  it("does not force green open tone on generic thawed messages and honors explicit resulting-state tones", () => {
    showToast("Las Flores Sidra thawed.");
    showToast("El Paraiso thawed.", { tone: "sealed" });
    showToast("Worka thawed.", { tone: "open" });
    showToast("Kamwangi AA thawed and marked sealed.");

    const [generic, sealedExplicit, openExplicit, thawSealed] = getToasts();
    expect(generic.classList.contains("offroast-toast-open")).toBe(false);
    expect(generic.classList.contains("offroast-toast-default")).toBe(true);
    expect(getToastParts(generic)).toMatchObject({ title: "Thawed", description: "Las Flores Sidra" });

    expect(sealedExplicit.classList.contains("offroast-toast-sealed")).toBe(true);
    expect(openExplicit.classList.contains("offroast-toast-open")).toBe(true);
    expect(thawSealed.classList.contains("offroast-toast-sealed")).toBe(true);
    expect(getToastParts(thawSealed)).toMatchObject({ title: "Thawed", description: "Kamwangi AA" });
  });
});

describe("localizeBuildTimes", () => {
  it("formats time[data-build-time] elements using their datetime attribute", () => {
    const time = document.createElement("time");
    time.setAttribute("data-build-time", "");
    time.dateTime = "2026-12-27T16:30:00.000Z";
    time.textContent = "placeholder";
    document.body.appendChild(time);

    localizeBuildTimes();
    expect(time.textContent).not.toBe("placeholder");
    expect(time.textContent).toContain("2026");
  });
});
