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
