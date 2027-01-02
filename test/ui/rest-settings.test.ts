import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import RestWindowSettings from "../../src/components/rest/RestWindowSettings.svelte";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";
import { actions } from "../helpers/astro-actions";

const ENABLED = { ...DEFAULT_REST_CONFIG, enabled: true };

afterEach(() => {
  cleanup();
  delete actions.settings;
});

it("shows and hides the level table and decaf setting immediately after saving the master switch", async () => {
  const setRestEnabled = vi.fn().mockResolvedValue({ data: { ok: true } });
  actions.settings = { setRestEnabled };
  render(RestWindowSettings, {
    initial: { ...DEFAULT_REST_CONFIG, enabled: false },
    defaults: DEFAULT_REST_CONFIG,
  });
  const toggle = screen.getByRole("switch");
  const heading = () => screen.queryByRole("heading", { name: "Ready and peak by roast level" });
  expect(heading()).toBeNull();
  await fireEvent.click(toggle);
  expect(setRestEnabled).toHaveBeenCalledWith({ enabled: true });
  expect(heading()).not.toBeNull();
  await fireEvent.click(toggle);
  expect(setRestEnabled).toHaveBeenCalledWith({ enabled: false });
  expect(heading()).toBeNull();
});

it("stages defaults, restores pending edits on cancel or discard, guards unload and only writes on Save", async () => {
  const updateRest = vi.fn().mockResolvedValue({ data: DEFAULT_REST_CONFIG });
  actions.settings = { updateRest };
  const initial = structuredClone(ENABLED);
  initial.windows.ultralight.peak_end = 110;
  render(RestWindowSettings, { initial, defaults: DEFAULT_REST_CONFIG });

  const peakEnd = screen.getByLabelText("Ultralight peak to (days)") as HTMLInputElement;
  await fireEvent.input(peakEnd, { target: { value: "120" } });

  const ev = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);

  await fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(peakEnd.value).toBe("110");

  await fireEvent.input(peakEnd, { target: { value: "120" } });
  const reset = screen.getByRole("button", { name: "Reset to defaults" });
  await fireEvent.click(reset);
  expect(peakEnd.value).toBe("98");
  await fireEvent.click(screen.getByRole("button", { name: "Cancel reset" }));
  expect(peakEnd.value).toBe("120");
  await fireEvent.click(reset);
  expect(updateRest).not.toHaveBeenCalled();
  await fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(updateRest).toHaveBeenCalledWith({ windows: DEFAULT_REST_CONFIG.windows, decaf: DEFAULT_REST_CONFIG.decaf });
  expect(screen.queryByRole("button", { name: "Cancel reset" })).toBeNull();
});

it("shows toggle errors directly below the master switch even when disabling fails", async () => {
  const setRestEnabled = vi.fn().mockResolvedValue({ error: { message: "Could not disable." } });
  actions.settings = { setRestEnabled };
  render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });
  const toggle = screen.getByRole("switch");
  await fireEvent.click(toggle);
  const alert = await screen.findByText("Could not disable.", { selector: '#rest-toggle-error[role="alert"]' });
  expect(alert.textContent).toBe("Could not disable.");
  expect(toggle.getAttribute("aria-describedby")).toBe("rest-toggle-hint rest-toggle-error");
});

it("clears the reset banner on manual edit and prevents concurrent master-switch toggles", async () => {
  const pending = Promise.withResolvers<{ data: { ok: boolean } }>();
  const setRestEnabled = vi.fn().mockReturnValue(pending.promise);
  actions.settings = { setRestEnabled };
  const initial = structuredClone(ENABLED);
  initial.windows.ultralight.peak_end = 110;
  render(RestWindowSettings, { initial, defaults: DEFAULT_REST_CONFIG });

  await fireEvent.click(screen.getByRole("button", { name: "Reset to defaults" }));
  expect(screen.getByRole("button", { name: "Cancel reset" })).toBeTruthy();

  const peakEnd = screen.getByLabelText("Ultralight peak to (days)");
  await fireEvent.input(peakEnd, { target: { value: "105" } });
  expect(screen.queryByRole("button", { name: "Cancel reset" })).toBeNull();
  expect(screen.getByRole("button", { name: "Discard changes" })).toBeTruthy();

  const toggle = screen.getByRole("switch");
  await fireEvent.click(toggle);
  await fireEvent.click(toggle);
  expect(setRestEnabled).toHaveBeenCalledTimes(1);
  pending.resolve({ data: { ok: true } });
});

