import { cleanup, render } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HelpNav from "../../src/components/help/HelpNav.svelte";
import SettingsNav from "../../src/components/nav/SettingsNav.svelte";
import { setKeyboardShortcutsEnabled } from "../../src/lib/shortcuts";
import { initMobileSheets } from "../../src/scripts/mobile-sheet";

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock("../../src/lib/client", () => ({
  NAV_FROM_KEY: "nav-from-depth",
  demo: false,
  markInAppNav: vi.fn(),
  navigate,
  route: (path: string) => path,
  actions: {
    settings: {
      update: vi.fn(),
    },
  },
}));

import { initAppNav } from "../../src/scripts/app-nav";

function createMatchMediaStub(initialMatches = false) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const mql = {
    get matches() {
      return matches;
    },
    media: "",
    onchange: null,
    addEventListener: vi.fn((type: string, cb: (event: MediaQueryListEvent) => void) => {
      if (type === "change") listeners.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: (event: MediaQueryListEvent) => void) => {
      if (type === "change") listeners.delete(cb);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };
  const stub = vi.fn(() => mql as unknown as MediaQueryList);
  return {
    stub,
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next } as MediaQueryListEvent;
      for (const cb of [...listeners]) cb(event);
    },
  };
}

describe("mobile modal dialog sheets", () => {
  let disposeSheets: (() => void) | undefined;

  beforeEach(() => {
    navigate.mockReset();
    setKeyboardShortcutsEnabled(true);
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    disposeSheets?.();
    disposeSheets = undefined;
    cleanup();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("opens SettingsNav as a modal dialog on mobile, focuses aria-current, and restores focus on close button and Escape", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    render(SettingsNav, { props: { page: "rest" } });
    disposeSheets = initMobileSheets();

    const trigger = document.querySelector<HTMLButtonElement>('[data-sheet-trigger="settings-menu"]')!;
    const dialog = document.getElementById("settings-menu") as HTMLDialogElement;
    const currentLink = dialog.querySelector<HTMLAnchorElement>('a[aria-current="page"]')!;
    const scrollSpy = vi.spyOn(currentLink, "scrollIntoView").mockImplementation(() => {});
    const showModalSpy = vi.spyOn(dialog, "showModal");

    expect(dialog.tagName).toBe("DIALOG");
    expect(dialog.getAttribute("aria-labelledby")).toBe("settings-menu-title");
    expect(dialog.dataset.sheetBreakpoint).toBe("48rem");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    trigger.click();

    expect(showModalSpy).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });
    expect(document.activeElement).toBe(currentLink);

    // Dismiss via in-sheet close button restores focus to trigger
    const closeBtn = dialog.querySelector<HTMLButtonElement>("[data-sheet-close]")!;
    closeBtn.click();
    expect(dialog.open).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);

    // Re-open and dismiss via Escape / native close restores focus to trigger
    trigger.click();
    expect(dialog.open).toBe(true);
    dialog.close();
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on backdrop click outside dialog bounds and keeps open when clicking inside dialog surface", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    render(HelpNav, { props: { current: "rest-windows" } });
    disposeSheets = initMobileSheets();

    const trigger = document.querySelector<HTMLButtonElement>('[data-sheet-trigger="help-menu"]')!;
    const dialog = document.getElementById("help-menu") as HTMLDialogElement;
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 200,
      right: 375,
      bottom: 812,
      width: 375,
      height: 612,
      x: 0,
      y: 200,
      toJSON: () => ({}),
    });

    trigger.click();
    expect(dialog.open).toBe(true);

    // Click inside dialog padding stays open
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 250 }));
    expect(dialog.open).toBe(true);

    // Click on backdrop above the bottom sheet closes and restores focus
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 50 }));
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("closes without restoring focus on link navigation, desktop resize, or astro:before-swap", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    render(HelpNav, { props: { current: "rest-windows" } });
    disposeSheets = initMobileSheets();

    const trigger = document.querySelector<HTMLButtonElement>('[data-sheet-trigger="help-menu"]')!;
    const dialog = document.getElementById("help-menu") as HTMLDialogElement;
    const otherLink = dialog.querySelector<HTMLAnchorElement>('a[href="/help"]')!;

    // Link click closes without restoring focus to trigger
    trigger.click();
    expect(dialog.open).toBe(true);
    otherLink.addEventListener("click", (e) => e.preventDefault());
    otherLink.click();
    expect(dialog.open).toBe(false);
    expect(document.activeElement).not.toBe(trigger);

    // Desktop breakpoint crossing closes without restoring focus
    trigger.click();
    expect(dialog.open).toBe(true);
    media.setMatches(true);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).not.toBe(trigger);

    // Does not open as modal when already at desktop breakpoint
    trigger.click();
    expect(dialog.open).toBe(false);

    // Back on mobile: astro:before-swap closes open sheet without restoring focus
    media.setMatches(false);
    trigger.click();
    expect(dialog.open).toBe(true);
    document.dispatchEvent(new Event("astro:before-swap"));
    expect(dialog.open).toBe(false);
    expect(document.activeElement).not.toBe(trigger);
  });

  it("focuses the first focusable control when no aria-current link exists", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    document.body.innerHTML = `
      <button type="button" data-sheet-trigger="filter-sheet">Filters</button>
      <dialog id="filter-sheet" data-mobile-sheet data-sheet-breakpoint="40rem">
        <button type="button" data-sheet-close>Close</button>
        <select name="state"><option value="">State</option></select>
      </dialog>
    `;
    disposeSheets = initMobileSheets();

    const trigger = document.querySelector<HTMLButtonElement>("[data-sheet-trigger]")!;
    const closeBtn = document.querySelector<HTMLButtonElement>("[data-sheet-close]")!;
    trigger.click();

    expect(document.activeElement).toBe(closeBtn);
  });

  it("suppresses app-nav single-key shortcuts while a modal dialog sheet is open", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    document.body.innerHTML = `
      <main id="main-content">
        <button type="button" data-sheet-trigger="filter-sheet">Filters</button>
        <dialog id="filter-sheet" data-mobile-sheet data-sheet-breakpoint="40rem">
          <button type="button" data-sheet-close>Close</button>
        </dialog>
      </main>
    `;
    const disposeNav = initAppNav();
    disposeSheets = initMobileSheets();

    try {
      const trigger = document.querySelector<HTMLButtonElement>("[data-sheet-trigger]")!;
      const dialog = document.getElementById("filter-sheet") as HTMLDialogElement;
      trigger.click();
      expect(dialog.open).toBe(true);

      // Stub querySelector for :modal if happy-dom does not implement :modal pseudo-class
      const origQuerySelector = document.querySelector.bind(document);
      const qsSpy = vi.spyOn(document, "querySelector").mockImplementation((sel: string) => {
        if (sel === ":popover-open, dialog:modal") return dialog.open ? dialog : null;
        return origQuerySelector(sel);
      });

      document.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
      expect(navigate).not.toHaveBeenCalled();

      dialog.close();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
      expect(navigate).toHaveBeenCalledWith("/add");
      qsSpy.mockRestore();
    } finally {
      disposeNav();
    }
  });
});
