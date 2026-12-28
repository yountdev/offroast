import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import RoasterRestField from "../../src/components/rest/RoasterRestField.svelte";
import { actions } from "../helpers/astro-actions";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  delete actions.settings;
});

function setup(days: number | null = 42) {
  const save = vi.fn();
  actions.settings = { setRoasterRest: save };
  render(RoasterRestField, { id: 1, name: "CETO", days });
  const input = screen.getByRole<HTMLInputElement>("textbox");
  return { input, save, user: userEvent.setup() };
}

it("locks while saving and keeps a failure next to the field with Retry", async () => {
  const { input, save, user } = setup();
  const pending = Promise.withResolvers<unknown>();
  save.mockReturnValueOnce(pending.promise).mockResolvedValue({});
  await user.clear(input);
  await user.tab();
  expect(input.readOnly).toBe(true);
  expect(screen.getByRole("status").textContent).toBe("Saving…");
  await fireEvent.change(input);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ id: 1, rest_min_days: null });
  pending.resolve({ error: { message: "Failed" } });
  expect((await screen.findByRole("alert")).textContent).toContain("CETO");
  expect(input.readOnly).toBe(false);
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(save).toHaveBeenLastCalledWith({ id: 1, rest_min_days: null });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("reverts to the last successful save after a network failure", async () => {
  const { input, save, user } = setup();
  save.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("Offline"));
  await user.clear(input);
  await user.type(input, "14");
  await user.tab();
  await user.clear(input);
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Revert" }));
  expect(input.value).toBe("14");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).toHaveBeenCalledTimes(2);
});

it("associates invalid days with the input and clears the error on correction", async () => {
  const { input, save, user } = setup();
  await user.type(input, "0");
  await user.tab();
  expect(input.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  await user.type(input, "{Backspace}");
  await user.tab();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it("commits on Enter without re-committing on blur, and guards unload while dirty", async () => {
  const { input, save, user } = setup(null);
  save.mockResolvedValueOnce({});
  expect(input.placeholder).toBe("Level");
  await user.type(input, "21{Enter}");
  await user.tab();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ id: 1, rest_min_days: 21 });
  expect(screen.getByRole("status").textContent).toBe("Saved");

  await user.type(input, "0");
  const dirty = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(dirty);
  expect(dirty.defaultPrevented).toBe(true);
});

it("offers the roaster's published rest", async () => {
  const save = vi.fn().mockResolvedValue({});
  actions.settings = { setRoasterRest: save };
  render(RoasterRestField, { id: 2, name: "Sey", days: null });
  expect(screen.getByText("Sey says at least 14 days.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Source" }).getAttribute("href")).toBe("https://www.seycoffee.com/pages/faq");
  await userEvent.setup().click(screen.getByRole("button", { name: "Use 14" }));
  expect(save).toHaveBeenCalledWith({ id: 2, rest_min_days: 14 });
  expect(screen.queryByRole("button", { name: "Use 14" })).toBeNull();
});

it("shows no published rest for an unknown roaster", () => {
  actions.settings = { setRoasterRest: vi.fn() };
  render(RoasterRestField, { id: 3, name: "Klover", days: null });
  expect(screen.queryByText(/says/)).toBeNull();
});

it("restores focus to the numeric input after clicking Use 14", async () => {
  const save = vi.fn().mockResolvedValue({});
  actions.settings = { setRoasterRest: save };
  render(RoasterRestField, { id: 2, name: "Sey", days: null });
  const input = screen.getByRole<HTMLInputElement>("textbox");
  const useButton = screen.getByRole("button", { name: "Use 14" });
  await userEvent.setup().click(useButton);
  expect(screen.queryByRole("button", { name: "Use 14" })).toBeNull();
  await waitFor(() => {
    expect(document.activeElement).toBe(input);
  });
});

it("restores focus to the numeric input after clicking Retry or Revert", async () => {
  const { input, save, user } = setup();
  const pending = Promise.withResolvers<unknown>();
  save
    .mockResolvedValueOnce({ error: { message: "Failed" } })
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error("Offline"));

  await user.clear(input);
  await user.tab();
  const retryButton = await screen.findByRole("button", { name: "Retry" });
  await user.click(retryButton);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  await waitFor(() => {
    expect(document.activeElement).toBe(input);
  });

  pending.resolve({});
  await waitFor(() => {
    expect(screen.getByRole("status").textContent).toBe("Saved");
  });

  await user.type(input, "14");
  await user.tab();
  const revertButton = await screen.findByRole("button", { name: "Revert" });
  await user.click(revertButton);
  expect(screen.queryByRole("button", { name: "Revert" })).toBeNull();
  await waitFor(() => {
    expect(document.activeElement).toBe(input);
  });
});

it("does not pull focus back to the input on Tab blur", async () => {
  const { input, save, user } = setup(42);
  save.mockResolvedValue({});
  const after = document.createElement("button");
  after.type = "button";
  after.textContent = "After";
  document.body.appendChild(after);

  try {
    await user.clear(input);
    await user.type(input, "14");
    await user.tab();
    expect(document.activeElement).toBe(after);
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Saved");
    });
    expect(document.activeElement).toBe(after);

    // Reverting an unchanged value on blur also leaves focus on the next control
    await user.clear(input);
    await user.type(input, "14");
    await user.tab();
    expect(document.activeElement).toBe(after);
  } finally {
    after.remove();
  }
});

it("keeps a single persistent role=status node mounted from idle through saving, saved, and back to idle", async () => {
  vi.useFakeTimers();
  const save = vi.fn();
  const pending = Promise.withResolvers<unknown>();
  save.mockReturnValueOnce(pending.promise);
  actions.settings = { setRoasterRest: save };

  const { container } = render(RoasterRestField, { id: 1, name: "CETO", days: 42 });
  const input = screen.getByRole<HTMLInputElement>("textbox");
  const statusEl = screen.getByRole("status");
  const checkEl = container.querySelector('[aria-hidden="true"]');

  expect(statusEl.getAttribute("aria-live")).toBe("polite");
  expect(statusEl.getAttribute("aria-atomic")).toBe("true");
  expect(statusEl.textContent).toBe("");
  expect(statusEl.classList.contains("sr-only")).toBe(true);
  expect(checkEl?.classList.contains("opacity-0")).toBe(true);

  await fireEvent.input(input, { target: { value: "14" } });
  await fireEvent.change(input);

  expect(screen.getByRole("status")).toBe(statusEl);
  expect(statusEl.textContent).toBe("Saving…");
  expect(statusEl.classList.contains("sr-only")).toBe(true);
  expect(checkEl?.classList.contains("opacity-0")).toBe(true);

  pending.resolve({});
  await waitFor(() => {
    expect(statusEl.textContent).toBe("Saved");
  });
  expect(screen.getByRole("status")).toBe(statusEl);
  expect(statusEl.classList.contains("sr-only")).toBe(true);
  expect(checkEl?.classList.contains("opacity-100")).toBe(true);
  expect(document.querySelector(".offroast-toast")).toBeNull();

  await vi.advanceTimersByTimeAsync(2000);
  expect(screen.getByRole("status")).toBe(statusEl);
  expect(statusEl.textContent).toBe("");
  expect(statusEl.classList.contains("sr-only")).toBe(true);
  expect(checkEl?.classList.contains("opacity-0")).toBe(true);
});
