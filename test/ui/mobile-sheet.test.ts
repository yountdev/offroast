import { createRawSnippet } from "svelte";
import MobileSheet from "../../src/components/MobileSheet.svelte";
import { cleanup, render } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HelpNav from "../../src/components/help/HelpNav.svelte";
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

  it("opens HelpNav as a modal dialog on mobile, focuses aria-current, and restores focus on close button and Escape", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    render(HelpNav, { props: { current: "rest-windows" } });
    disposeSheets = initMobileSheets();

    const trigger = document.querySelector<HTMLButtonElement>('[data-sheet-trigger="help-menu"]')!;
    const sheet = document.getElementById("help-menu")!;
    const originalParent = sheet.parentNode;
    const currentLink = sheet.querySelector<HTMLAnchorElement>('a[aria-current="page"]')!;
    const scrollSpy = vi.spyOn(currentLink, "scrollIntoView").mockImplementation(() => {});
    const onSheetClose = vi.fn();
    sheet.addEventListener("close", onSheetClose);

    expect(sheet.tagName).toBe("DIV");
    expect(sheet.getAttribute("role")).toBeNull();
    expect(sheet.getAttribute("data-sheet-labelledby")).toBe("help-menu-title");
    expect(sheet.getAttribute("aria-labelledby")).toBeNull();
    expect(sheet.dataset.sheetBreakpoint).toBe("64rem");
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    let roleDuringShowModal: string | null = "unset";
    let labelledByDuringShowModal: string | null = null;
    const origShowModal = HTMLDialogElement.prototype.showModal;
    const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (
      this: HTMLDialogElement,
    ) {
      roleDuringShowModal = this.getAttribute("role");
      labelledByDuringShowModal = this.getAttribute("aria-labelledby");
      return origShowModal.call(this);
    });

    try {
      trigger.click();

      const dialog = document.querySelector<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]")!;
      expect(showModalSpy).toHaveBeenCalledOnce();
      expect(dialog).not.toBeNull();
      expect(dialog.parentNode).toBe(originalParent);
      expect(sheet.parentNode).toBe(dialog);
      expect(roleDuringShowModal).toBeNull();
      expect(labelledByDuringShowModal).toBe("help-menu-title");
      expect(dialog.open).toBe(true);
      expect(dialog.getAttribute("role")).toBeNull();
      expect(dialog.getAttribute("aria-labelledby")).toBe("help-menu-title");
      expect(sheet.getAttribute("role")).toBeNull();
      expect(sheet.getAttribute("aria-labelledby")).toBeNull();
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });
      expect(document.activeElement).toBe(currentLink);

      // Dismiss via in-sheet close button unwraps dialog, dispatches close on sheet, and restores focus to trigger
      const closeBtn = sheet.querySelector<HTMLButtonElement>("[data-sheet-close]")!;
      closeBtn.click();
      expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
      expect(sheet.parentNode).toBe(originalParent);
      expect(sheet.getAttribute("role")).toBeNull();
      expect(sheet.getAttribute("aria-labelledby")).toBeNull();
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(trigger);
      expect(onSheetClose).toHaveBeenCalledTimes(1);

      // Re-open and dismiss via Escape / native close unwraps dialog and restores focus to trigger
      trigger.click();
      const reopened = document.querySelector<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]")!;
      expect(reopened.open).toBe(true);
      expect(reopened.getAttribute("role")).toBeNull();
      expect(reopened.getAttribute("aria-labelledby")).toBe("help-menu-title");
      reopened.close();
      expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
      expect(sheet.parentNode).toBe(originalParent);
      expect(sheet.getAttribute("role")).toBeNull();
      expect(sheet.getAttribute("aria-labelledby")).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(onSheetClose).toHaveBeenCalledTimes(2);
    } finally {
      showModalSpy.mockRestore();
    }
  });

  it("closes on backdrop click outside dialog bounds and keeps open when clicking inside dialog surface", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    render(HelpNav, { props: { current: "rest-windows" } });
    disposeSheets = initMobileSheets();

    const trigger = document.querySelector<HTMLButtonElement>('[data-sheet-trigger="help-menu"]')!;
    const sheet = document.getElementById("help-menu")!;
    const originalParent = sheet.parentNode;

    trigger.click();
    const dialog = document.querySelector<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]")!;
    expect(dialog.open).toBe(true);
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

    // Click inside dialog padding stays open
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 250 }));
    expect(dialog.open).toBe(true);
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBe(dialog);

    // Click on backdrop above the bottom sheet closes, unwraps, and restores focus
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 50 }));
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
    expect(sheet.parentNode).toBe(originalParent);
    expect(sheet.getAttribute("role")).toBeNull();
    expect(sheet.getAttribute("aria-labelledby")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes without restoring focus on link navigation, desktop resize, or astro:before-swap", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    render(HelpNav, { props: { current: "rest-windows" } });
    disposeSheets = initMobileSheets();

    const trigger = document.querySelector<HTMLButtonElement>('[data-sheet-trigger="help-menu"]')!;
    const sheet = document.getElementById("help-menu")!;
    const originalParent = sheet.parentNode;
    const otherLink = sheet.querySelector<HTMLAnchorElement>('a[href="/help"]')!;

    // Link click closes without restoring focus to trigger and unwraps dialog
    trigger.click();
    const firstDialog = document.querySelector<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]")!;
    expect(firstDialog.open).toBe(true);
    expect(firstDialog.getAttribute("role")).toBeNull();
    expect(firstDialog.getAttribute("aria-labelledby")).toBe("help-menu-title");
    otherLink.addEventListener("click", (e) => e.preventDefault());
    otherLink.click();
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
    expect(sheet.parentNode).toBe(originalParent);
    expect(sheet.getAttribute("role")).toBeNull();
    expect(sheet.getAttribute("aria-labelledby")).toBeNull();
    expect(document.activeElement).not.toBe(trigger);

    // Desktop breakpoint crossing closes without restoring focus and unwraps dialog
    trigger.click();
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")?.hasAttribute("open")).toBe(true);
    media.setMatches(true);
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
    expect(sheet.parentNode).toBe(originalParent);
    expect(sheet.getAttribute("role")).toBeNull();
    expect(sheet.getAttribute("aria-labelledby")).toBeNull();
    expect(document.activeElement).not.toBe(trigger);

    // Does not open as modal when already at desktop breakpoint
    trigger.click();
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
    expect(sheet.getAttribute("role")).toBeNull();
    expect(sheet.getAttribute("aria-labelledby")).toBeNull();

    // Back on mobile: astro:before-swap closes open sheet without restoring focus and unwraps dialog
    media.setMatches(false);
    trigger.click();
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")?.hasAttribute("open")).toBe(true);
    document.dispatchEvent(new Event("astro:before-swap"));
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
    expect(sheet.parentNode).toBe(originalParent);
    expect(sheet.getAttribute("role")).toBeNull();
    expect(sheet.getAttribute("aria-labelledby")).toBeNull();
    expect(document.activeElement).not.toBe(trigger);

    // Disposing while a sheet is open also closes and unwraps dialog
    trigger.click();
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")?.hasAttribute("open")).toBe(true);
    disposeSheets();
    disposeSheets = undefined;
    expect(document.querySelector("dialog[data-mobile-sheet-dialog]")).toBeNull();
    expect(sheet.parentNode).toBe(originalParent);
    expect(sheet.getAttribute("role")).toBeNull();
    expect(sheet.getAttribute("aria-labelledby")).toBeNull();
  });

  it("focuses the first focusable control when no aria-current link exists", () => {
    const media = createMatchMediaStub(false);
    vi.stubGlobal("matchMedia", media.stub);

    document.body.innerHTML = `
      <button type="button" data-sheet-trigger="filter-sheet">Filters</button>
      <div id="filter-sheet" data-mobile-sheet data-sheet-breakpoint="40rem">
        <button type="button" data-sheet-close>Close</button>
        <select name="state"><option value="">State</option></select>
      </div>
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
        <div id="filter-sheet" data-mobile-sheet data-sheet-breakpoint="40rem">
          <button type="button" data-sheet-close>Close</button>
        </div>
      </main>
    `;
    const disposeNav = initAppNav();
    disposeSheets = initMobileSheets();

    try {
      const trigger = document.querySelector<HTMLButtonElement>("[data-sheet-trigger]")!;
      trigger.click();
      const dialog = document.querySelector<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]")!;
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

it("takes the open dialog with it when the component is removed", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const dispose = initMobileSheets();
  const view = render(MobileSheet, {
    id: "gone-sheet",
    title: "Gone",
    breakpoint: "40rem",
    children: createRawSnippet(() => ({ render: () => "<p>Body</p>" })),
  });
  const trigger = document.createElement("button");
  trigger.dataset.sheetTrigger = "gone-sheet";
  document.body.appendChild(trigger);
  trigger.click();
  expect(document.querySelector("dialog[open]")).not.toBeNull();
  view.unmount();
  expect(document.querySelector("dialog")).toBeNull();
  dispose();
  trigger.remove();
  vi.unstubAllGlobals();
});
