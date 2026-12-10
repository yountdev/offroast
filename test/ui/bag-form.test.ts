import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import BagForm from "../../src/components/bags/BagForm.svelte";
import { NEW_BAG, type PickerLists } from "../../src/components/bags/types";

afterEach(cleanup);

const lists: PickerLists = {
  roasters: [{ name: "Shoebox" }],
  origins: [{ name: "Kenya" }],
  sources: [],
  processing: [{ name: "Washed" }],
  varietals: [],
  tasting_notes: [{ name: "Blackcurrant", tone: "purple" }],
};

const setup = (frozen = false) => {
  const submit = vi.fn(async () => null);
  render(BagForm, { props: { initial: NEW_BAG, lists, today: "2026-12-10", frozen, submitLabel: "Add bag", submit } });
  return { user: userEvent.setup(), submit };
};

it("submits New bag defaults with picked values", async () => {
  const { user, submit } = setup();
  await user.type(screen.getByLabelText("Name"), "  Kamwangi AA ");
  await user.type(screen.getByRole("combobox", { name: "Roaster" }), "shoe");
  await user.keyboard("{Enter}");
  await user.type(screen.getByRole("combobox", { name: "Tasting notes" }), "black{Enter}");
  await user.click(screen.getByText("Open"));
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(submit).toHaveBeenCalledWith({
    ...NEW_BAG,
    name: "Kamwangi AA",
    state: "open",
    roaster: "Shoebox",
    tasting_notes: ["Blackcurrant"],
  });
});

it("asks for a name and a whole number of grams", async () => {
  const { user, submit } = setup();
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(screen.getByRole("alert").textContent).toBe("Give the bag a name.");
  await user.type(screen.getByLabelText("Name"), "X");
  const amount = screen.getByLabelText("Weight (g)");
  await user.clear(amount);
  await user.type(amount, "12.5");
  await user.click(screen.getByRole("button", { name: "Add bag" }));
  expect(screen.getByRole("alert").textContent).toBe("Weight needs to be a whole number of grams.");
  expect(submit).not.toHaveBeenCalled();
});

it("hides the state choice for a frozen bag", () => {
  setup(true);
  expect(screen.getByText("Frozen. Thaw it to change the state.")).toBeTruthy();
  expect(screen.queryByText("Sealed")).toBeNull();
});
