import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpendView } from "../../src/lib/db/pricing";
import type { Settings } from "../../src/lib/db/stats";
import { keyboardShortcutsEnabled, setKeyboardShortcutsEnabled } from "../../src/lib/shortcuts";
import type { loadHistory } from "../../src/views/History";

const { updateSettings, navigate } = vi.hoisted(() => ({
  updateSettings: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("../../src/lib/client", () => ({
  NAV_FROM_KEY: "nav-from-depth",
  demo: false,
  markInAppNav: vi.fn(),
  navigate,
  route: (path: string) => path,
  actions: {
    settings: {
      update: updateSettings,
    },
    notes: {
      add: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    },
  },
}));

import BagNotes from "../../src/components/bags/BagNotes.svelte";
import Spend from "../../src/components/pricing/Spend.svelte";
import AppSettings from "../../src/components/settings/AppSettings.svelte";
import { initAppNav } from "../../src/scripts/app-nav";
import History from "../../src/views/History.svelte";

const baseSettings = (keyboard_shortcuts_enabled = true): Settings => ({
  weekly_grams: 200,
  other_threshold: 2,
  show_roast_level: true,
  rewind_dismissed: 0,
  rewind_enabled: true,
  up_next_enabled: true,
  coffee_name_enabled: true,
  price_tracking: false,
  currency: "USD",
  agtron_enabled: false,
  keyboard_shortcuts_enabled,
});

beforeEach(() => {
  updateSettings.mockReset();
  updateSettings.mockResolvedValue({ data: baseSettings(), error: null });
  navigate.mockReset();
  setKeyboardShortcutsEnabled(true);
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  setKeyboardShortcutsEnabled(true);
});

describe("keyboard_shortcuts_enabled setting and app-nav shortcuts", () => {
  it("renders a Keyboard shortcuts switch in App preferences and updates live client state immediately", async () => {
    const user = userEvent.setup();
    render(AppSettings, { props: { settings: baseSettings(true) } });

    const toggle = screen.getByRole("switch", { name: "Keyboard shortcuts" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(keyboardShortcutsEnabled()).toBe(true);

    await user.click(toggle);
    expect(updateSettings).toHaveBeenCalledWith({ keyboard_shortcuts_enabled: false });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(keyboardShortcutsEnabled()).toBe(false);

    await user.click(toggle);
    expect(updateSettings).toHaveBeenCalledWith({ keyboard_shortcuts_enabled: true });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(keyboardShortcutsEnabled()).toBe(true);
  });

  it("disables n, o, and / immediately when toggled off and restores them with guards when toggled back on", async () => {
    const user = userEvent.setup();
    const dispose = initAppNav();
    try {
      document.body.innerHTML = `
        <main id="main-content">
          <button type="button" data-up-next-action>Open bag</button>
          <input type="text" aria-label="Note" />
        </main>
      `;
      const upNext = document.querySelector<HTMLButtonElement>("[data-up-next-action]")!;
      vi.spyOn(upNext, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);

      // Render App preferences alongside the active app-nav listener to test live toggle without reload
      render(AppSettings, { props: { settings: baseSettings(true) } });
      const toggle = screen.getByRole("switch", { name: "Keyboard shortcuts" });

      // Turn shortcuts off
      await user.click(toggle);
      expect(keyboardShortcutsEnabled()).toBe(false);
      (document.activeElement as HTMLElement | null)?.blur();

      await user.keyboard("n");
      await user.keyboard("o");
      await user.keyboard("/");
      expect(navigate).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe(upNext);

      // Turn shortcuts back on
      await user.click(toggle);
      expect(keyboardShortcutsEnabled()).toBe(true);
      (document.activeElement as HTMLElement | null)?.blur();

      await user.keyboard("o");
      expect(document.activeElement).toBe(upNext);

      await user.keyboard("n");
      expect(navigate).toHaveBeenCalledWith("/add");

      await user.keyboard("/");
      expect(navigate).toHaveBeenCalledWith("/all");

      // Existing input guard is preserved when shortcuts are on
      navigate.mockClear();
      const input = screen.getByLabelText("Note");
      input.focus();
      await user.keyboard("n/");
      expect(navigate).not.toHaveBeenCalled();

      // Existing non-shortcut-safe form guard is preserved
      const form = document.createElement("form");
      document.querySelector("main")!.appendChild(form);
      input.blur();
      await user.keyboard("n");
      expect(navigate).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });

  it("allows n and / on /all with the History filter form mounted, while blocking focused inputs and open popovers", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/all");
    const main = document.createElement("main");
    document.body.appendChild(main);

    const historyData: Awaited<ReturnType<typeof loadHistory>> = {
      bags: [],
      totalCount: 0,
      filteredCount: 0,
      totalGrams: 0,
      gramsOnHand: 0,
      firstRoast: null,
      page: 1,
      pageSize: 50,
      totalPages: 1,
      options: { roasters: [], origins: [], tags: [], regions: [], producers: [] },
      settings: baseSettings(),
      inNotes: new Set<number>(),
    };

    const dispose = initAppNav();
    try {
      render(History, { target: main, props: { data: historyData, search: "" } });

      const filterForm = main.querySelector("form[data-autosubmit]");
      expect(filterForm?.hasAttribute("data-shortcut-safe")).toBe(true);

      await user.keyboard("n");
      expect(navigate).toHaveBeenCalledWith("/add");

      navigate.mockClear();
      const searchInput = screen.getByLabelText<HTMLInputElement>("Search bags");
      await user.keyboard("/");
      expect(document.activeElement).toBe(searchInput);
      expect(navigate).not.toHaveBeenCalled();

      // Focused search input blocks shortcuts
      await user.keyboard("n");
      expect(navigate).not.toHaveBeenCalled();

      // Focused filter select blocks shortcuts
      const stateSelect = screen.getByLabelText("State", { selector: "select" });
      stateSelect.focus();
      await user.keyboard("n");
      expect(navigate).not.toHaveBeenCalled();
      stateSelect.blur();

      // Open popover blocks shortcuts
      const popover = document.createElement("div");
      popover.setAttribute("popover", "manual");
      document.body.appendChild(popover);
      let popoverOpen = true;
      const origQuerySelector = document.querySelector.bind(document);
      const querySpy = vi.spyOn(document, "querySelector").mockImplementation((sel: string) => {
        if (sel === ":popover-open, dialog:modal") return popoverOpen ? popover : null;
        return origQuerySelector(sel);
      });
      try {
        await user.keyboard("n/");
        expect(navigate).not.toHaveBeenCalled();
        expect(document.activeElement).not.toBe(searchInput);

        // Shortcuts work again once popover closes
        popoverOpen = false;
        await user.keyboard("n");
        expect(navigate).toHaveBeenCalledWith("/add");
      } finally {
        querySpy.mockRestore();
      }
    } finally {
      dispose();
    }
  });

  it("allows n and / on /bags/:id with the new-note form mounted, while keeping the inline note-edit form protected", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/bags/4");
    localStorage.clear();
    const main = document.createElement("main");
    document.body.appendChild(main);

    const dispose = initAppNav();
    try {
      render(BagNotes, {
        target: main,
        props: {
          bag: { id: 4, created_at: "2026-12-01 09:00:00" },
          notes: [{ id: 9, bag_id: 4, body: "Bright citrus", created_at: "2026-12-02T02:05:00.000Z" }],
          timeZone: "America/New_York",
        },
      });

      const newNoteBox = screen.getByLabelText<HTMLTextAreaElement>("New note");
      expect(newNoteBox.form?.hasAttribute("data-shortcut-safe")).toBe(true);

      await user.keyboard("n");
      expect(navigate).toHaveBeenCalledWith("/add");

      navigate.mockClear();
      await user.keyboard("/");
      expect(navigate).toHaveBeenCalledWith("/all");

      // Focused new-note textarea still blocks shortcuts
      navigate.mockClear();
      newNoteBox.focus();
      await user.keyboard("n/");
      expect(navigate).not.toHaveBeenCalled();
      newNoteBox.blur();

      // Opening the inline note-edit form blocks shortcuts even when the textarea is blurred
      await user.click(screen.getByRole("button", { name: /^Edit note/ }));
      const editBox = await waitFor(() =>
        screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" }),
      );
      expect(editBox.form?.hasAttribute("data-shortcut-safe")).toBe(false);
      editBox.blur();

      navigate.mockClear();
      await user.keyboard("n");
      await user.keyboard("/");
      expect(navigate).not.toHaveBeenCalled();

      // Cancelling the inline note-edit form restores shortcuts
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      (document.activeElement as HTMLElement | null)?.blur();

      await user.keyboard("n");
      expect(navigate).toHaveBeenCalledWith("/add");
      navigate.mockClear();
      await user.keyboard("/");
      expect(navigate).toHaveBeenCalledWith("/all");
    } finally {
      dispose();
    }
  });

  it("allows n and / on /stats with the multi-year Spend selector form mounted, while blocking focused select", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/stats");
    const main = document.createElement("main");
    document.body.appendChild(main);

    const spend: SpendView = {
      year: "2026",
      total: 0,
      orders: 0,
      pricedBags: 0,
      per100: 0,
      extrasShare: 0,
      months: Array.from({ length: 12 }, (_, i) => ({
        key: `2026-${String(i + 1).padStart(2, "0")}`,
        label: String(i + 1),
        cents: 0,
      })),
      sellers: [],
      roasterSpend: [],
      roasters: [],
      box: { orders: 0, spent: 0, bags: 0, per100: 0, extrasShare: 0 },
      oneOff: { orders: 0, spent: 0, bags: 0, per100: 0, extrasShare: 0 },
      best: null as unknown as SpendView["best"],
      priciest: null as unknown as SpendView["priciest"],
    };

    const dispose = initAppNav();
    try {
      render(Spend, {
        target: main,
        props: { spend, years: ["2026", "2025", "2024", "2023", "2022"] },
      });

      const yearForm = main.querySelector("form[data-spend-year-form]");
      expect(yearForm).not.toBeNull();
      expect(yearForm?.hasAttribute("data-shortcut-safe")).toBe(true);

      await user.keyboard("n");
      expect(navigate).toHaveBeenCalledWith("/add");

      navigate.mockClear();
      await user.keyboard("/");
      expect(navigate).toHaveBeenCalledWith("/all");

      // Focused year select still blocks shortcuts
      navigate.mockClear();
      const yearSelect = screen.getByLabelText("Spending year");
      yearSelect.focus();
      await user.keyboard("n/");
      expect(navigate).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });
});
