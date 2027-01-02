import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompactSubscriptionView, OrderListItem, SubscriptionView } from "../../src/lib/db/pricing";

const pricing = vi.hoisted(() => ({
  ordersPage: vi.fn(),
  createOrder: vi.fn(),
  createSubscription: vi.fn(),
  updateSubscription: vi.fn(),
  deleteSubscription: vi.fn(),
}));
const actions = vi.hoisted(() => ({}));
const navigate = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
const queueToast = vi.hoisted(() => vi.fn());
const reloadWithToast = vi.hoisted(() => vi.fn());

vi.mock("../../src/lib/client", () => ({
  actions: Object.assign(actions, { pricing }),
  NETWORK_ERROR: "Couldn't reach Off Roast. Check your connection and try again.",
  navigate,
  onNavFailed: () => () => {},
  refresh,
  route: (path: string) => path,
}));
vi.mock("../../src/lib/toast", () => ({
  queueToast,
  reloadWithToast,
}));

import { hasUnsavedChanges } from "../../src/lib/unsaved";
import PricesSettings from "../../src/components/pricing/PricesSettings.svelte";

const activeAlerts = () => screen.queryAllByRole("alert").filter((el) => el.textContent?.trim());

const makeSub = (overrides: Partial<SubscriptionView> & { id: number; seller: string }): SubscriptionView => ({
  name: null,
  bags_per_box: 2,
  price_cents: 3600,
  shipping_cents: 0,
  tax_cents: 0,
  active: true,
  ended: false,
  box_cents: 3600,
  boxes: [],
  ...overrides,
});

const boxOrder: OrderListItem = {
  id: 101,
  seller: "SEY",
  subscription_id: 3,
  ordered_on: "2026-11-01",
  box: true,
  label: "SEY box, Nov 2026",
  summary: "2 bags, $36",
  bags: 2,
  expected: 2,
  total_cents: 3600,
  shipping_cents: 0,
  open: false,
};

const subscriptions: SubscriptionView[] = [
  makeSub({ id: 1, seller: "Shoebox", name: "Decaf" }),
  makeSub({ id: 2, seller: "Airworks" }),
  makeSub({ id: 3, seller: "SEY", boxes: [boxOrder] }),
];

beforeEach(() => {
  pricing.ordersPage.mockResolvedValue({ data: { orders: [], hasMore: false, nextCursor: null } });
  pricing.createOrder.mockResolvedValue({ data: { id: 55 } });
  pricing.createSubscription.mockResolvedValue({ data: { id: 99 } });
  pricing.updateSubscription.mockResolvedValue({ data: { ok: true } });
  pricing.deleteSubscription.mockResolvedValue({ data: { ok: true } });
  navigate.mockReset();
  refresh.mockReset();
  queueToast.mockReset();
  reloadWithToast.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PricesSettings opt-in callout", () => {
  const calloutCopy = "Price tracking is optional and off by default.";

  it("hides the opt-in callout when price tracking is enabled", () => {
    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
    });

    expect(screen.queryByText(calloutCopy)).toBeNull();
    expect(screen.getByRole("switch", { name: "Track prices" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("heading", { name: "Subscriptions" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Orders" })).toBeTruthy();
  });

  it("shows the opt-in callout when price tracking is disabled", () => {
    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: [],
      tracking: false,
    });

    expect(screen.getByText(calloutCopy)).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Track prices" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("heading", { name: "Subscriptions" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Orders" })).toBeNull();
  });

  it("reveals the opt-in callout when toggled off and hides it again when toggled back on", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ data: { ok: true } });
    Object.assign(actions, { settings: { update } });
    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
    });

    const toggle = screen.getByRole("switch", { name: "Track prices" });
    expect(screen.queryByText(calloutCopy)).toBeNull();

    await user.click(toggle);
    await vi.waitFor(() => {
      expect(screen.getByText(calloutCopy)).toBeTruthy();
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("heading", { name: "Subscriptions" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Orders" })).toBeNull();

    await user.click(toggle);
    await vi.waitFor(() => {
      expect(screen.queryByText(calloutCopy)).toBeNull();
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("heading", { name: "Subscriptions" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Orders" })).toBeTruthy();
  });

  it("keeps the opt-in callout hidden if turning price tracking off fails", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ error: { message: "Couldn’t save." } });
    Object.assign(actions, { settings: { update } });
    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
    });

    const toggle = screen.getByRole("switch", { name: "Track prices" });
    await user.click(toggle);

    await vi.waitFor(() => {
      expect(
        activeAlerts()
          .map((el) => el.textContent)
          .join(" "),
      ).toContain("Couldn’t save.");
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(calloutCopy)).toBeNull();
    expect(screen.getByRole("heading", { name: "Subscriptions" })).toBeTruthy();
  });
});

