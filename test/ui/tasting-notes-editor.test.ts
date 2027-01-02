import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as clientMod from "../../src/lib/client";
import type { Bag } from "../../src/lib/db/bags";
import * as toastMod from "../../src/lib/toast";
import type { DetailData } from "../../src/views/Detail";
import Detail from "../../src/views/Detail.svelte";
import { actions as rawActions } from "../helpers/astro-actions";

const baseBag: Bag = {
  id: 7,
  name: "Worka Sakaro",
  state: "open",
  caffeine: "regular",
  decaf_method: null,
  low_caf_reason: null,
  product_url: null,
  image_key: null,
  region: "Gedeb",
  producer: null,
  farm: null,
  roaster: { id: 1, name: "Sey Coffee" },
  origin: { id: 1, name: "Ethiopia" },
  amount_g: 250,
  roast_date: "2026-12-01",
  processing: [{ id: 1, name: "Washed", family: null }],
  varietals: [{ id: 2, name: "Heirloom", family: null }],
  tasting_notes: [
    { id: 10, name: "Bergamot", family: "yellow" },
    { id: 11, name: "White peach", family: "stone" },
  ],
  freezes: [],
  days_frozen: 0,
  days_rested: 14,
  opened_on: "2026-12-10",
  emptied_on: null,
  rest_at_open: 9,
  days_open: 5,
  order_id: null,
  item_cents: null,
  created_at: "2026-12-02 09:00:00",
  updated_at: "2026-12-10 09:00:00",
  roast_level: "light",
  agtron: null,
  rest_days: null,
  roaster_rest_days: null,
  rest: null,
};

function makeDetailData(bagOverrides: Partial<Bag> = {}): DetailData {
  return {
    bag: { ...baseBag, ...bagOverrides },
    restConfig: null,
    today: "2026-12-15",
    imgSrc: null,
    price: null,
    currency: "USD",
    agtron: false,
    roastLevel: true,
    coffeeName: true,
    notes: [],
    timeZone: undefined,
  };
}

function makeOptionsResponse() {
  return {
    data: {
      roasters: [],
      origins: [],
      producers: [],
      farms: [],
      regions: [],
      tags: [
        { id: 10, name: "Bergamot", kind: "tasting_note", family: "yellow", count: 3 },
        { id: 11, name: "White peach", kind: "tasting_note", family: "stone", count: 2 },
        { id: 12, name: "Jasmine", kind: "tasting_note", family: "pink", count: 4 },
        { id: 13, name: "Honey", kind: "tasting_note", family: "sweet", count: 5 },
        { id: 20, name: "Washed", kind: "processing", family: null, count: 8 },
      ],
    },
  };
}

