import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditBag from "../../src/components/bags/EditBag.svelte";
import type { PickerLists } from "../../src/components/bags/types";
import type { Bag } from "../../src/lib/db/bags";
import { actions } from "../helpers/astro-actions";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 10, 12));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const lists: PickerLists = {
  roasters: [],
  origins: [],
  regions: [],
  producers: [],
  farms: [],
  processing: [],
  varietals: [],
  tasting_notes: [],
};

function bag(overrides: Partial<Bag>): Bag {
  return {
    id: 1,
    name: "Kamwangi AA",
    state: "sealed",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: null,
    image_key: null,
    region: null,
    producer: null,
    farm: null,
    roaster: null,
    origin: null,
    amount_g: 250,
    roast_date: "2026-11-01",
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [],
    days_frozen: 0,
    days_rested: null,
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    roast_level: null,
    agtron: null,
    rest_days: null,
    roaster_rest_days: null,
    rest: null,
    order_id: null,
    item_cents: null,
    created_at: "2026-11-01 09:00:00",
    updated_at: "2026-11-01 09:00:00",
    ...overrides,
  };
}

const setup = (b: Bag) => render(EditBag, { props: { bag: b, lists, today: "2026-12-10" } });

it("uses the sectioned layout from Add bag, with Photo in the section nav", () => {
  setup(bag({}));
  expect(screen.getByRole("heading", { level: 1, name: "Edit bag" })).toBeTruthy();
  const labels = within(screen.getByRole("navigation", { name: "Form sections" }))
    .getAllByRole("button")
    .map((b) => b.querySelector("span")?.textContent);
  expect(labels).toEqual(["Bag", "Origin", "Coffee", "Photo"]);
  expect(screen.getByRole("heading", { name: "Delete bag" })).toBeTruthy();
});

it("removes a photo in place without losing unsaved form edits", async () => {
  sessionStorage.clear();
  const reload = vi.spyOn(location, "reload").mockImplementation(() => {});
  actions.bags.removeImage = vi.fn().mockResolvedValue({ data: { ok: true } });
  setup(bag({ image_key: "images/bags/1-abc.webp" }));

  const nameInput = screen.getByLabelText("Name") as HTMLInputElement;
  await fireEvent.input(nameInput, { target: { value: "Edited Kamwangi" } });
  await fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
  await fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));

  await vi.waitFor(() => expect(actions.bags.removeImage).toHaveBeenCalledWith({ id: 1 }));
  expect(reload).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Remove image" })).toBeNull();
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Edited Kamwangi");
});

it("saves and replaces the edit page with the bag page", async () => {
  actions.bags.update = vi.fn().mockResolvedValue({ data: {} });
  const replace = vi.spyOn(location, "replace").mockImplementation(() => {});
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  setup(bag({}));
  await fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Renamed" } });
  await fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await vi.waitFor(() =>
    expect(actions.bags.update).toHaveBeenCalledWith(expect.objectContaining({ id: 1, name: "Renamed" })),
  );
  await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/bags/1"));
  expect(assign).not.toHaveBeenCalled();
});

it("goes back after saving when it was opened from inside the app", async () => {
  actions.bags.update = vi.fn().mockResolvedValue({ data: {} });
  const back = vi.spyOn(history, "back").mockImplementation(() => {});
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  history.replaceState({ index: 1 }, "");
  try {
    setup(bag({}));
    await fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Renamed" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await vi.waitFor(() => expect(back).toHaveBeenCalled());
    expect(assign).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, "");
  }
});

it("keeps warning about unsaved edits when deleting fails", async () => {
  sessionStorage.clear();
  actions.bags.delete = vi.fn().mockResolvedValue({ error: { message: "Nope" } });
  setup(bag({}));
  await fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Edited" } });
  await fireEvent.click(screen.getByRole("button", { name: "Delete bag" }));
  await fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
  await vi.waitFor(() => expect(screen.getByText("Nope")).toBeTruthy());
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});