describe("PricesSettings delete confirmation", () => {
  it("replaces Remove with explicit prompt, Yes, remove, and Keep controls and moves focus safely", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    const removeBtn = within(row).getByRole("button", { name: /^Remove\b/ });

    await user.click(removeBtn);

    const group = within(row).getByRole("group", { name: "Remove Shoebox Decaf?" });
    expect(group).toBeTruthy();

    const confirmBtn = within(group).getByRole("button", { name: "Yes, remove" });
    const keepBtn = within(group).getByRole("button", { name: "Keep" });

    expect(confirmBtn.classList.contains("btn-danger")).toBe(true);
    expect(confirmBtn.classList.contains("row-action-danger")).toBe(false);
    expect(keepBtn.classList.contains("btn-quiet")).toBe(true);
    expect(confirmBtn.getAttribute("aria-describedby")).toBe("confirm-remove-1");
    expect(keepBtn.getAttribute("aria-describedby")).toBe("confirm-remove-1");

    // Focus moves to Keep instead of dropping to document.body.
    expect(document.activeElement).toBe(keepBtn);
    expect(within(row).queryByRole("button", { name: /^Remove\b/ })).toBeNull();
  });

  it("cancels on Keep and returns focus to that row's Remove button", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(row).getByRole("button", { name: "Keep" }));

    expect(within(row).queryByText("Remove Shoebox Decaf?")).toBeNull();
    const restoredRemove = within(row).getByRole("button", { name: /^Remove\b/ });
    expect(document.activeElement).toBe(restoredRemove);
    expect(pricing.deleteSubscription).not.toHaveBeenCalled();
  });

  it("cancels on Escape from confirmation buttons and returns focus to that row's Remove button", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Airworks", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: "Keep" }));

    await user.keyboard("{Escape}");

    expect(within(row).queryByText("Remove Airworks?")).toBeNull();
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: /^Remove\b/ }));

    // Also works when Escape is pressed from Yes, remove.
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    within(row).getByRole("button", { name: "Yes, remove" }).focus();
    await user.keyboard("{Escape}");

    expect(within(row).queryByText("Remove Airworks?")).toBeNull();
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: /^Remove\b/ }));
  });

  it("deletes the subscription when Yes, remove is clicked", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(row).getByRole("button", { name: "Yes, remove" }));

    expect(pricing.deleteSubscription).toHaveBeenCalledWith({ id: 1 });
    expect(reloadWithToast).toHaveBeenCalledWith({ message: "Removed Shoebox Decaf." });
  });

  it("clears or switches confirmation when acting on another subscription row", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const shoeboxRow = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    const airworksRow = screen.getByText("Airworks", { selector: ".settings-row-title" }).closest("li")!;

    // Switching Remove from one row to another moves confirmation and focus cleanly.
    await user.click(within(shoeboxRow).getByRole("button", { name: /^Remove\b/ }));
    expect(within(shoeboxRow).getByText("Remove Shoebox Decaf?")).toBeTruthy();

    await user.click(within(airworksRow).getByRole("button", { name: /^Remove\b/ }));
    expect(within(shoeboxRow).queryByText("Remove Shoebox Decaf?")).toBeNull();
    expect(within(airworksRow).getByText("Remove Airworks?")).toBeTruthy();
    expect(document.activeElement).toBe(within(airworksRow).getByRole("button", { name: "Keep" }));

    // Clicking Pause on another row clears confirmation.
    await user.click(within(shoeboxRow).getByRole("button", { name: /^Pause\b/ }));
    expect(within(airworksRow).queryByText("Remove Airworks?")).toBeNull();
    expect(pricing.updateSubscription).toHaveBeenCalledWith({ id: 1, active: false });

    // Clicking End on another row switches to End confirmation and clears Remove confirmation.
    await user.click(within(airworksRow).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(shoeboxRow).getByRole("button", { name: /^End\b/ }));
    expect(within(airworksRow).queryByText("Remove Airworks?")).toBeNull();
    expect(within(shoeboxRow).getByText("End Shoebox Decaf? Past boxes stay in Orders.")).toBeTruthy();
    await user.click(within(shoeboxRow).getByRole("button", { name: "End subscription" }));
    expect(pricing.updateSubscription).toHaveBeenCalledWith({ id: 1, ended: true });

    // Clicking Edit on another row clears confirmation.
    await user.click(within(airworksRow).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(shoeboxRow).getByRole("button", { name: /^Edit\b/ }));
    expect(within(airworksRow).queryByText("Remove Airworks?")).toBeNull();
  });

  it("keeps focus and shows Ending… while ending a subscription, and retains focus on error", async () => {
    const user = userEvent.setup();
    let resolveUpdate!: (value: { data?: Record<string, never>; error?: { message: string } }) => void;
    pricing.updateSubscription.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        }),
    );

    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^End\b/ }));

    const confirmBtn = within(row).getByRole("button", { name: "End subscription" });
    const endClick = user.click(confirmBtn);

    await vi.waitFor(() => {
      expect(confirmBtn.textContent?.trim()).toBe("Ending…");
    });
    expect(confirmBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(confirmBtn);

    resolveUpdate({ error: { message: "Couldn’t end subscription." } });
    await endClick;

    await vi.waitFor(() => {
      expect(confirmBtn.textContent?.trim()).toBe("End subscription");
    });
    expect(confirmBtn.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(confirmBtn);
    expect(within(row).getByRole("alert").textContent).toContain("Couldn’t end subscription.");
  });

  it("preserves the alignment spacer on non-deletable rows with boxes", () => {
    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
    });

    const seyRow = screen.getByText("SEY", { selector: ".settings-row-title" }).closest("li")!;
    expect(within(seyRow).queryByRole("button", { name: /^Remove\b/ })).toBeNull();
    const spacer = seyRow.querySelector('span.row-action.invisible[aria-hidden="true"]');
    expect(spacer?.textContent).toBe("Remove");
  });
});

describe("PricesSettings orders toolbar and inline creation", () => {
  const makeOrderItem = (
    id: number,
    seller: string,
    date: string,
    overrides: Partial<OrderListItem> = {},
  ): OrderListItem => ({
    id,
    seller,
    subscription_id: null,
    ordered_on: date,
    box: false,
    label: `${seller} order, ${date}`,
    summary: "2 bags, $42",
    bags: 2,
    expected: 2,
    total_cents: 4200,
    shipping_cents: 0,
    open: false,
    ...overrides,
  });

  it("hides Subscriptions and Orders when price tracking is off", () => {
    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["SEY"],
      tracking: false,
      today: "2026-12-20",
    });

    expect(screen.queryByRole("heading", { name: "Orders" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New order" })).toBeNull();
  });

  it("opens the inline New order form, validates parts, creates a one-off order, and navigates to it", async () => {
    const user = userEvent.setup();
    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: ["La Cabra", "SEY"],
      tracking: true,
      today: "2026-12-20",
    });

    await user.click(screen.getByRole("button", { name: "New order" }));
    expect(screen.getByRole("button", { name: "Save order" })).toBeTruthy();

    // Parts exceeding total fail validation before calling createOrder.
    await user.type(screen.getByLabelText("Total ($)"), "10");
    await user.type(screen.getByLabelText("Shipping ($)"), "12");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(
      activeAlerts()
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("more than the total charged");
    expect(pricing.createOrder).not.toHaveBeenCalled();

    // Valid values submit createOrder and open the new order page.
    await user.type(screen.getByRole("combobox", { name: "Seller" }), "La Cabra");
    await user.clear(screen.getByLabelText("Total ($)"));
    await user.type(screen.getByLabelText("Total ($)"), "48.00");
    await user.clear(screen.getByLabelText("Shipping ($)"));
    await user.type(screen.getByLabelText("Shipping ($)"), "8.00");
    await user.type(screen.getByLabelText("Note"), "Holiday filter bundle");
    await user.click(screen.getByRole("button", { name: "Save order" }));

    expect(pricing.createOrder).toHaveBeenCalledWith({
      seller: "La Cabra",
      ordered_on: "2026-12-20",
      total_cents: 4800,
      shipping_cents: 800,
      tax_cents: 0,
      discount_cents: 0,
      note: "Holiday filter bundle",
    });
    expect(queueToast).toHaveBeenCalledWith({ message: "Order created." });
    expect(navigate).toHaveBeenCalledWith("/orders/55");
  });

  it("filters orders live by query and seller and removes the 12-row cap when filtered", async () => {
    const user = userEvent.setup();
    const manyOrders: OrderListItem[] = Array.from({ length: 15 }, (_, idx) =>
      makeOrderItem(idx + 1, idx === 14 ? "Tim Wendelboe" : "La Cabra", `2026-11-${String(28 - idx).padStart(2, "0")}`),
    );
    render(PricesSettings, {
      subscriptions: [],
      orders: manyOrders,
      sellers: ["La Cabra", "Tim Wendelboe"],
      tracking: true,
      today: "2026-12-20",
    });

    // Unfiltered list is capped at 12 rows.
    expect(screen.getByRole("button", { name: "Show all 15" })).toBeTruthy();
    expect(screen.queryByText("Tim Wendelboe order, 2026-11-14")).toBeNull();

    // Filtering by seller shows all 14 La Cabra orders without the 12-row cap.
    const sellerSelect = screen.getByRole("combobox", { name: "Filter by seller" });
    sellerSelect.querySelector("option")!.setAttribute("disabled", "");
    await user.selectOptions(sellerSelect, "La Cabra");
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    expect(screen.getAllByRole("link", { name: /^La Cabra order/ })).toHaveLength(14);

    // Search query narrows further and finds the 15th order when seller is cleared.
    sellerSelect.querySelector("option")!.removeAttribute("disabled");
    await user.selectOptions(sellerSelect, "");
    await user.type(screen.getByRole("searchbox", { name: "Search orders" }), "Wendelboe");
    expect(screen.getByRole("link", { name: /Tim Wendelboe order/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^La Cabra order/ })).toBeNull();
  });
});

