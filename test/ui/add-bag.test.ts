import { cleanup, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AddBag from "../../src/components/bags/AddBag.svelte";
import type { PickerLists } from "../../src/components/bags/types";
import { installNavigation } from "../../src/lib/client";
import type { Bag } from "../../src/lib/db/bags";
import type { Options } from "../../src/lib/db/options";
import type { OrderChoices } from "../../src/lib/db/pricing";
import { dismissToasts, flushQueuedToast, initToastHost } from "../../src/lib/toast";
import { canLeaveDemo } from "../../src/lib/unsaved";
import { actions as rawActions } from "../helpers/astro-actions";

const TODAY = "2026-12-10";

const initialLists: PickerLists = {
  roasters: [{ name: "Existing Roaster" }],
  origins: [{ name: "Kenya" }],
  regions: [{ name: "Nyeri", origin: "Kenya" }],
  producers: [{ name: "Existing Producer" }],
  farms: [{ name: "Existing Farm" }],
  processing: [{ name: "Washed" }],
  varietals: [{ name: "SL28" }],
  tasting_notes: [{ name: "Blackcurrant", tone: "purple" }],
};

function makeBag(overrides: Partial<Bag> = {}): Bag {
  return {
    id: 101,
    name: "Bag One",
    state: "sealed",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: null,
    image_key: null,
    region: null,
    producer: null,
    farm: null,
    roaster: { id: 1, name: "Shoebox" },
    origin: null,
    amount_g: 250,
    roast_date: TODAY,
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [],
    days_frozen: 0,
    days_rested: 0,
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
    created_at: "2026-12-10 09:00:00",
    updated_at: "2026-12-10 09:00:00",
    ...overrides,
  };
}

function makeOptions(overrides: Partial<Options> = {}): Options {
  return {
    roasters: [{ id: 1, name: "Existing Roaster", rest_min_days: null, bags: 1 }],
    origins: [{ id: 1, name: "Kenya", bags: 1 }],
    regions: [{ name: "Nyeri", origin: "Kenya", bags: 1 }],
    producers: [{ name: "Existing Producer", bags: 1 }],
    farms: [{ name: "Existing Farm", bags: 1 }],
    tags: [
      { id: 1, kind: "processing", name: "Washed", family: null, bags: 1 },
      { id: 2, kind: "varietal", name: "SL28", family: null, bags: 1 },
      { id: 3, kind: "tasting_note", name: "Blackcurrant", family: "purple", bags: 1 },
    ],
    ...overrides,
  };
}

let disposeToastHost: (() => void) | undefined;

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = `<section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
  disposeToastHost = initToastHost();
  rawActions.bags = {};
  rawActions.options = {};
  rawActions.pricing = {};
});

afterEach(() => {
  cleanup();
  disposeToastHost?.();
  disposeToastHost = undefined;
  dismissToasts();
  document.body.innerHTML = "";
  rawActions.bags = {};
  rawActions.options = {};
  rawActions.pricing = {};
  vi.restoreAllMocks();
});

describe("AddBag Save & add another refresh", () => {
  it("carries over roaster cleanly when price tracking is off and refreshes all picker lists", async () => {
    const createMock = vi.fn().mockResolvedValue({
      data: makeBag({
        name: "Finca Luna",
        roaster: { id: 2, name: "Shoebox" },
        origin: { id: 2, name: "Panama" },
        region: "Boquete",
        producer: "Elena Ruiz",
        farm: "Finca Luna",
        order_id: null,
      }),
    });
    const refreshedOptions = makeOptions({
      roasters: [
        { id: 1, name: "Existing Roaster", rest_min_days: null, bags: 1 },
        { id: 2, name: "Shoebox", rest_min_days: 14, bags: 1 },
      ],
      origins: [
        { id: 1, name: "Kenya", bags: 1 },
        { id: 2, name: "Panama", bags: 1 },
      ],
      regions: [
        { name: "Nyeri", origin: "Kenya", bags: 1 },
        { name: "Boquete", origin: "Panama", bags: 1 },
      ],
      producers: [
        { name: "Existing Producer", bags: 1 },
        { name: "Elena Ruiz", bags: 1 },
      ],
      farms: [
        { name: "Existing Farm", bags: 1 },
        { name: "Finca Luna", bags: 1 },
      ],
      tags: [
        { id: 1, kind: "processing", name: "Washed", family: null, bags: 1 },
        { id: 2, kind: "varietal", name: "SL28", family: null, bags: 1 },
        { id: 3, kind: "tasting_note", name: "Blackcurrant", family: "purple", bags: 1 },
        { id: 4, kind: "processing", name: "Thermal Shock", family: null, bags: 1 },
        { id: 5, kind: "varietal", name: "Pink Bourbon", family: null, bags: 1 },
        { id: 6, kind: "tasting_note", name: "Yuzu", family: "yellow", bags: 1 },
      ],
    });
    const optionsListMock = vi
      .fn()
      .mockResolvedValue({ data: { ...refreshedOptions, weight_presets: [100, 125, 200, 250] } });
    const orderChoicesMock = vi.fn();

    rawActions.bags.create = createMock;
    rawActions.options.list = optionsListMock;
    rawActions.pricing.orderChoices = orderChoicesMock;

    render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "Finca Luna");
    await user.type(screen.getByRole("combobox", { name: "Roaster" }), "Shoebox{Enter}");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Save & add another" }));

    await vi.waitFor(() => {
      expect(optionsListMock).toHaveBeenCalledTimes(1);
      expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
    });

    expect(screen.getByRole("button", { name: "125g" })).toBeTruthy();

    // Price tracking is off, so pricing.orderChoices is not called.
    expect(orderChoicesMock).not.toHaveBeenCalled();

    // Carried-over roaster is prefilled with catalog roast level applied, and the form stays clean.
    expect((screen.getByRole("combobox", { name: "Roaster" }) as HTMLInputElement).value).toBe("Shoebox");
    expect(screen.getByLabelText("Roast level")).toHaveProperty("value", "ultralight");
    expect(canLeaveDemo()).toBe(true);
    const unloadEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(false);

    // Every newly created entity appears as a known Picker option rather than an Add prompt.
    const checkKnownOption = async (label: string, query: string, expectedOption: string) => {
      const input = screen.getByRole("combobox", { name: label });
      await user.clear(input);
      await user.type(input, query);
      const listbox = document.getElementById(input.getAttribute("aria-controls")!)!;
      expect(within(listbox).getByRole("option", { name: expectedOption })).toBeTruthy();
      expect(within(listbox).queryByText(new RegExp(`Add\\s+“${expectedOption}”`))).toBeNull();
      await user.keyboard("{Escape}");
    };

    await checkKnownOption("Roaster", "Shoebox", "Shoebox");
    await checkKnownOption("Origin", "Panama", "Panama");
    await checkKnownOption("Region", "Boquete", "Boquete");
    await checkKnownOption("Producer", "Elena Ruiz", "Elena Ruiz");
    await checkKnownOption("Farm or station", "Finca Luna", "Finca Luna");
    await checkKnownOption("Process", "Thermal Shock", "Thermal Shock");
    await checkKnownOption("Variety", "Pink Bourbon", "Pink Bourbon");
    await checkKnownOption("Tasting notes", "Yuzu", "Yuzu");
  });

  it("refreshes order counts, subscription boxes, and sellers in parallel via pricing.orderChoices", async () => {
    const initialPricing: OrderChoices = {
      orders: [{ id: 10, label: "Sey order, Dec 10, 2026", summary: "1 bag, $54 incl. $9 shipping", open: false }],
      subscriptions: [
        {
          id: 5,
          seller: "Shoebox",
          name: null,
          bags_per_box: 2,
          box_cents: 3200,
          shipping_cents: 0,
          tax_cents: 0,
        },
      ],
      sellers: ["Sey"],
    };
    const refreshedPricing: OrderChoices = {
      orders: [
        { id: 11, label: "Shoebox, December 2026", summary: "1 of 2 bags added, $32", open: true },
        { id: 10, label: "Sey order, Dec 10, 2026", summary: "2 bags, $54 incl. $9 shipping", open: false },
      ],
      subscriptions: [],
      sellers: ["Fresh Roaster Co", "Sey"],
    };

    let resolveOptions!: (v: { data: Options }) => void;
    let resolveChoices!: (v: { data: OrderChoices }) => void;
    const optionsListMock = vi.fn(
      () =>
        new Promise<{ data: Options }>((resolve) => {
          resolveOptions = resolve;
        }),
    );
    const orderChoicesMock = vi.fn(
      () =>
        new Promise<{ data: OrderChoices }>((resolve) => {
          resolveChoices = resolve;
        }),
    );
    rawActions.bags.create = vi.fn().mockResolvedValue({
      data: makeBag({
        name: "Box Bag 1",
        roaster: { id: 1, name: "Existing Roaster" },
        order_id: 11,
      }),
    });
    rawActions.options.list = optionsListMock;
    rawActions.pricing.orderChoices = orderChoicesMock;

    render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: initialPricing,
      },
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "Box Bag 1");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Save & add another" }));

    // Both read actions are kicked off in parallel before either resolves.
    await vi.waitFor(() => {
      expect(optionsListMock).toHaveBeenCalledTimes(1);
      expect(orderChoicesMock).toHaveBeenCalledTimes(1);
    });
    expect(orderChoicesMock).toHaveBeenCalledWith({ today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), current: 11 });

    resolveOptions({ data: makeOptions() });
    resolveChoices({ data: refreshedPricing });

    await vi.waitFor(() => {
      expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
    });

    const orderSelect = screen.getByLabelText("Order");
    expect(orderSelect).toHaveProperty("value", "order:11");
    const optionTexts = [...orderSelect.querySelectorAll("option")].map((o) => o.textContent);
    expect(optionTexts).toContain("Shoebox, December 2026: 1 of 2 bags added, $32");
    expect(optionTexts).toContain("Sey order, Dec 10, 2026: 2 bags, $54 incl. $9 shipping");
    // Started monthly subscription is hidden from the new-box optgroup.
    expect(orderSelect.querySelector('optgroup[label="New box from a subscription"]')).toBeNull();

    // Switching to New order shows the newly added seller in the Seller picker.
    await user.selectOptions(orderSelect, "new");
    const sellerInput = screen.getByRole("combobox", { name: "Seller" });
    await user.type(sellerInput, "Fresh Roaster Co");
    const listbox = screen.getByRole("listbox");
    expect(within(listbox).getByRole("option", { name: "Fresh Roaster Co" })).toBeTruthy();
    expect(within(listbox).queryByText(/Add\s+“Fresh Roaster Co”/)).toBeNull();
  });

  it("keeps a new box visible and selected when refreshing orders fails", async () => {
    const initialPricing: OrderChoices = {
      orders: [{ id: 10, label: "Sey order, Dec 10, 2026", summary: "1 bag, $54 incl. $9 shipping", open: false }],
      subscriptions: [
        {
          id: 5,
          seller: "Shoebox",
          name: null,
          bags_per_box: 2,
          box_cents: 3200,
          shipping_cents: 0,
          tax_cents: 0,
        },
      ],
      sellers: ["Sey"],
    };
    rawActions.bags.create = vi.fn().mockResolvedValue({ data: makeBag({ name: "First bag", order_id: 11 }) });
    rawActions.options.list = vi.fn().mockResolvedValue({ data: makeOptions() });
    rawActions.pricing.orderChoices = vi.fn().mockRejectedValue(new TypeError("Offline"));
    render(AddBag, { props: { lists: initialLists, today: TODAY, pricing: initialPricing } });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Name"), "First bag");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.selectOptions(screen.getByLabelText("Order"), "sub:5");
    await user.click(screen.getByRole("button", { name: "Save & add another" }));
    await vi.waitFor(() => expect(screen.getByLabelText("Order")).toHaveProperty("value", "order:11"));
    const select = screen.getByLabelText("Order");
    expect(select.querySelector('option[value="order:11"]')?.textContent).toContain("Shoebox");
    expect(select.querySelector('option[value="sub:5"]')).toBeNull();
  });

  it("remounts a clean form and shows success toast even when refresh read actions fail or reject", async () => {
    const initialPricing: OrderChoices = {
      orders: [{ id: 10, label: "Sey order, Dec 10, 2026", summary: "1 bag, $54", open: false }],
      subscriptions: [],
      sellers: ["Sey"],
    };

    rawActions.bags.create = vi.fn().mockResolvedValue({
      data: makeBag({
        name: "Resilient Bag",
        roaster: { id: 1, name: "Existing Roaster" },
        order_id: 10,
      }),
    });
    rawActions.options.list = vi.fn().mockRejectedValue(new TypeError("Network offline"));
    rawActions.pricing.orderChoices = vi.fn().mockResolvedValue({ error: { message: "Temporary failure" } });

    render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: initialPricing,
      },
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "Resilient Bag");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Save & add another" }));

    await vi.waitFor(() => {
      expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
    });

    // Prior state is preserved, roaster and order carry over, form is clean, and toast is shown.
    expect((screen.getByRole("combobox", { name: "Roaster" }) as HTMLInputElement).value).toBe("Existing Roaster");
    expect(screen.getByLabelText("Order")).toHaveProperty("value", "order:10");
    expect(canLeaveDemo()).toBe(true);
    expect(screen.getByText("Existing Roaster Resilient Bag. Ready for the next one")).toBeTruthy();
  });
});

describe("AddBag submit, draft clearing, inline order updates, and errors", () => {
  it("submits a bag, queues an order-aware toast, and navigates to the new bag page", async () => {
    const navigateMock = vi.fn().mockResolvedValue(undefined);
    installNavigation(navigateMock);
    rawActions.bags.create = vi.fn().mockResolvedValue({
      data: makeBag({
        id: 77,
        name: "Worka Sakaro",
        roaster: { id: 1, name: "Sey Coffee" },
        order_id: 25,
      }),
    });

    render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "Worka Sakaro");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Add bag" }));

    await vi.waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith("/bags/77", undefined);
    });

    flushQueuedToast();
    const actionBtn = screen.getByRole("button", { name: "Add another from this order" });
    await user.click(actionBtn);
    expect(navigateMock).toHaveBeenLastCalledWith("/add?order=25&roaster=Sey+Coffee", undefined);
  });

  it("submits an unlinked bag and queues a plain Add another toast link", async () => {
    const navigateMock = vi.fn().mockResolvedValue(undefined);
    installNavigation(navigateMock);
    rawActions.bags.create = vi.fn().mockResolvedValue({
      data: makeBag({
        id: 88,
        name: "Solo Bag",
        roaster: null,
        order_id: null,
      }),
    });

    render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "Solo Bag");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Add bag" }));

    await vi.waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith("/bags/88", undefined);
    });

    flushQueuedToast();
    const actionBtn = screen.getByRole("button", { name: "Add another" });
    await user.click(actionBtn);
    expect(navigateMock).toHaveBeenLastCalledWith("/add", undefined);
  });

  it("clears the previous sessionStorage draft key when submitAndAddAnother switches orders", async () => {
    const initialPricing: OrderChoices = {
      orders: [{ id: 10, label: "Sey order, Dec 10, 2026", summary: "1 bag, $54", open: true }],
      subscriptions: [],
      sellers: ["Sey"],
    };

    rawActions.bags.create = vi.fn().mockResolvedValue({
      data: makeBag({ name: "Drafted Bag", order_id: 10 }),
    });
    rawActions.options.list = vi.fn().mockResolvedValue({ data: makeOptions() });
    rawActions.pricing.orderChoices = vi.fn().mockResolvedValue({ data: initialPricing });

    sessionStorage.setItem("offroast:add-draft", JSON.stringify({ name: "Old draft" }));

    render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: initialPricing,
      },
    });
    const user = userEvent.setup();

    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Drafted Bag");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Save & add another" }));

    await vi.waitFor(() => {
      expect(screen.getByLabelText("Order")).toHaveProperty("value", "order:10");
    });

    expect(sessionStorage.getItem("offroast:add-draft")).toBeNull();
  });

  it("displays action errors without navigating or resetting on submit and submitAndAddAnother", async () => {
    const navigateMock = vi.fn().mockResolvedValue(undefined);
    installNavigation(navigateMock);
    rawActions.bags.create = vi.fn().mockResolvedValue({
      error: { message: "Could not save bag right now." },
    });

    render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "Broken Bag");
    await user.click(screen.getByRole("button", { name: "Today" }));
    await user.click(screen.getByRole("button", { name: "Add bag" }));

    await vi.waitFor(() => {
      expect(screen.getByText("Could not save bag right now.")).toBeTruthy();
    });
    expect(navigateMock).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Broken Bag");

    await user.click(screen.getByRole("button", { name: "Save & add another" }));
    await vi.waitFor(() => {
      expect(rawActions.bags.create).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText("Could not save bag right now.")).toBeTruthy();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Broken Bag");
  });
});