it("focuses the first invalid milestone on save and never writes invalid windows", async () => {
  const updateRest = vi.fn();
  actions.settings = { updateRest };
  render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });
  const peakEnd = screen.getByLabelText("Ultralight peak to (days)");
  const save = screen.getByRole("button", { name: "Save" });
  for (const [value, message] of [
    ["", "0 to 730"],
    ["50", "on or after day 56"],
  ]) {
    await fireEvent.input(peakEnd, { target: { value } });
    await fireEvent.click(save);
    expect(document.activeElement).toBe(peakEnd);
    expect(peakEnd.getAttribute("aria-describedby")).toBe("ultralight-rest-error");
    expect(document.getElementById("ultralight-rest-error")?.textContent).toContain(message);
  }
  expect(updateRest).not.toHaveBeenCalled();
});

it("saves decaf on its own with the saved windows", async () => {
  const updateRest = vi.fn().mockResolvedValue({ data: {} });
  actions.settings = { updateRest };
  render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });
  await fireEvent.input(screen.getByLabelText("Ultralight peak to (days)"), { target: { value: "120" } });
  const decaf = screen.getByLabelText(/Decaf rests sooner/);
  await fireEvent.input(decaf, { target: { value: "30" } });
  await fireEvent.change(decaf);
  expect(updateRest).toHaveBeenCalledWith({ windows: DEFAULT_REST_CONFIG.windows, decaf: { start: 30 } });
  expect((await screen.findByText("Saved")).getAttribute("role")).toBe("status");
});

describe("RestWindowSettings opt-in callout", () => {
  const calloutCopy = "Rest windows are rough estimates, not a measure of your coffee.";

  it("hides the opt-in callout when rest windows are enabled", () => {
    render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });

    expect(screen.queryByText(calloutCopy)).toBeNull();
    expect(screen.getByRole("switch", { name: "Use rest windows" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("heading", { name: "Ready and peak by roast level" })).toBeTruthy();
  });

  it("shows the opt-in callout when rest windows are disabled", () => {
    render(RestWindowSettings, {
      initial: { ...DEFAULT_REST_CONFIG, enabled: false },
      defaults: DEFAULT_REST_CONFIG,
    });

    expect(screen.getByText(calloutCopy)).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Use rest windows" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("heading", { name: "Ready and peak by roast level" })).toBeNull();
  });

  it("reveals the opt-in callout when toggled off while keeping focus on the switch, and hides it again when toggled back on", async () => {
    const user = userEvent.setup();
    const setRestEnabled = vi.fn().mockResolvedValue({ data: { ok: true } });
    actions.settings = { setRestEnabled };
    render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });

    const toggle = screen.getByRole("switch", { name: "Use rest windows" });
    expect(screen.queryByText(calloutCopy)).toBeNull();

    await user.click(toggle);
    await vi.waitFor(() => {
      expect(screen.getByText(calloutCopy)).toBeTruthy();
    });
    expect(setRestEnabled).toHaveBeenCalledWith({ enabled: false });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(document.activeElement).toBe(toggle);
    expect(screen.queryByRole("heading", { name: "Ready and peak by roast level" })).toBeNull();

    await user.click(toggle);
    await vi.waitFor(() => {
      expect(screen.queryByText(calloutCopy)).toBeNull();
    });
    expect(setRestEnabled).toHaveBeenCalledWith({ enabled: true });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("heading", { name: "Ready and peak by roast level" })).toBeTruthy();
  });

  it("keeps the opt-in callout hidden if turning rest windows off returns an error", async () => {
    const user = userEvent.setup();
    const setRestEnabled = vi.fn().mockResolvedValue({ error: { message: "Couldn’t save." } });
    actions.settings = { setRestEnabled };
    render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });

    const toggle = screen.getByRole("switch", { name: "Use rest windows" });
    await user.click(toggle);

    await vi.waitFor(() => {
      expect(document.getElementById("rest-toggle-error")?.textContent).toContain("Couldn’t save.");
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(calloutCopy)).toBeNull();
    expect(screen.getByRole("heading", { name: "Ready and peak by roast level" })).toBeTruthy();
  });

  it("keeps the opt-in callout hidden if turning rest windows off rejects", async () => {
    const user = userEvent.setup();
    const setRestEnabled = vi.fn().mockRejectedValue(new Error("Network error"));
    actions.settings = { setRestEnabled };
    render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });

    const toggle = screen.getByRole("switch", { name: "Use rest windows" });
    await user.click(toggle);

    await vi.waitFor(() => {
      expect(document.getElementById("rest-toggle-error")?.textContent).toContain("Couldn't reach Off Roast.");
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(calloutCopy)).toBeNull();
    expect(screen.getByRole("heading", { name: "Ready and peak by roast level" })).toBeTruthy();
  });
});

