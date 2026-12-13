import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import RoasterRestList from "../../src/components/rest/RoasterRestList.svelte";
import { actions } from "../helpers/astro-actions";

afterEach(() => {
  cleanup();
  delete actions.settings;
});

function setup() {
  const save = vi.fn();
  actions.settings = { setRoasterRest: save };
  render(RoasterRestList, {
    roasters: [
      { id: 1, name: "CETO", rest_min_days: 42 },
      { id: 2, name: "April", rest_min_days: null },
    ],
  });
  const [first, second] = screen.getAllByRole<HTMLInputElement>("textbox");
  return { first, second, save, user: userEvent.setup() };
}

it("locks only the pending row and keeps its failure next to the right field", async () => {
  const { first, second, save, user } = setup();
  const pending = Promise.withResolvers<unknown>();
  save.mockReturnValueOnce(pending.promise).mockResolvedValue({});
  await user.clear(first);
  await user.tab();
  expect(first.readOnly).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("CETO");
  await fireEvent.change(first);
  await user.type(second, "13");
  await user.tab();
  expect(save.mock.calls).toEqual([[{ id: 1, rest_min_days: null }], [{ id: 2, rest_min_days: 13 }]]);
  pending.resolve({ error: { message: "Failed" } });
  expect((await screen.findByRole("alert")).textContent).toContain("CETO");
  expect(first.readOnly).toBe(false);
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(save).toHaveBeenLastCalledWith({ id: 1, rest_min_days: null });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("reverts to the last successful save after a network failure", async () => {
  const { first, save, user } = setup();
  save.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("Offline"));
  await user.clear(first);
  await user.type(first, "14");
  await user.tab();
  await user.clear(first);
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Revert" }));
  expect(first.value).toBe("14");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).toHaveBeenCalledTimes(2);
});

it("associates invalid days with the input and clears the error on correction", async () => {
  const { first, save, user } = setup();
  await user.type(first, "0");
  await user.tab();
  expect(first.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(first.getAttribute("aria-invalid")).toBe("true");
  await user.type(first, "{Backspace}");
  await user.tab();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it("commits on Enter without re-committing on blur, supports Revert after failed Enter, and shows empty/filter states", async () => {
  const { first, second, save, user } = setup();
  save.mockResolvedValueOnce({}).mockResolvedValueOnce({ error: { message: "Offline" } });

  await user.type(second, "21{Enter}");
  await user.tab();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ id: 2, rest_min_days: 21 });
  expect(screen.getByRole("status").textContent).toBe("Saved");

  await user.clear(first);
  await user.type(first, "18{Enter}");
  expect(await screen.findByRole("alert")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Revert" }));
  expect(save).toHaveBeenCalledTimes(2);
  expect(first.value).toBe("42");
  expect(screen.queryByRole("alert")).toBeNull();

  // Dirty edit triggers beforeunload while enabled
  await user.type(first, "0");
  const dirtyEvent = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(dirtyEvent);
  expect(dirtyEvent.defaultPrevented).toBe(true);

  cleanup();
  render(RoasterRestList, { roasters: [] });
  expect(screen.getByText("No roasters yet.")).toBeTruthy();

  cleanup();
  const many = Array.from({ length: 10 }, (_, i) => ({
    id: i + 1,
    name: `Roaster ${i + 1}`,
    rest_min_days: i === 5 ? 30 : null,
  }));
  render(RoasterRestList, { roasters: many });
  const inputs = screen.getAllByRole<HTMLInputElement>("textbox");
  expect(inputs[0].getAttribute("aria-label")).toBe("Roaster 6 minimum rest (days)");
  const search = screen.getByRole("searchbox", { name: "Filter roasters" });
  await user.type(search, "zzz");
  expect(screen.getByText(/No roasters match/)).toBeTruthy();
});