describe("PricesSettings unsaved drafts", () => {
  const props = { subscriptions, orders: [], sellers: ["Shoebox"], tracking: true, today: "2026-12-20" };
  const editShoebox = async (user: ReturnType<typeof userEvent.setup>) => {
    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Edit\b/ }));
    await user.type(screen.getByLabelText("Name"), " box");
  };
  const fillOrder = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "New order" }));
    await user.type(screen.getByLabelText("Total ($)"), "48");
  };

  it("guards a dirty New order draft and asks before Cancel drops it", async () => {
    const user = userEvent.setup();
    render(PricesSettings, props);
    await user.click(screen.getByRole("button", { name: "New order" }));
    expect(hasUnsavedChanges()).toBe(false);
    await user.type(screen.getByLabelText("Total ($)"), "48");
    expect(hasUnsavedChanges()).toBe(true);
    expect(screen.getByRole("button", { name: "Save order" }).classList.contains("btn-small")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByLabelText("Total ($)")).toBeNull();
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("asks about a subscription draft before creating an order, then leaves unguarded", async () => {
    const user = userEvent.setup();
    let guardedOnLeave: boolean | undefined;
    navigate.mockImplementation(() => (guardedOnLeave = hasUnsavedChanges()));
    render(PricesSettings, props);
    await editShoebox(user);
    await fillOrder(user);

    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(screen.getByText("Discard your unsaved subscription changes?")).toBeTruthy();
    expect(pricing.createOrder).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(pricing.createOrder).toHaveBeenCalledTimes(1);
    expect(guardedOnLeave).toBe(false);
  });

  it("asks about an order draft before saving a subscription", async () => {
    const user = userEvent.setup();
    render(PricesSettings, props);
    await fillOrder(user);
    await editShoebox(user);

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Discard your unsaved order?")).toBeTruthy();
    expect(pricing.updateSubscription).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(pricing.updateSubscription).toHaveBeenCalledTimes(1);
  });

  it("asks before another row's action reloads over a draft", async () => {
    const user = userEvent.setup();
    render(PricesSettings, props);
    await editShoebox(user);
    const other = screen.getByText("Airworks", { selector: ".settings-row-title" }).closest("li")!;

    await user.click(within(other).getByRole("button", { name: /^Pause\b/ }));
    expect(pricing.updateSubscription).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(document.activeElement).toBe(within(other).getByRole("button", { name: /^Pause\b/ }));
    expect(hasUnsavedChanges()).toBe(true);

    await user.click(within(other).getByRole("button", { name: /^Pause\b/ }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(pricing.updateSubscription).toHaveBeenCalledWith({ id: 2, active: false });
  });

  it("drops the guard while Track prices is off", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ data: { ok: true } });
    Object.assign(actions, { settings: { update } });
    render(PricesSettings, props);
    await editShoebox(user);
    await user.click(screen.getByRole("switch", { name: "Track prices" }));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(false));
  });
});

