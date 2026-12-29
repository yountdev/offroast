import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Settings } from "../../src/lib/db/stats";
import { keyboardShortcutsEnabled, setKeyboardShortcutsEnabled } from "../../src/lib/shortcuts";

const { updateSettings, navigate } = vi.hoisted(() => ({
  updateSettings: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("../../src/lib/client", () => ({
  NAV_FROM_KEY: "nav-from-depth",
  demo: false,
  markInAppNav: vi.fn(),
  navigate,
  actions: {
    settings: {
      update: updateSettings,
    },
  },
}));

import AppSettings from "../../src/components/settings/AppSettings.svelte";
import { initAppNav } from "../../src/scripts/app-nav";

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
});