beforeEach(() => {
  sessionStorage.clear();
  rawActions.options = {
    list: vi.fn().mockResolvedValue(makeOptionsResponse()),
  };
  rawActions.bags = {
    update: vi.fn().mockResolvedValue({ data: baseBag }),
  };
  vi.spyOn(clientMod, "refresh").mockImplementation(() => {});
  vi.spyOn(toastMod, "showToast").mockImplementation(() => "toast-id");
  vi.spyOn(toastMod, "reloadWithToast").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("Inline tasting notes editing in Detail Coffee panel", () => {
  it("shows the Coffee panel with Add notes when a bag has no tasting notes or other coffee attributes", () => {
    render(Detail, {
      props: {
        data: makeDetailData({
          roast_level: null,
          agtron: null,
          rest_days: null,
          processing: [],
          varietals: [],
          tasting_notes: [],
          caffeine: "regular",
        }),
      },
    });

    expect(screen.getByRole("heading", { name: "Coffee" })).toBeTruthy();
    expect(screen.getByText("Tasting notes")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add notes" })).toBeTruthy();
  });

  it("opens Picker inline, loads saved suggestions, adds/reorders/saves via partial patch, shows toast, and restores focus", async () => {
    const user = userEvent.setup();
    const optionsList = vi.fn().mockResolvedValue(makeOptionsResponse());
    let resolveUpdate!: (val: unknown) => void;
    const updateBag = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    rawActions.options = { list: optionsList };
    rawActions.bags = { update: updateBag };

    render(Detail, { props: { data: makeDetailData() } });

    const editBtn = screen.getByRole("button", { name: /Edit tasting notes/i });
    await user.click(editBtn);

    const combobox = screen.getByRole("combobox", { name: "Tasting notes" });
    expect(document.activeElement).toBe(combobox);

    // Saved suggestions load via actions.options.list and filter to tasting_note tags.
    await waitFor(() => {
      expect(optionsList).toHaveBeenCalledTimes(1);
    });
    const jasmineOption = await screen.findByRole("option", { name: "Jasmine" });
    expect(screen.queryByRole("option", { name: "Washed" })).toBeNull();

    // Add a saved suggestion.
    await user.click(jasmineOption);

    // Reorder: move "Jasmine" earlier via keyboard/button controls.
    await user.click(screen.getByRole("button", { name: "Jasmine" }));
    await user.click(screen.getByRole("button", { name: /Earlier/i }));

    // Save sends only { id, tasting_notes, today } and disables Save while in flight.
    const saveBtn = screen.getByRole("button", { name: "Save" });
    await user.click(saveBtn);

    expect(saveBtn.getAttribute("aria-disabled")).toBe("true");
    expect(updateBag).toHaveBeenCalledTimes(1);
    expect(updateBag).toHaveBeenCalledWith({
      id: 7,
      tasting_notes: ["Bergamot", "Jasmine", "White peach"],
      today: "2026-12-15",
    });

    // Clicking Save again while busy does not fire a second request.
    await user.click(saveBtn);
    expect(updateBag).toHaveBeenCalledTimes(1);

    resolveUpdate({
      data: {
        ...baseBag,
        tasting_notes: [
          { id: 10, name: "Bergamot", family: "yellow" },
          { id: 12, name: "Jasmine", family: "pink" },
          { id: 11, name: "White peach", family: "stone" },
        ],
      },
    });

    await waitFor(() => {
      expect(screen.queryByRole("combobox", { name: "Tasting notes" })).toBeNull();
    });

    expect(toastMod.reloadWithToast).toHaveBeenCalledWith({ message: "Tasting notes saved.", tone: "open" });

    // Updated chips render in order and focus returns to Edit button.
    const chips = [...document.querySelectorAll("[data-tag-item]")].map((el) => el.textContent?.trim());
    expect(chips).toEqual(["Bergamot", "Jasmine", "White peach"]);
    const restoredEditBtn = screen.getByRole("button", { name: /Edit tasting notes/i });
    expect(document.activeElement).toBe(restoredEditBtn);

    // Each edit fetches again, so renames made in Lists show up.
    await user.click(restoredEditBtn);
    expect(optionsList).toHaveBeenCalledTimes(2);
  });

  it("keeps an unsaved draft when the page redraws, and drops it on Cancel", async () => {
    const user = userEvent.setup();
    const data = makeDetailData({ tasting_notes: [] });
    const first = render(Detail, { props: { data } });

    await user.click(screen.getByRole("button", { name: "Add notes" }));
    await user.type(screen.getByRole("combobox", { name: "Tasting notes" }), "Bergamot{Enter}");
    first.unmount();

    render(Detail, { props: { data } });
    await screen.findByRole("button", { name: "Remove Bergamot" });

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(sessionStorage).toHaveLength(0));
  });

  it("cancels without mutating the bag and restores focus to trigger button", async () => {
    const user = userEvent.setup();
    const updateBag = vi.fn();
    rawActions.bags = { update: updateBag };

    render(Detail, { props: { data: makeDetailData() } });

    await user.click(screen.getByRole("button", { name: /Edit tasting notes/i }));
    await user.click(screen.getByRole("button", { name: "Remove Bergamot" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(updateBag).not.toHaveBeenCalled();
    expect(screen.queryByRole("combobox", { name: "Tasting notes" })).toBeNull();
    const chips = [...document.querySelectorAll("[data-tag-item]")].map((el) => el.textContent?.trim());
    expect(chips).toEqual(["Bergamot", "White peach"]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Edit tasting notes/i }));
  });

  it("closes on Escape when unchanged after dropdown is closed and restores focus", async () => {
    const user = userEvent.setup();
    render(Detail, { props: { data: makeDetailData() } });

    await user.click(screen.getByRole("button", { name: /Edit tasting notes/i }));
    const combobox = screen.getByRole("combobox", { name: "Tasting notes" });
    await screen.findByRole("option", { name: "Jasmine" });

    // First Escape closes the suggestions dropdown.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("combobox", { name: "Tasting notes" })).toBe(combobox);
    expect(combobox.getAttribute("aria-expanded")).toBe("false");

    // Second Escape closes the unchanged inline editor and restores focus.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("combobox", { name: "Tasting notes" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Edit tasting notes/i }));
  });

  it("keeps the editor open with unsaved chips and shows an accessible alert on save failure", async () => {
    const user = userEvent.setup();
    const updateBag = vi.fn().mockResolvedValue({
      error: { message: "Could not save tasting notes." },
    });
    rawActions.bags = { update: updateBag };

    render(Detail, { props: { data: makeDetailData({ tasting_notes: [] }) } });

    await user.click(screen.getByRole("button", { name: "Add notes" }));
    const combobox = screen.getByRole("combobox", { name: "Tasting notes" });
    await user.type(combobox, "Meyer lemon{Enter}");

    await user.click(screen.getByRole("button", { name: "Save" }));

    const editor = document.querySelector<HTMLElement>("[data-tasting-notes-editor]")!;
    const alert = await within(editor).findByRole("alert");
    await waitFor(() => {
      expect(alert.textContent).toContain("Could not save tasting notes.");
    });
    expect(screen.getByRole("combobox", { name: "Tasting notes" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Meyer lemon" })).toBeTruthy();
    expect(clientMod.refresh).not.toHaveBeenCalled();
  });

  it("shows NETWORK_ERROR and keeps draft intact when save throws", async () => {
    const user = userEvent.setup();
    rawActions.bags = {
      update: vi.fn().mockRejectedValue(new Error("offline")),
    };

    render(Detail, { props: { data: makeDetailData({ tasting_notes: [] }) } });

    await user.click(screen.getByRole("button", { name: "Add notes" }));
    await user.type(screen.getByRole("combobox", { name: "Tasting notes" }), "Honey{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const editor = document.querySelector<HTMLElement>("[data-tasting-notes-editor]")!;
    const alert = await within(editor).findByRole("alert");
    await waitFor(() => {
      expect(alert.textContent).toContain(clientMod.NETWORK_ERROR);
    });
    expect(screen.getByRole("button", { name: "Remove Honey" })).toBeTruthy();
  });

  it("restores focus to Add notes when clearing all tasting notes", async () => {
    const user = userEvent.setup();
    rawActions.bags = {
      update: vi.fn().mockResolvedValue({
        data: { ...baseBag, tasting_notes: [] },
      }),
    };

    render(Detail, { props: { data: makeDetailData() } });

    await user.click(screen.getByRole("button", { name: /Edit tasting notes/i }));
    await user.click(screen.getByRole("button", { name: "Remove Bergamot" }));
    await user.click(screen.getByRole("button", { name: "Remove White peach" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    const addBtn = await screen.findByRole("button", { name: "Add notes" });
    expect(document.activeElement).toBe(addBtn);
  });
});