describe("PricesSettings lazy hydration, deduplicated boxes, and paginated orders", () => {
  const makeOrderItem = (
    id: number,
    seller: string,
    date: string,
    overrides: Partial<OrderListItem> = {},
  ): OrderListItem => ({
    id,
    seller,
    subscription_id: null,
    ordered_on: date,
    box: false,
    label: `${seller} order, ${date}`,
    summary: "2 bags, $42",
    bags: 2,
    expected: 2,
    total_cents: 4200,
    shipping_cents: 0,
    open: false,
    ...overrides,
  });

  it("triggers refresh() when toggling Track prices on from an unhydrated tracking: false state", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ data: { ok: true } });
    Object.assign(actions, { settings: { update } });
    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      subscriptionBoxes: [],
      sellers: [],
      tracking: false,
      today: "2026-12-20",
    });

    await user.click(screen.getByRole("switch", { name: "Track prices" }));
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("resolves subscription box links older than the first 12 orders and hides Remove with spacer", () => {
    const recentOrders = Array.from({ length: 12 }, (_, idx) =>
      makeOrderItem(200 - idx, "La Cabra", `2026-12-${String(20 - idx).padStart(2, "0")}`),
    );
    const olderBox: OrderListItem = {
      id: 10,
      seller: "SEY",
      subscription_id: 3,
      ordered_on: "2026-01-15",
      box: true,
      label: "SEY box, Jan 2026",
      summary: "2 bags, $36",
      bags: 2,
      expected: 2,
      total_cents: 3600,
      shipping_cents: 0,
      open: false,
    };
    const compactSubs: CompactSubscriptionView[] = [
      {
        id: 1,
        seller: "Shoebox",
        name: "Decaf",
        bags_per_box: 2,
        price_cents: 3600,
        shipping_cents: 0,
        tax_cents: 0,
        active: true,
        ended: false,
        box_cents: 3600,
        boxIds: [],
      },
      {
        id: 3,
        seller: "SEY",
        name: null,
        bags_per_box: 2,
        price_cents: 3600,
        shipping_cents: 0,
        tax_cents: 0,
        active: true,
        ended: false,
        box_cents: 3600,
        boxIds: [olderBox.id],
      },
    ];

    render(PricesSettings, {
      subscriptions: compactSubs,
      orders: recentOrders,
      subscriptionBoxes: [olderBox],
      sellers: ["La Cabra", "SEY", "Shoebox"],
      tracking: true,
      today: "2026-12-20",
    });

    const seyRow = screen.getByText("SEY", { selector: ".settings-row-title" }).closest("li")!;
    const boxLink = within(seyRow).getByRole("link", { name: "Jan 2026" });
    expect(boxLink.getAttribute("href")).toBe("/orders/10");
    expect(within(seyRow).queryByRole("button", { name: /^Remove\b/ })).toBeNull();
    expect(seyRow.querySelector('span.row-action.invisible[aria-hidden="true"]')?.textContent).toBe("Remove");
  });

  it("fetches and appends additional orders on expand, guards duplicate clicks, and surfaces errors", async () => {
    const user = userEvent.setup();
    const firstPage = Array.from({ length: 12 }, (_, idx) =>
      makeOrderItem(20 - idx, "La Cabra", `2026-12-${String(20 - idx).padStart(2, "0")}`),
    );
    const secondPage = [
      makeOrderItem(8, "Tim Wendelboe", "2026-12-08"),
      makeOrderItem(7, "Tim Wendelboe", "2026-12-07"),
    ];

    let resolvePage: ((value: unknown) => void) | undefined;
    pricing.ordersPage.mockResolvedValueOnce({ error: { message: "Temporary failure" } }).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePage = resolve;
        }),
    );

    render(PricesSettings, {
      subscriptions: [],
      orders: firstPage,
      subscriptionBoxes: [],
      hasMoreOrders: true,
      nextOrdersCursor: { ordered_on: "2026-12-09", id: 9 },
      sellers: ["La Cabra", "Tim Wendelboe"],
      tracking: true,
      today: "2026-12-20",
    });

    const expandBtn = screen.getByRole("button", { name: "Show more orders" });
    await user.click(expandBtn);
    expect(
      activeAlerts()
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("Temporary failure");

    // Retry and click twice rapidly while in-flight -> only one extra request is issued.
    await user.click(expandBtn);
    await user.click(screen.getByRole("button", { name: "Loading…" }));
    expect(pricing.ordersPage).toHaveBeenCalledTimes(2);
    expect(pricing.ordersPage).toHaveBeenLastCalledWith({
      limit: 24,
      cursor: { ordered_on: "2026-12-09", id: 9 },
    });

    resolvePage?.({ data: { orders: secondPage, hasMore: false, nextCursor: null } });

    await vi.waitFor(() => {
      expect(screen.getByRole("link", { name: /Tim Wendelboe order, 2026-12-08/ })).toBeTruthy();
      expect(screen.getByRole("link", { name: /Tim Wendelboe order, 2026-12-07/ })).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Show fewer" })).toBeTruthy();
  });

  it("includes older sellers in the filter dropdown and loads remaining pages when searching or filtering", async () => {
    const user = userEvent.setup();
    const firstPage = Array.from({ length: 12 }, (_, idx) =>
      makeOrderItem(20 - idx, "La Cabra", `2026-12-${String(20 - idx).padStart(2, "0")}`),
    );
    const olderPage = [makeOrderItem(2, "Tim Wendelboe", "2025-11-10")];
    pricing.ordersPage
      .mockResolvedValueOnce({ error: { message: "Temporary failure" } })
      .mockResolvedValueOnce({ data: { orders: olderPage, hasMore: false, nextCursor: null } });

    render(PricesSettings, {
      subscriptions: [],
      orders: firstPage,
      subscriptionBoxes: [],
      hasMoreOrders: true,
      nextOrdersCursor: { ordered_on: "2026-12-09", id: 9 },
      sellers: ["La Cabra", "Tim Wendelboe"],
      tracking: true,
      today: "2026-12-20",
    });

    const sellerSelect = screen.getByRole("combobox", { name: "Filter by seller" });
    expect(within(sellerSelect).getByRole("option", { name: "Tim Wendelboe" })).toBeTruthy();

    const searchBox = screen.getByRole("searchbox", { name: "Search orders" });
    await user.type(searchBox, "W");
    await vi.waitFor(() =>
      expect(
        activeAlerts()
          .map((el) => el.textContent)
          .join(" "),
      ).toContain("Temporary failure"),
    );
    expect(pricing.ordersPage).toHaveBeenCalledTimes(1);

    await user.type(searchBox, "endelboe");

    await vi.waitFor(() => {
      expect(pricing.ordersPage).toHaveBeenCalledTimes(2);
      expect(pricing.ordersPage).toHaveBeenLastCalledWith({
        limit: 100,
        cursor: { ordered_on: "2026-12-09", id: 9 },
      });
      expect(screen.getByRole("link", { name: /Tim Wendelboe order, 2025-11-10/ })).toBeTruthy();
    });
    expect(activeAlerts()).toHaveLength(0);
    expect(screen.queryByRole("link", { name: /^La Cabra order/ })).toBeNull();
  });

  it("shows an error state with Retry search and Clear filters instead of No orders match when filtered pagination fails, and retries without clearing filters", async () => {
    const user = userEvent.setup();
    const firstPage = Array.from({ length: 12 }, (_, idx) =>
      makeOrderItem(20 - idx, "La Cabra", `2026-12-${String(20 - idx).padStart(2, "0")}`),
    );
    const olderPage = [makeOrderItem(2, "Tim Wendelboe", "2025-11-10")];
    pricing.ordersPage.mockResolvedValue({ error: { message: "Temporary failure" } });

    render(PricesSettings, {
      subscriptions: [],
      orders: firstPage,
      subscriptionBoxes: [],
      hasMoreOrders: true,
      nextOrdersCursor: { ordered_on: "2026-12-09", id: 9 },
      sellers: ["La Cabra", "Tim Wendelboe"],
      tracking: true,
      today: "2026-12-20",
    });

    const searchBox = screen.getByRole("searchbox", { name: "Search orders" });
    await user.type(searchBox, "Wendelboe");

    await vi.waitFor(() => {
      expect(
        activeAlerts()
          .map((el) => el.textContent)
          .join(" "),
      ).toContain("Temporary failure");
    });
    expect(screen.queryByText("No orders match.")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry search" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();

    const callsBeforeRetry = pricing.ordersPage.mock.calls.length;
    pricing.ordersPage.mockResolvedValueOnce({ data: { orders: olderPage, hasMore: false, nextCursor: null } });
    await user.click(screen.getByRole("button", { name: "Retry search" }));

    await vi.waitFor(() => {
      expect(screen.getByRole("link", { name: /Tim Wendelboe order, 2025-11-10/ })).toBeTruthy();
    });
    expect(pricing.ordersPage).toHaveBeenCalledTimes(callsBeforeRetry + 1);
    expect(pricing.ordersPage).toHaveBeenLastCalledWith({
      limit: 100,
      cursor: { ordered_on: "2026-12-09", id: 9 },
    });
    expect((searchBox as unknown as HTMLInputElement).value).toBe("Wendelboe");
    expect(activeAlerts()).toHaveLength(0);
  });

  it("handles rejected ordersPage promises by setting NETWORK_ERROR and resetting loading state", async () => {
    const user = userEvent.setup();
    const firstPage = Array.from({ length: 12 }, (_, idx) =>
      makeOrderItem(20 - idx, "La Cabra", `2026-12-${String(20 - idx).padStart(2, "0")}`),
    );
    pricing.ordersPage.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    render(PricesSettings, {
      subscriptions: [],
      orders: firstPage,
      subscriptionBoxes: [],
      hasMoreOrders: true,
      nextOrdersCursor: { ordered_on: "2026-12-09", id: 9 },
      sellers: ["La Cabra", "Tim Wendelboe"],
      tracking: true,
      today: "2026-12-20",
    });

    const sellerSelect = screen.getByRole("combobox", { name: "Filter by seller" });
    sellerSelect.querySelector("option")!.setAttribute("disabled", "");
    await user.selectOptions(sellerSelect, "Tim Wendelboe");

    await vi.waitFor(() => {
      expect(
        activeAlerts()
          .map((el) => el.textContent)
          .join(" "),
      ).toContain("Couldn't reach Off Roast");
    });
    expect(screen.queryByText("Searching older orders…")).toBeNull();
    expect(screen.queryByText("No orders match.")).toBeNull();
    const retryBtn = screen.getByRole("button", { name: "Retry search" });
    expect((retryBtn as unknown as HTMLButtonElement).disabled).toBe(false);
    expect(retryBtn.getAttribute("aria-disabled")).toBeNull();
  });

  it("keeps partial filtered matches visible and offers inline Retry search when older pages fail", async () => {
    const user = userEvent.setup();
    const firstPage = [makeOrderItem(20, "La Cabra", "2026-12-20"), makeOrderItem(19, "SEY", "2026-12-19")];
    const olderPage = [makeOrderItem(5, "La Cabra", "2025-10-01")];
    pricing.ordersPage
      .mockResolvedValueOnce({ error: { message: "Upstream timeout" } })
      .mockResolvedValueOnce({ data: { orders: olderPage, hasMore: false, nextCursor: null } });

    render(PricesSettings, {
      subscriptions: [],
      orders: firstPage,
      subscriptionBoxes: [],
      hasMoreOrders: true,
      nextOrdersCursor: { ordered_on: "2026-12-19", id: 19 },
      sellers: ["La Cabra", "SEY"],
      tracking: true,
      today: "2026-12-20",
    });

    const sellerSelect = screen.getByRole("combobox", { name: "Filter by seller" });
    sellerSelect.querySelector("option")!.setAttribute("disabled", "");
    await user.selectOptions(sellerSelect, "La Cabra");

    await vi.waitFor(() => {
      expect(
        activeAlerts()
          .map((el) => el.textContent)
          .join(" "),
      ).toContain("Upstream timeout");
    });
    expect(screen.getByRole("link", { name: /La Cabra order, 2026-12-20/ })).toBeTruthy();
    expect(
      activeAlerts()
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("older orders");

    await user.click(screen.getByRole("button", { name: "Retry search" }));

    await vi.waitFor(() => {
      expect(screen.getByRole("link", { name: /La Cabra order, 2025-10-01/ })).toBeTruthy();
    });
    expect(activeAlerts()).toHaveLength(0);
  });
  it("initializes orderSeller from initialSeller and loads remaining pages for matching orders", async () => {
    const firstPage = Array.from({ length: 12 }, (_, idx) =>
      makeOrderItem(20 - idx, "La Cabra", `2026-12-${String(20 - idx).padStart(2, "0")}`),
    );
    const olderPage = [makeOrderItem(2, "Sey Coffee", "2025-11-10")];
    pricing.ordersPage.mockResolvedValueOnce({ data: { orders: olderPage, hasMore: false, nextCursor: null } });

    render(PricesSettings, {
      subscriptions: [],
      orders: firstPage,
      subscriptionBoxes: [],
      hasMoreOrders: true,
      nextOrdersCursor: { ordered_on: "2026-12-09", id: 9 },
      sellers: ["La Cabra", "Sey Coffee"],
      tracking: true,
      today: "2026-12-20",
      initialSeller: "Sey Coffee",
    });

    const sellerSelect = screen.getByRole("combobox", { name: "Filter by seller" }) as unknown as HTMLSelectElement;
    expect(sellerSelect.value).toBe("Sey Coffee");

    await vi.waitFor(() => {
      expect(pricing.ordersPage).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("link", { name: /Sey Coffee order, 2025-11-10/ })).toBeTruthy();
    });
    expect(screen.queryByRole("link", { name: /^La Cabra order/ })).toBeNull();
  });
});

