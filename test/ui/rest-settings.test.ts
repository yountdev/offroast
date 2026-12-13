import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import RestWindowSettings from "../../src/components/rest/RestWindowSettings.svelte";
import { DEFAULT_REST_CONFIG } from "../../src/shared/rest-window";
import { actions } from "../helpers/astro-actions";

afterEach(() => {
  cleanup();
  delete actions.settings;
});

it("shows and hides roaster settings immediately after saving the master switch", async () => {
  const setRestEnabled = vi.fn().mockResolvedValue({ data: { ok: true } });
  actions.settings = { setRestEnabled };
  render(RestWindowSettings, {
    initial: { ...DEFAULT_REST_CONFIG, enabled: false },
    defaults: DEFAULT_REST_CONFIG,
    roasters: [{ id: 1, name: "CETO", rest_min_days: 42, bags: 1 }],
  });
  const toggle = screen.getByRole("switch");
  const heading = () => screen.queryByRole("heading", { name: "Rest by roaster" });
  expect(heading()).toBeNull();
  await fireEvent.click(toggle);
  expect(setRestEnabled).toHaveBeenCalledWith({ enabled: true });
  expect(heading()).not.toBeNull();
  await fireEvent.click(toggle);
  expect(setRestEnabled).toHaveBeenCalledWith({ enabled: false });
  expect(heading()).toBeNull();
});

it("stages defaults, restores pending edits on cancel and only writes on Save", async () => {
  const updateRest = vi.fn().mockResolvedValue({ data: DEFAULT_REST_CONFIG });
  actions.settings = { updateRest };
  const initial = structuredClone(DEFAULT_REST_CONFIG);
  initial.windows.ultralight.stale = 200;
  render(RestWindowSettings, { initial, defaults: DEFAULT_REST_CONFIG, roasters: [] });
  const stale = screen.getByLabelText("Ultralight stale (days)") as HTMLInputElement;
  await fireEvent.input(stale, { target: { value: "730" } });
  const reset = screen.getByRole("button", { name: "Reset to defaults" });
  await fireEvent.click(reset);
  expect(stale.value).toBe("180");
  await fireEvent.click(screen.getByRole("button", { name: "Cancel reset" }));
  expect(stale.value).toBe("730");
  await fireEvent.click(reset);
  expect(updateRest).not.toHaveBeenCalled();
  await fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(updateRest).toHaveBeenCalledWith(DEFAULT_REST_CONFIG);
  expect(screen.queryByRole("button", { name: "Cancel reset" })).toBeNull();
});

it("focuses the first missing or out-of-order milestone and explains the correction", async () => {
  const updateRest = vi.fn();
  actions.settings = { updateRest };
  render(RestWindowSettings, { initial: DEFAULT_REST_CONFIG, defaults: DEFAULT_REST_CONFIG, roasters: [] });
  const stale = screen.getByLabelText("Ultralight stale (days)");
  const save = screen.getByRole("button", { name: "Save" });
  for (const [value, message] of [["", "0 to 730"], ["98", "after day 98"]]) {
    await fireEvent.input(stale, { target: { value } });
    await fireEvent.click(save);
    expect(document.activeElement).toBe(stale);
    expect(screen.getByRole("alert").textContent).toContain(message);
  }
  expect(updateRest).not.toHaveBeenCalled();
});
