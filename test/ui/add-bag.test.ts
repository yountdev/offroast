import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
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

const { shrinkPhoto } = vi.hoisted(() => ({
  shrinkPhoto: vi.fn(async (file: File) => file),
}));

vi.mock("../../src/lib/shrink-photo", () => ({ shrinkPhoto }));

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
  shrinkPhoto.mockReset().mockImplementation(async (file: File) => file);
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

describe("AddBag staged photo upload", () => {
  it("renders Photo in both the section nav and form body with updated Product URL hint", () => {
    render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });

    const navLabels = within(screen.getByRole("navigation", { name: "Form sections" }))
      .getAllByRole("button")
      .map((btn) => btn.querySelector("span")?.textContent);
    expect(navLabels).toEqual(["Bag", "Origin", "Coffee", "Photo"]);
    expect(screen.getByRole("heading", { name: "Photo" })).toBeTruthy();
    expect(
      screen.getByText("Off Roast fetches the product photo from this page unless you upload one below."),
    ).toBeTruthy();
  });

  it("stages, previews, replaces, and removes a local photo while revoking object URLs", async () => {
    let urlCounter = 0;
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:staged-${++urlCounter}`);
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const { container, unmount } = render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const user = userEvent.setup();

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const firstFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "first.jpg", { type: "image/jpeg" });
    await user.upload(fileInput, firstFile);

    await vi.waitFor(() => {
      const img = screen.getByRole("img", { name: "Selected bag preview" });
      expect(img.getAttribute("src")).toBe("blob:staged-1");
    });
    expect(screen.getByText("Replace photo")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove image" })).toBeTruthy();
    expect(screen.getByText("This photo will be saved when you add the bag.")).toBeTruthy();

    const secondFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "second.jpg", { type: "image/jpeg" });
    await user.upload(fileInput, secondFile);

    await vi.waitFor(() => {
      expect(screen.getByRole("img", { name: "Selected bag preview" }).getAttribute("src")).toBe("blob:staged-2");
    });
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:staged-1");

    await user.click(screen.getByRole("button", { name: "Remove image" }));
    expect(screen.queryByRole("img", { name: "Selected bag preview" })).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:staged-2");
    expect(screen.getByText("Upload photo")).toBeTruthy();

    // Re-stage and verify unmount revokes the active object URL.
    await user.upload(fileInput, firstFile);
    await vi.waitFor(() => {
      expect(screen.getByRole("img", { name: "Selected bag preview" }).getAttribute("src")).toBe("blob:staged-3");
    });
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:staged-3");
  });

  it("passes skip_image_scrape, uploads the staged photo after create, and navigates to Bag detail", async () => {
    const navigateMock = vi.fn().mockResolvedValue(undefined);
    installNavigation(navigateMock);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:upload-1");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ image_key: "users/1/images/bags/91-abc.jpg" }));
    vi.stubGlobal("fetch", fetchMock);

    const createMock = vi.fn().mockResolvedValue({
      data: makeBag({
        id: 91,
        name: "Kamwangi AA",
        product_url: "https://roaster.example/products/kamwangi",
      }),
    });
    rawActions.bags.create = createMock;

    try {
      const { container } = render(AddBag, {
        props: {
          lists: initialLists,
          today: TODAY,
          pricing: null,
        },
      });
      const user = userEvent.setup();

      await user.type(screen.getByLabelText("Name"), "Kamwangi AA");
      await user.click(screen.getByRole("button", { name: "Today" }));
      await user.type(screen.getByLabelText("Product URL"), "https://roaster.example/products/kamwangi");

      const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" });
      await user.upload(fileInput, file);
      await vi.waitFor(() => expect(screen.getByRole("img", { name: "Selected bag preview" })).toBeTruthy());

      await user.click(screen.getByRole("button", { name: "Add bag" }));

      await vi.waitFor(() => {
        expect(navigateMock).toHaveBeenCalledWith("/bags/91", undefined);
      });
      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Kamwangi AA",
          product_url: "https://roaster.example/products/kamwangi",
          skip_image_scrape: true,
        }),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/bags/91/image",
        expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
      );
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:upload-1");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("still navigates to Bag detail with a warning toast when post-create photo upload fails", async () => {
    const navigateMock = vi.fn().mockResolvedValue(undefined);
    installNavigation(navigateMock);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:upload-fail");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("Photo storage is temporarily unavailable.", {
          status: 503,
          headers: { "Content-Type": "text/plain" },
        }),
      ),
    );
    rawActions.bags.create = vi.fn().mockResolvedValue({
      data: makeBag({ id: 92, name: "Las Flores Sidra", roaster: null }),
    });

    try {
      const { container } = render(AddBag, {
        props: {
          lists: initialLists,
          today: TODAY,
          pricing: null,
        },
      });
      const user = userEvent.setup();

      await user.type(screen.getByLabelText("Name"), "Las Flores Sidra");
      await user.click(screen.getByRole("button", { name: "Today" }));
      const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      await user.upload(
        fileInput,
        new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" }),
      );
      await vi.waitFor(() => expect(screen.getByRole("img", { name: "Selected bag preview" })).toBeTruthy());

      await user.click(screen.getByRole("button", { name: "Add bag" }));

      await vi.waitFor(() => {
        expect(navigateMock).toHaveBeenCalledWith("/bags/92", undefined);
      });
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:upload-fail");

      flushQueuedToast();
      const toasts = document.querySelector<HTMLElement>("[data-toast-list]")!;
      expect(within(toasts).getByText(/Added Las Flores Sidra, but the photo couldn’t be uploaded\./)).toBeTruthy();
      expect(within(toasts).getByText(/Photo storage is temporarily unavailable\./)).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uploads staged photo and clears preview and object URL on Save & add another", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:another-1");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ image_key: "users/1/images/bags/93-xyz.jpg" }));
    vi.stubGlobal("fetch", fetchMock);

    rawActions.bags.create = vi.fn().mockResolvedValue({
      data: makeBag({ id: 93, name: "First Bag" }),
    });
    rawActions.options.list = vi.fn().mockResolvedValue({ data: makeOptions() });

    try {
      const { container } = render(AddBag, {
        props: {
          lists: initialLists,
          today: TODAY,
          pricing: null,
        },
      });
      const user = userEvent.setup();

      await user.type(screen.getByLabelText("Name"), "First Bag");
      await user.click(screen.getByRole("button", { name: "Today" }));
      const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      await user.upload(
        fileInput,
        new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" }),
      );
      await vi.waitFor(() => expect(screen.getByRole("img", { name: "Selected bag preview" })).toBeTruthy());

      await user.click(screen.getByRole("button", { name: "Save & add another" }));

      await vi.waitFor(() => {
        expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
      });
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/bags/93/image",
        expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
      );
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:another-1");
      expect(screen.queryByRole("img", { name: "Selected bag preview" })).toBeNull();
      expect(screen.getByText("Upload photo")).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("preserves focus with aria-disabled and blocks duplicate actions while preparing a photo", async () => {
    let urlCounter = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:pending-${++urlCounter}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const { container } = render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const user = userEvent.setup();

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const firstFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "first.jpg", { type: "image/jpeg" });
    await user.upload(fileInput, firstFile);
    await vi.waitFor(() => {
      expect(screen.getByRole("img", { name: "Selected bag preview" })).toBeTruthy();
    });

    let resolveShrink!: (file: File) => void;
    shrinkPhoto.mockImplementationOnce(
      () =>
        new Promise<File>((resolve) => {
          resolveShrink = resolve;
        }),
    );

    const secondFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "second.jpg", { type: "image/jpeg" });
    fileInput.focus();
    expect(document.activeElement).toBe(fileInput);

    // Trigger file change directly so focus remains on the file input while shrinkPhoto is pending.
    fireEvent.change(fileInput, { target: { files: [secondFile] } });

    const removeBtn = screen.getByRole("button", { name: "Remove image" });
    await vi.waitFor(() => {
      expect(fileInput.getAttribute("aria-disabled")).toBe("true");
      expect(removeBtn.getAttribute("aria-disabled")).toBe("true");
    });
    expect(fileInput.disabled).toBe(false);
    expect((removeBtn as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(fileInput);

    // Clicking the file input while preparing is prevented so a duplicate file picker cannot open.
    const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    fileInput.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);

    // Duplicate change events and Remove clicks are ignored while preparing.
    const thirdFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "third.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInput, { target: { files: [thirdFile] } });
    expect(shrinkPhoto).toHaveBeenCalledTimes(2);

    fireEvent.click(removeBtn);
    expect(screen.getByRole("img", { name: "Selected bag preview" }).getAttribute("src")).toBe("blob:pending-1");

    resolveShrink(secondFile);
    await vi.waitFor(() => {
      expect(fileInput.getAttribute("aria-disabled")).toBeNull();
      expect(removeBtn.getAttribute("aria-disabled")).toBeNull();
      expect(screen.getByRole("img", { name: "Selected bag preview" }).getAttribute("src")).toBe("blob:pending-2");
    });
    expect(document.activeElement).toBe(fileInput);
  });

  it("restores focus on success and error when focus dropped to body, without stealing focus moved elsewhere", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:focus-1");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const { container } = render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const nameInput = screen.getByLabelText("Name") as HTMLInputElement;

    // 1. Focus dropped to document.body while preparing -> restored to fileInput on success.
    let resolveFirst!: (file: File) => void;
    shrinkPhoto.mockImplementationOnce(
      () =>
        new Promise<File>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" });
    fileInput.focus();
    fireEvent.change(fileInput, { target: { files: [validFile] } });
    fileInput.blur();
    expect(document.activeElement).toBe(document.body);

    resolveFirst(validFile);
    await vi.waitFor(() => {
      expect(screen.getByRole("img", { name: "Selected bag preview" })).toBeTruthy();
      expect(document.activeElement).toBe(fileInput);
    });

    // 2. Focus dropped to document.body while preparing -> restored to fileInput on error.
    let rejectSecond!: (err: Error) => void;
    shrinkPhoto.mockImplementationOnce(
      () =>
        new Promise<File>((_resolve, reject) => {
          rejectSecond = reject;
        }),
    );
    fireEvent.change(fileInput, { target: { files: [validFile] } });
    fileInput.blur();
    expect(document.activeElement).toBe(document.body);

    rejectSecond(new Error("decode failed"));
    await vi.waitFor(() => {
      expect(fileInput.getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(fileInput);
    });

    // 3. User deliberately tabs to another control while preparing -> focus is NOT stolen.
    let resolveThird!: (file: File) => void;
    shrinkPhoto.mockImplementationOnce(
      () =>
        new Promise<File>((resolve) => {
          resolveThird = resolve;
        }),
    );
    fireEvent.change(fileInput, { target: { files: [validFile] } });
    nameInput.focus();
    expect(document.activeElement).toBe(nameInput);

    resolveThird(validFile);
    await vi.waitFor(() => {
      expect(fileInput.getAttribute("aria-disabled")).toBeNull();
    });
    expect(document.activeElement).toBe(nameInput);
  });

  it("mounts persistent live regions, announces photo status changes, and binds aria-invalid and aria-describedby", async () => {
    let urlCounter = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:live-${++urlCounter}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const { container } = render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const user = userEvent.setup({ applyAccept: false });

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const photoSection = fileInput.closest("section") ?? container;
    const alertRegion = within(photoSection).getByRole("alert");
    const statusRegion = within(photoSection).getByRole("status");

    // Persistent live regions are mounted before any interaction.
    expect(alertRegion.textContent).toBe("");
    expect(statusRegion.textContent).toBe("");
    expect(alertRegion.id).toBeTruthy();

    // Initially, input is valid and described by the helper text.
    expect(fileInput.getAttribute("aria-invalid")).toBeNull();
    const hintId = fileInput.getAttribute("aria-describedby");
    expect(hintId).toBeTruthy();
    expect(hintId).not.toBe(alertRegion.id);
    expect(document.getElementById(hintId!)?.textContent).toContain("Upload a bag photo to save with this bag");

    // Validation error sets aria-invalid, switches aria-describedby to alertRegion, and populates alert.
    const invalidFile = new File(["not an image"], "notes.txt", { type: "text/plain" });
    await user.upload(fileInput, invalidFile);

    await vi.waitFor(() => {
      expect(alertRegion.textContent).toBe("Choose a JPEG, PNG, WebP, AVIF, or GIF image.");
    });
    expect(fileInput.getAttribute("aria-invalid")).toBe("true");
    expect(fileInput.getAttribute("aria-describedby")).toBe(alertRegion.id);
    expect(statusRegion.textContent).toBe("");

    // Staging a valid photo clears the error, restores helper aria-describedby, and announces "Photo ready.".
    const firstFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "first.jpg", { type: "image/jpeg" });
    await user.upload(fileInput, firstFile);

    await vi.waitFor(() => {
      expect(statusRegion.textContent).toBe("Photo ready.");
    });
    expect(alertRegion.textContent).toBe("");
    expect(fileInput.getAttribute("aria-invalid")).toBeNull();
    expect(fileInput.getAttribute("aria-describedby")).toBe(hintId);

    // Replacing the staged photo clears status at start and announces "Photo replaced.".
    let resolveReplace!: (file: File) => void;
    shrinkPhoto.mockImplementationOnce(
      () =>
        new Promise<File>((resolve) => {
          resolveReplace = resolve;
        }),
    );
    const secondFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "second.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInput, { target: { files: [secondFile] } });

    await vi.waitFor(() => {
      expect(statusRegion.textContent).toBe("");
    });
    resolveReplace(secondFile);
    await vi.waitFor(() => {
      expect(statusRegion.textContent).toBe("Photo replaced.");
    });

    // Removing the photo announces "Photo removed." and restores focus to the file input.
    await user.click(screen.getByRole("button", { name: "Remove image" }));
    await vi.waitFor(() => {
      expect(statusRegion.textContent).toBe("Photo removed.");
      expect(document.activeElement).toBe(fileInput);
    });
  });

  it("includes an Open bag link in the error toast when Save & add another fails to upload the staged photo", async () => {
    const navigateMock = vi.fn().mockResolvedValue(undefined);
    installNavigation(navigateMock);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:another-fail");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("Photo storage is temporarily unavailable.", {
          status: 503,
          headers: { "Content-Type": "text/plain" },
        }),
      ),
    );
    rawActions.bags.create = vi.fn().mockResolvedValue({
      data: makeBag({ id: 94, name: "Second Bag", roaster: null }),
    });
    rawActions.options.list = vi.fn().mockResolvedValue({ data: makeOptions() });

    try {
      const { container } = render(AddBag, {
        props: {
          lists: initialLists,
          today: TODAY,
          pricing: null,
        },
      });
      const user = userEvent.setup();

      await user.type(screen.getByLabelText("Name"), "Second Bag");
      await user.click(screen.getByRole("button", { name: "Today" }));
      const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      await user.upload(
        fileInput,
        new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bag.jpg", { type: "image/jpeg" }),
      );
      await vi.waitFor(() => expect(screen.getByRole("img", { name: "Selected bag preview" })).toBeTruthy());

      await user.click(screen.getByRole("button", { name: "Save & add another" }));

      await vi.waitFor(() => {
        expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
      });
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:another-fail");

      const toasts = document.querySelector<HTMLElement>("[data-toast-list]")!;
      expect(within(toasts).getByText(/Added Second Bag, but the photo couldn’t be uploaded\./)).toBeTruthy();
      const openBagBtn = within(toasts).getByRole("button", { name: "Open bag" });
      await user.click(openBagBtn);
      expect(navigateMock).toHaveBeenCalledWith("/bags/94", undefined);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("validates staged photo type, 5 MB limit, and local read failures before staging", async () => {
    const { container } = render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const photoSection = container.querySelector<HTMLElement>('[data-form-section="photo"]')!;
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;

    await fireEvent.change(fileInput, {
      target: { files: [new File(["pdf"], "doc.pdf", { type: "application/pdf" })] },
    });
    await vi.waitFor(() => {
      expect(within(photoSection).getByRole("alert").textContent).toBe("Choose a JPEG, PNG, WebP, AVIF, or GIF image.");
    });
    expect(screen.queryByRole("img", { name: "Selected bag preview" })).toBeNull();

    await fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.gif", { type: "image/gif" })] },
    });
    await vi.waitFor(() => {
      expect(within(photoSection).getByRole("alert").textContent).toBe("Choose an image under 5 MB.");
    });

    shrinkPhoto.mockRejectedValueOnce(new Error("decode crash"));
    await fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array([0xff, 0xd8])], "bad.jpg", { type: "image/jpeg" })] },
    });
    await vi.waitFor(() => {
      expect(within(photoSection).getByRole("alert").textContent).toBe("Couldn’t read that image. Try another file.");
    });
  });

  it("guards unsaved changes when only a photo is staged without writing a sessionStorage draft", async () => {
    const navigateMock = vi.fn().mockResolvedValue(undefined);
    installNavigation(navigateMock);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo-only-1");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const confirmMock = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmMock);

    try {
      const { container } = render(AddBag, {
        props: {
          lists: initialLists,
          today: TODAY,
          pricing: null,
        },
      });
      const user = userEvent.setup();

      const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "solo.jpg", { type: "image/jpeg" });
      await user.upload(fileInput, file);
      await vi.waitFor(() => {
        expect(screen.getByRole("img", { name: "Selected bag preview" })).toBeTruthy();
      });

      const unloadEvent = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unloadEvent);
      expect(unloadEvent.defaultPrevented).toBe(true);
      expect(canLeaveDemo()).toBe(false);
      expect(confirmMock).toHaveBeenCalledWith("Discard unsaved changes?");

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.getByText("Discard unsaved changes?")).toBeTruthy();
      expect(navigateMock).not.toHaveBeenCalled();

      window.dispatchEvent(new Event("pagehide"));
      expect(sessionStorage.getItem("offroast:add-draft")).toBeNull();

      // Removing the staged photo clears the unsaved guard and allows immediate cancel.
      await user.click(screen.getByRole("button", { name: "Remove image" }));
      expect(screen.queryByRole("img", { name: "Selected bag preview" })).toBeNull();
      expect(screen.queryByText("Discard unsaved changes?")).toBeNull();

      const cleanUnload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(cleanUnload);
      expect(cleanUnload.defaultPrevented).toBe(false);

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(navigateMock).toHaveBeenCalledWith("/", undefined);
    } finally {
      installNavigation(async () => {});
      vi.unstubAllGlobals();
    }
  });

  it("notes a dropped photo on draft restore, clears the note on re-select, and clears the staged photo on Clear draft", async () => {
    let urlCounter = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:draft-photo-${++urlCounter}`);
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const { container } = render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "El Paraiso Pink Bourbon");
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const firstFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "first.jpg", { type: "image/jpeg" });
    await user.upload(fileInput, firstFile);
    await vi.waitFor(() => {
      expect(screen.getByRole("img", { name: "Selected bag preview" })).toBeTruthy();
    });

    // Simulate leaving / reloading the page.
    cleanup();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:draft-photo-1");
    expect(JSON.parse(sessionStorage.getItem("offroast:add-draft")!).hadExtra).toBe(true);

    // Remount AddBag: draft is restored with the photo-dropped note.
    const restored = render(AddBag, {
      props: {
        lists: initialLists,
        today: TODAY,
        pricing: null,
      },
    });
    const liveStatus = restored.container.querySelector(
      'form span[role="status"][aria-live="polite"][aria-atomic="true"]',
    ) as HTMLElement;
    const clearDraftBtn = screen.getByRole("button", { name: "Clear draft" });
    expect(liveStatus.textContent).toBe("Unfinished bag restored. Select your photo again.");
    expect(clearDraftBtn.parentElement?.textContent).toContain("Unfinished bag restored. Select your photo again.");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("El Paraiso Pink Bourbon");

    // Re-selecting a photo clears the stale photo note from the banner and LiveStatus.
    const restoredFileInput = restored.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const secondFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "second.jpg", { type: "image/jpeg" });
    await user.upload(restoredFileInput, secondFile);
    await vi.waitFor(() => {
      expect(screen.getByRole("img", { name: "Selected bag preview" }).getAttribute("src")).toBe("blob:draft-photo-2");
    });
    expect(liveStatus.textContent).toBe("Unfinished bag restored.");
    expect(clearDraftBtn.parentElement?.textContent).toContain("Unfinished bag restored.");
    expect(clearDraftBtn.parentElement?.textContent).not.toContain("Select your photo again.");

    // Confirming Clear draft resets the form and removes the newly staged photo.
    await user.click(screen.getByRole("button", { name: "Clear draft" }));
    await user.click(screen.getByRole("button", { name: "Yes, clear" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("img", { name: "Selected bag preview" })).toBeNull();
    expect(screen.getByText("Upload photo")).toBeTruthy();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:draft-photo-2");
    expect(sessionStorage.getItem("offroast:add-draft")).toBeNull();
    expect(liveStatus.textContent).toBe("Draft cleared.");
  });
});