describe("PricesSettings currency selector", () => {
  it("hides the currency selector when price tracking is off and shows it inside Price tracking when on", () => {
    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: [],
      tracking: false,
      currency: "USD",
    });
    expect(screen.queryByLabelText("Currency")).toBeNull();
    cleanup();

    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
      currency: "USD",
    });
    const select = screen.getByLabelText("Currency") as unknown as HTMLSelectElement;
    expect(select.value).toBe("USD");
    expect(select.classList.contains("field")).toBe(true);
    expect(select.classList.contains("field-small")).toBe(false);
    expect(
      screen.getByText(
        "Used for order forms, bag costs, Stats, and Rewind. Changing it keeps face values; switching to a zero-decimal currency rounds cents to whole units.",
      ),
    ).toBeTruthy();
  });

  it("saves the selected currency, reformats orders and subscriptionBoxes summaries immediately, and accepts its symbol in forms", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ data: { currency: "EUR" } });
    Object.assign(actions, { settings: { update } });
    const olderBox: OrderListItem = {
      id: 10,
      seller: "SEY",
      subscription_id: 3,
      ordered_on: "2026-01-15",
      box: true,
      label: "SEY box, Jan 2026",
      summary: "2 bags, $36 incl. $4 shipping",
      bags: 2,
      expected: 2,
      total_cents: 3600,
      shipping_cents: 400,
      open: false,
    };
    const compactSubs: CompactSubscriptionView[] = [
      {
        id: 3,
        seller: "SEY",
        name: null,
        bags_per_box: 2,
        price_cents: 3600,
        shipping_cents: 0,
        tax_cents: 0,
        active: true,
        ended: false,
        box_cents: 3600,
        boxIds: [101, 10],
      },
    ];

    render(PricesSettings, {
      subscriptions: compactSubs,
      orders: [boxOrder],
      subscriptionBoxes: [olderBox],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
      currency: "USD",
      today: "2026-12-10",
    });

    expect(screen.getByRole("link", { name: "Jan 2026" }).getAttribute("title")).toBe("2 bags, $36 incl. $4 shipping");
    expect(screen.getByText("2 bags, $36")).toBeTruthy();

    const selectEl = screen.getByLabelText("Currency");
    await user.selectOptions(selectEl, "EUR");

    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledWith({ currency: "EUR" });
    });
    expect((selectEl as unknown as HTMLSelectElement).value).toBe("EUR");
    expect(screen.getAllByText(/€36 all-in/).length).toBeGreaterThan(0);
    expect(screen.getByText("2 bags, €36")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nov 2026" }).getAttribute("title")).toBe("2 bags, €36");
    expect(screen.getByRole("link", { name: "Jan 2026" }).getAttribute("title")).toBe("2 bags, €36 incl. €4 shipping");

    // Open New order form and verify dynamic (€) labels and € symbol parsing.
    await user.click(screen.getByRole("button", { name: "New order" }));
    const totalInput = screen.getByLabelText("Total (€)");
    await user.type(totalInput, "€18.50");
    await user.click(screen.getByRole("button", { name: "Save order" }));

    await vi.waitFor(() => {
      expect(pricing.createOrder).toHaveBeenCalledWith(expect.objectContaining({ total_cents: 1850 }));
    });
  });

  it("formats and parses zero-decimal currencies like JPY without cents", async () => {
    const user = userEvent.setup();
    render(PricesSettings, {
      subscriptions: [makeSub({ id: 1, seller: "Glitch", price_cents: 2800, box_cents: 2800 })],
      orders: [],
      sellers: ["Glitch"],
      tracking: true,
      currency: "JPY",
      today: "2026-12-10",
    });

    expect(screen.getByText(/¥2,800 all-in/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "New order" }));
    const totalInput = screen.getByLabelText("Total (¥)") as HTMLInputElement;
    expect(totalInput.getAttribute("inputmode")).toBe("numeric");
    await user.type(totalInput, "¥2,800");
    await user.click(screen.getByRole("button", { name: "Save order" }));

    await vi.waitFor(() => {
      expect(pricing.createOrder).toHaveBeenCalledWith(expect.objectContaining({ total_cents: 2800 }));
    });
  });

  it("enforces shared currency copy and max minor-unit cap on order and subscription forms", async () => {
    const user = userEvent.setup();
    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: ["La Cabra"],
      tracking: true,
      currency: "USD",
      today: "2026-12-10",
    });

    // Order form: shared decimal copy and max cap.
    await user.click(screen.getByRole("button", { name: "New order" }));
    const orderTotal = screen.getByLabelText("Total ($)");
    await user.type(orderTotal, "abc");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(
      activeAlerts()
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("Total needs to be an amount like 64 or 64.50, with no minus sign.");
    expect(pricing.createOrder).not.toHaveBeenCalled();

    await user.clear(orderTotal);
    await user.type(orderTotal, "100000.01");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(
      activeAlerts()
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("Total can be at most $100,000.");
    expect(pricing.createOrder).not.toHaveBeenCalled();

    // Subscription form: max cap and zero-decimal validation.
    cleanup();
    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: ["Glitch"],
      tracking: true,
      currency: "JPY",
      today: "2026-12-10",
    });

    await user.click(screen.getByRole("button", { name: "Add subscription" }));
    await user.type(screen.getByRole("combobox", { name: "Seller" }), "Glitch{Enter}");
    const boxPrice = screen.getByLabelText("Box price (¥)");
    expect(boxPrice.getAttribute("inputmode")).toBe("numeric");

    await user.type(boxPrice, "3200.5");
    await user.click(screen.getByRole("button", { name: "Add subscription" }));
    expect(
      activeAlerts()
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("Box price needs to be a whole amount like 3200, with no minus sign.");
    expect(document.activeElement).toBe(boxPrice);
    expect(pricing.createSubscription).not.toHaveBeenCalled();

    await user.clear(boxPrice);
    await user.type(boxPrice, "10000001");
    await user.click(screen.getByRole("button", { name: "Add subscription" }));
    expect(
      activeAlerts()
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("Box price can be at most ¥10,000,000.");
    expect(document.activeElement).toBe(boxPrice);
    expect(pricing.createSubscription).not.toHaveBeenCalled();
  });

  it("overlays FieldStatus inside the trailing edge of #currency-select on mobile while preserving save announcements", async () => {
    const user = userEvent.setup();
    let resolveUpdate!: (value: { data: { currency: string } }) => void;
    const update = vi.fn(
      () =>
        new Promise<{ data: { currency: string } }>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    Object.assign(actions, { settings: { update } });

    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: [],
      tracking: true,
      currency: "USD",
    });

    const select = screen.getByLabelText("Currency");
    const control = select.closest(".settings-row-control") as HTMLElement;
    expect(control).toBeTruthy();
    expect(control.classList.contains("relative")).toBe(true);
    expect(control.classList.contains("max-sm:w-full")).toBe(true);
    expect(select.classList.contains("max-sm:pr-12")).toBe(true);

    const statusRegions = within(control).getAllByRole("status");
    expect(statusRegions).toHaveLength(1);
    const liveRegion = statusRegions[0];
    expect(liveRegion.textContent).toBe("");

    const checkIconWrapper = control.querySelector('span[aria-hidden="true"]') as HTMLElement;
    expect(checkIconWrapper).toBeTruthy();
    expect(checkIconWrapper.classList.contains("inline-flex")).toBe(true);
    expect(checkIconWrapper.classList.contains("max-sm:pointer-events-none")).toBe(true);
    expect(checkIconWrapper.classList.contains("max-sm:absolute")).toBe(true);
    expect(checkIconWrapper.classList.contains("max-sm:inset-y-0")).toBe(true);
    expect(checkIconWrapper.classList.contains("max-sm:right-7")).toBe(true);
    expect(checkIconWrapper.classList.contains("max-sm:flex")).toBe(true);
    expect(checkIconWrapper.classList.contains("opacity-0")).toBe(true);

    const selectPromise = user.selectOptions(select, "AUD");
    await vi.waitFor(() => {
      expect(liveRegion.textContent).toBe("Saving…");
    });
    expect(checkIconWrapper.classList.contains("opacity-0")).toBe(true);

    resolveUpdate({ data: { currency: "AUD" } });
    await selectPromise;

    await vi.waitFor(() => {
      expect(liveRegion.textContent).toBe("Saved");
    });
    expect(checkIconWrapper.classList.contains("opacity-100")).toBe(true);
    expect(within(control).getAllByRole("status")).toHaveLength(1);
  });

  it("keeps focus, sets aria-disabled without native disabled, and reverts mid-save changes while saving", async () => {
    const user = userEvent.setup();
    let resolveUpdate!: (value: { data: { currency: string } }) => void;
    const update = vi.fn(
      () =>
        new Promise<{ data: { currency: string } }>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    Object.assign(actions, { settings: { update } });

    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: [],
      tracking: true,
      currency: "USD",
    });

    const selectEl = screen.getByLabelText("Currency");
    const select = selectEl as unknown as HTMLSelectElement;
    select.focus();
    expect(document.activeElement).toBe(select);
    expect(select.disabled).toBe(false);
    expect(select.getAttribute("aria-disabled")).toBeNull();
    expect(select.getAttribute("aria-invalid")).toBeNull();
    expect(select.getAttribute("aria-describedby")).toBe("currency-hint");

    const firstChange = user.selectOptions(selectEl, "EUR");
    await vi.waitFor(() => {
      expect(select.getAttribute("aria-disabled")).toBe("true");
    });
    expect(select.disabled).toBe(false);
    expect(document.activeElement).toBe(select);
    expect(select.value).toBe("EUR");
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ currency: "EUR" });

    // Attempting another selection while saving reverts the DOM value and does not send a second request.
    await fireEvent.change(selectEl, { target: { value: "GBP" } });
    expect(select.value).toBe("EUR");
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(select);

    resolveUpdate({ data: { currency: "EUR" } });
    await firstChange;

    await vi.waitFor(() => {
      expect(select.getAttribute("aria-disabled")).toBeNull();
    });
    expect(select.disabled).toBe(false);
    expect(select.value).toBe("EUR");
    expect(document.activeElement).toBe(select);
  });

  it("sets aria-invalid and links currency-error on save failure, then clears them on successful retry", async () => {
    const user = userEvent.setup();
    const update = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Couldn’t save currency." } })
      .mockResolvedValueOnce({ data: { currency: "EUR" } });
    Object.assign(actions, { settings: { update } });

    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: [],
      tracking: true,
      currency: "USD",
    });

    const selectEl = screen.getByLabelText("Currency");
    const select = selectEl as unknown as HTMLSelectElement;
    select.focus();
    expect(select.getAttribute("aria-invalid")).toBeNull();
    expect(select.getAttribute("aria-describedby")).toBe("currency-hint");

    await user.selectOptions(selectEl, "EUR");

    await vi.waitFor(() => {
      expect(select.getAttribute("aria-invalid")).toBe("true");
    });
    expect(select.value).toBe("USD");
    expect(select.disabled).toBe(false);
    expect(select.getAttribute("aria-disabled")).toBeNull();
    expect(select.getAttribute("aria-describedby")).toBe("currency-hint currency-error");
    expect(document.activeElement).toBe(select);

    const alert = document.getElementById("currency-error")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Couldn’t save currency.");

    await user.selectOptions(selectEl, "EUR");

    await vi.waitFor(() => {
      expect(select.getAttribute("aria-invalid")).toBeNull();
    });
    expect(select.value).toBe("EUR");
    expect(select.getAttribute("aria-describedby")).toBe("currency-hint");
    expect(document.activeElement).toBe(select);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("confirms decimal-boundary switches with existing pricing data and restores selection on cancel without writing", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ data: { currency: "JPY" } });
    Object.assign(actions, { settings: { update } });

    render(PricesSettings, {
      subscriptions: [makeSub({ id: 1, seller: "Shoebox", price_cents: 3600, box_cents: 3600 })],
      orders: [boxOrder],
      sellers: ["Shoebox", "SEY"],
      tracking: true,
      currency: "USD",
      today: "2026-12-10",
    });

    const select = screen.getByLabelText("Currency");
    await user.selectOptions(select, "JPY");

    expect(update).not.toHaveBeenCalled();
    const confirmGroup = screen.getByRole("group", { name: /Switch to JPY\?/ });
    expect(confirmGroup.textContent).toContain("face value");
    expect(confirmGroup.textContent).toContain("round to whole units");
    const cancelBtn = within(confirmGroup).getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancelBtn);

    // Clicking Cancel restores USD, moves focus back to the select, and skips the backend write.
    await user.click(cancelBtn);
    expect(screen.queryByRole("group", { name: /Switch to JPY\?/ })).toBeNull();
    expect((select as unknown as HTMLSelectElement).value).toBe("USD");
    expect(document.activeElement).toBe(select);
    expect(update).not.toHaveBeenCalled();

    // Pressing Escape also cancels and restores USD.
    await user.selectOptions(select, "JPY");
    expect(screen.getByRole("group", { name: /Switch to JPY\?/ })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: /Switch to JPY\?/ })).toBeNull();
    expect((select as unknown as HTMLSelectElement).value).toBe("USD");
    expect(update).not.toHaveBeenCalled();
  });

  it("rescales displayed subscriptions and orders after confirming USD <-> JPY switches", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ data: { currency: "JPY" } });
    Object.assign(actions, { settings: { update } });

    render(PricesSettings, {
      subscriptions: [makeSub({ id: 1, seller: "Shoebox", price_cents: 2000, shipping_cents: 450, box_cents: 2450 })],
      orders: [
        {
          ...boxOrder,
          total_cents: 2000,
          shipping_cents: 400,
        },
      ],
      sellers: ["Shoebox", "SEY"],
      tracking: true,
      currency: "USD",
      today: "2026-12-10",
    });

    expect(screen.getByText(/\$20 plus \$4\.50 shipping/)).toBeTruthy();
    expect(screen.getByText("2 bags, $20 incl. $4 shipping")).toBeTruthy();

    const select = screen.getByLabelText("Currency");
    await user.selectOptions(select, "JPY");
    await user.click(screen.getByRole("button", { name: "Switch to JPY" }));

    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledWith({ currency: "JPY" });
    });
    expect((select as unknown as HTMLSelectElement).value).toBe("JPY");
    expect(document.activeElement).toBe(select);
    expect(screen.getByText(/¥20 plus ¥5 shipping/)).toBeTruthy();
    expect(screen.getByText("2 bags, ¥20 incl. ¥4 shipping")).toBeTruthy();

    // Switch back JPY -> USD: confirms and rescales 20 -> $20, 4 -> $4.
    update.mockResolvedValueOnce({ data: { currency: "USD" } });
    await user.selectOptions(select, "USD");
    expect(screen.getByRole("group", { name: /Switch to USD\?/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Switch to USD" }));

    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledWith({ currency: "USD" });
    });
    expect((select as unknown as HTMLSelectElement).value).toBe("USD");
    expect(document.activeElement).toBe(select);
    expect(screen.getByText(/\$20 plus \$5 shipping/)).toBeTruthy();
    expect(screen.getByText("2 bags, $20 incl. $4 shipping")).toBeTruthy();
  });

  it("restores focus to #currency-select after confirmed zero-decimal switch fails and skips restoring when focus moved away", async () => {
    const user = userEvent.setup();
    let resolveUpdate!: (value: { data?: { currency: string }; error?: { message: string } }) => void;
    const update = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Couldn’t switch currency." } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveUpdate = resolve;
          }),
      );
    Object.assign(actions, { settings: { update } });

    render(PricesSettings, {
      subscriptions: [makeSub({ id: 1, seller: "Shoebox", price_cents: 2000, box_cents: 2000 })],
      orders: [],
      sellers: ["Shoebox"],
      tracking: true,
      currency: "USD",
    });

    const selectEl = screen.getByLabelText("Currency");
    const select = selectEl as unknown as HTMLSelectElement;
    await user.selectOptions(selectEl, "JPY");
    await user.click(screen.getByRole("button", { name: "Switch to JPY" }));

    await vi.waitFor(() => {
      expect(select.getAttribute("aria-invalid")).toBe("true");
    });
    expect(screen.queryByRole("group", { name: /Switch to JPY\?/ })).toBeNull();
    expect(select.value).toBe("USD");
    expect(document.getElementById("currency-error")?.textContent).toContain("Couldn’t switch currency.");
    expect(document.activeElement).toBe(select);

    // If focus moves outside the confirmation group before a slow save resolves, do not steal focus.
    await user.selectOptions(selectEl, "JPY");
    const confirmBtn = screen.getByRole("button", { name: "Switch to JPY" });
    const confirmClick = user.click(confirmBtn);
    await vi.waitFor(() => {
      expect(confirmBtn.textContent?.trim()).toBe("Switching…");
    });
    expect(document.activeElement).toBe(confirmBtn);

    const addSubBtn = screen.getByRole("button", { name: "Add subscription" });
    addSubBtn.focus();
    expect(document.activeElement).toBe(addSubBtn);

    resolveUpdate({ data: { currency: "JPY" } });
    await confirmClick;

    await vi.waitFor(() => {
      expect(screen.queryByRole("group", { name: /Switch to JPY\?/ })).toBeNull();
    });
    expect(select.value).toBe("JPY");
    expect(document.activeElement).toBe(addSubBtn);
  });

  it("confirms when hasPricedBags is true even without orders or subscriptions, and saves immediately when no pricing data exists", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ data: { currency: "JPY" } });
    Object.assign(actions, { settings: { update } });

    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: [],
      hasPricedBags: true,
      tracking: true,
      currency: "USD",
    });

    await user.selectOptions(screen.getByLabelText("Currency"), "JPY");
    expect(screen.getByRole("group", { name: /Switch to JPY\?/ })).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
    cleanup();

    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: [],
      hasPricedBags: false,
      tracking: true,
      currency: "USD",
    });

    await user.selectOptions(screen.getByLabelText("Currency"), "JPY");
    expect(screen.queryByRole("group", { name: /Switch to JPY\?/ })).toBeNull();
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledWith({ currency: "JPY" });
    });
  });

  it("reformats open subscription and order drafts on USD -> JPY switch without validation errors", async () => {
    const user = userEvent.setup();
    const update = vi.fn().mockResolvedValue({ data: { currency: "JPY" } });
    Object.assign(actions, { settings: { update } });

    render(PricesSettings, {
      subscriptions: [],
      orders: [],
      sellers: ["Shoebox"],
      tracking: true,
      currency: "USD",
      today: "2026-12-10",
    });

    // Open subscription form and enter "32.50" and "6"
    await user.click(screen.getByRole("button", { name: "Add subscription" }));
    await user.type(screen.getByPlaceholderText("Shoebox, Airworks…"), "Shoebox");
    const subPrice = screen.getByLabelText("Box price ($)") as HTMLInputElement;
    const subShipping = screen.getByLabelText("Shipping ($)") as HTMLInputElement;
    await user.type(subPrice, "32.50");
    await user.type(subShipping, "6");

    // Also open new order form and enter "32.50" and "32"
    await user.click(screen.getByRole("button", { name: "New order" }));
    const orderTotal = screen.getByLabelText("Total ($)") as HTMLInputElement;
    const orderShipping = screen.getByLabelText("Shipping ($)", {
      selector: "#new-order-shipping",
    }) as HTMLInputElement;
    await user.type(orderTotal, "32.50");
    await user.type(orderShipping, "32");

    // Switch USD -> JPY (no saved pricing data, so saves immediately)
    await user.selectOptions(screen.getByLabelText("Currency"), "JPY");
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledWith({ currency: "JPY" });
    });

    // Both drafts reformatted cleanly: "32.50" -> "33", "6" -> "6", "32" -> "32"
    expect((screen.getByLabelText("Box price (¥)") as HTMLInputElement).value).toBe("33");
    expect((screen.getByLabelText("Shipping (¥)", { selector: "#sub-shipping" }) as HTMLInputElement).value).toBe("6");
    expect((screen.getByLabelText("Total (¥)") as HTMLInputElement).value).toBe("33");
    expect((screen.getByLabelText("Shipping (¥)", { selector: "#new-order-shipping" }) as HTMLInputElement).value).toBe(
      "32",
    );

    // Submitting the reformatted subscription draft succeeds with 33 and 6 (not 3300 or validation error)
    await user.click(screen.getByRole("button", { name: "Add subscription" }));
    // Because order form is also dirty, confirm discarding the order draft
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await vi.waitFor(() => {
      expect(pricing.createSubscription).toHaveBeenCalledWith(
        expect.objectContaining({ seller: "Shoebox", price_cents: 33, shipping_cents: 6 }),
      );
    });
  });
});