describe("RestWindowSettings focus retention and aria-disabled guards", () => {
  it("keeps focus on the master switch using aria-disabled while toggling is in flight", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<{ data: { ok: boolean } }>();
    const setRestEnabled = vi.fn().mockReturnValue(pending.promise);
    actions.settings = { setRestEnabled };
    render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });

    const toggle = screen.getByRole("switch", { name: "Use rest windows" }) as HTMLButtonElement;
    await user.click(toggle);

    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(toggle);

    await user.click(toggle);
    expect(setRestEnabled).toHaveBeenCalledTimes(1);

    pending.resolve({ data: { ok: true } });
    await vi.waitFor(() => {
      expect(toggle.getAttribute("aria-disabled")).toBeNull();
    });
    expect(document.activeElement).toBe(toggle);
  });

  it("keeps focus on Save during and after saving and guards clean or in-flight submits", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<{ data: typeof DEFAULT_REST_CONFIG }>();
    const updateRest = vi.fn().mockReturnValue(pending.promise);
    actions.settings = { updateRest };
    render(RestWindowSettings, { initial: ENABLED, defaults: DEFAULT_REST_CONFIG });

    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    expect(save.getAttribute("aria-disabled")).toBe("true");

    // Clicking Save while clean is a no-op and keeps focus on Save.
    await user.click(save);
    expect(updateRest).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(save);

    const peakEnd = screen.getByLabelText("Ultralight peak to (days)");
    await fireEvent.input(peakEnd, { target: { value: "120" } });
    expect(save.getAttribute("aria-disabled")).toBeNull();

    await user.click(save);
    expect(updateRest).toHaveBeenCalledTimes(1);
    expect(save.disabled).toBe(false);
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(save);

    // Duplicate click while busy and Discard while busy are both ignored.
    await user.click(save);
    expect(updateRest).toHaveBeenCalledTimes(1);
    const discard = screen.getByRole("button", { name: "Discard changes" }) as HTMLButtonElement;
    expect(discard.disabled).toBe(false);
    expect(discard.getAttribute("aria-disabled")).toBe("true");
    await user.click(discard);
    expect((peakEnd as HTMLInputElement).value).toBe("120");

    save.focus();
    pending.resolve({ data: DEFAULT_REST_CONFIG });
    await vi.waitFor(() => {
      expect(save.textContent).toBe("Save");
    });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(save);
  });

  it("keeps focus on Reset to defaults and restores focus on Cancel reset and Discard changes", async () => {
    const user = userEvent.setup();
    const initial = structuredClone(ENABLED);
    initial.windows.ultralight.peak_end = 110;
    render(RestWindowSettings, { initial, defaults: DEFAULT_REST_CONFIG });

    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    const reset = screen.getByRole("button", { name: "Reset to defaults" }) as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    expect(reset.getAttribute("aria-disabled")).toBeNull();

    // Clicking Reset to defaults marks it aria-disabled while keeping focus on it.
    await user.click(reset);
    expect(reset.disabled).toBe(false);
    expect(reset.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(reset);

    // Clicking Reset again while already at defaults is a no-op.
    await user.click(reset);
    expect(screen.getByRole("button", { name: "Cancel reset" })).toBeTruthy();

    // Clicking Cancel reset unmounts Cancel reset and restores focus to Reset to defaults.
    await user.click(screen.getByRole("button", { name: "Cancel reset" }));
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(reset);
    });
    expect(screen.queryByRole("button", { name: "Cancel reset" })).toBeNull();

    // Editing shows Discard changes; clicking it unmounts Discard changes and restores focus to Save.
    const peakEnd = screen.getByLabelText("Ultralight peak to (days)") as HTMLInputElement;
    await fireEvent.input(peakEnd, { target: { value: "120" } });
    const discard = screen.getByRole("button", { name: "Discard changes" }) as HTMLButtonElement;
    await user.click(discard);
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(save);
    });
    expect(peakEnd.value).toBe("110");
    expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
  });
});