describe("PricesSettings button hierarchy", () => {
  it("renders Add subscription and New order as quiet buttons at rest and keeps inline form submit buttons primary", async () => {
    const user = userEvent.setup();
    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
      today: "2026-12-20",
    });

    const addSubTrigger = screen.getByRole("button", { name: "Add subscription" });
    const newOrderTrigger = screen.getByRole("button", { name: "New order" });

    expect(addSubTrigger.classList.contains("btn")).toBe(true);
    expect(addSubTrigger.classList.contains("btn-small")).toBe(true);
    expect(addSubTrigger.classList.contains("btn-quiet")).toBe(true);

    expect(newOrderTrigger.classList.contains("btn")).toBe(true);
    expect(newOrderTrigger.classList.contains("btn-small")).toBe(true);
    expect(newOrderTrigger.classList.contains("btn-quiet")).toBe(true);

    // Opening the subscription form renders its submit button as a primary button without btn-quiet.
    await user.click(addSubTrigger);
    const subSubmit = screen.getByRole("button", { name: "Add subscription" });
    expect(subSubmit.getAttribute("type")).toBe("submit");
    expect(subSubmit.classList.contains("btn")).toBe(true);
    expect(subSubmit.classList.contains("btn-quiet")).toBe(false);
    expect(newOrderTrigger.classList.contains("btn-quiet")).toBe(true);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    // Opening the order form renders Save order as a primary button without btn-quiet, while New order stays quiet and disabled.
    await user.click(newOrderTrigger);
    const orderSubmit = screen.getByRole("button", { name: "Save order" });
    expect(orderSubmit.getAttribute("type")).toBe("submit");
    expect(orderSubmit.classList.contains("btn")).toBe(true);
    expect(orderSubmit.classList.contains("btn-quiet")).toBe(false);
    expect(newOrderTrigger.classList.contains("btn-quiet")).toBe(true);
    expect((newOrderTrigger as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Add subscription" }).classList.contains("btn-quiet")).toBe(true);
  });

  it("keeps the Seller suggestions closed on initial focus when editing an existing subscription", async () => {
    const user = userEvent.setup();
    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
    });

    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Edit\b/ }));

    expect(screen.queryByRole("listbox")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Add subscription" }));

    expect(screen.getByRole("listbox")).toBeTruthy();
  });
});
