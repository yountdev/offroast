import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrderPage from "../../src/components/pricing/OrderPage.svelte";
import PricesSettings from "../../src/components/pricing/PricesSettings.svelte";
import SettingToggles from "../../src/components/SettingToggles.svelte";
import type { OrderListItem, OrderView, SubscriptionView, UnlinkedBag } from "../../src/lib/db/pricing";
import { actions } from "../helpers/astro-actions";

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

const makeOrderView = (overrides: Partial<OrderView> = {}): OrderView => ({
  id: 10,
  title: "La Cabra order",
  seller: "La Cabra",
  box: false,
  ordered_on: "2026-12-12",
  total_cents: 4200,
  items_cents: null,
  shipping_cents: 600,
  tax_cents: 0,
  discount_cents: 0,
  note: null,
  expected: 2,
  missing: 0,
  missing_cents: 0,
  split: "weight",
  bags: [
    {
      id: 1,
      name: "Kamwangi",
      roaster: "La Cabra",
      roaster_id: 1,
      amount_g: 250,
      roast_date: "2026-12-08",
      item_cents: null,
      order_id: 10,
      cost_cents: 2100,
      cost_per_100g_cents: 840,
    },
    {
      id: 2,
      name: "El Paraiso",
      roaster: "La Cabra",
      roaster_id: 1,
      amount_g: 250,
      roast_date: "2026-12-09",
      item_cents: null,
      order_id: 10,
      cost_cents: 2100,
      cost_per_100g_cents: 840,
    },
  ],
  lines: [
    { label: "Coffee", cents: 3600 },
    { label: "Shipping", cents: 600 },
  ],
  ...overrides,
});

const unlinkedBags: UnlinkedBag[] = [
  { id: 3, name: "Kii AA", roaster: "Sey", amount_g: 250, roast_date: "2026-12-10" },
];

beforeEach(() => {
  actions.settings = {
    update: vi.fn().mockResolvedValue({ data: { ok: true } }),
  };
  actions.bags = {
    update: vi.fn().mockResolvedValue({ data: { id: 1 } }),
  };
  actions.pricing = {
    ordersPage: vi.fn().mockResolvedValue({ data: { orders: [], hasMore: false, nextCursor: null } }),
    createOrder: vi.fn().mockResolvedValue({ data: { id: 55 } }),
    updateOrder: vi.fn().mockResolvedValue({ data: { ok: true } }),
    deleteOrder: vi.fn().mockResolvedValue({ data: { ok: true } }),
    getOrder: vi.fn().mockResolvedValue({ data: makeOrderView() }),
    createSubscription: vi.fn().mockResolvedValue({ data: { id: 99 } }),
    updateSubscription: vi.fn().mockResolvedValue({ data: { ok: true } }),
    deleteSubscription: vi.fn().mockResolvedValue({ data: { ok: true } }),
  };
});

afterEach(() => {
  cleanup();
  delete actions.settings;
  delete actions.pricing;
  vi.restoreAllMocks();
});

describe("SettingToggles focus preservation and persistent LiveStatus alert", () => {
  it("keeps focus on the switch during save, success, and error while blocking duplicate requests and updating a pre-mounted alert", async () => {
    const user = userEvent.setup();
    const first = Promise.withResolvers<{ error?: { message: string } }>();
    const second = Promise.withResolvers<{ error?: { message: string } }>();
    const update = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    actions.settings = { update };

    render(SettingToggles, {
      items: [{ key: "show_roast_level", title: "Show roast level", hint: "Shows UL to D.", on: false }],
    });

    const toggle = screen.getByRole("switch", { name: "Show roast level" });
    const alert = document.getElementById("show_roast_level-error")!;
    expect(alert).not.toBeNull();
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.getAttribute("aria-atomic")).toBe("true");
    expect(alert.classList.contains("block")).toBe(true);
    expect(alert.classList.contains("empty:hidden")).toBe(true);
    expect(alert.textContent).toBe("");
    expect(toggle.getAttribute("aria-describedby")).toBe("show_roast_level-hint");

    toggle.focus();
    await user.click(toggle);
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    expect((toggle as unknown as HTMLButtonElement).disabled).toBe(false);

    // Duplicate activation while saving is ignored.
    await user.click(toggle);
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(toggle);

    // Success keeps focus on the switch.
    first.resolve({});
    await waitFor(() => {
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });
    expect(toggle.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(toggle);

    // Failure updates the same pre-mounted alert node and links aria-describedby.
    await user.click(toggle);
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(toggle);

    second.resolve({ error: { message: "Couldn’t save preference." } });
    await waitFor(() => {
      expect(alert.textContent).toBe("Couldn’t save preference.");
    });
    expect(document.getElementById("show_roast_level-error")).toBe(alert);
    expect(toggle.getAttribute("aria-disabled")).toBeNull();
    expect(toggle.getAttribute("aria-describedby")).toBe("show_roast_level-hint show_roast_level-error");
    expect(document.activeElement).toBe(toggle);
  });
});

describe("PricesSettings focus preservation and persistent LiveStatus alerts", () => {
  it("preserves focus on Show more orders across error and loading, and restores focus when Show more orders unmounts", async () => {
    const user = userEvent.setup();
    const firstPage = Array.from({ length: 12 }, (_, idx) =>
      makeOrderItem(20 - idx, "La Cabra", `2026-12-${String(20 - idx).padStart(2, "0")}`),
    );
    const secondPage = [makeOrderItem(8, "Tim Wendelboe", "2026-12-08")];
    const req1 = Promise.withResolvers<{ error?: { message: string } }>();
    const req2 = Promise.withResolvers<{ data: { orders: OrderListItem[]; hasMore: boolean; nextCursor: null } }>();
    const ordersPage = vi.fn().mockReturnValueOnce(req1.promise).mockReturnValueOnce(req2.promise);
    actions.pricing = { ...actions.pricing, ordersPage };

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

    const ordersSection = screen.getByRole("heading", { name: "Orders" }).closest("section")!;
    const ordersAlert = ordersSection.querySelector('[role="alert"]')!;
    expect(ordersAlert).not.toBeNull();
    expect(ordersAlert.getAttribute("aria-live")).toBe("assertive");
    expect(ordersAlert.getAttribute("aria-atomic")).toBe("true");
    expect(ordersAlert.classList.contains("block")).toBe(true);
    expect(ordersAlert.classList.contains("empty:hidden")).toBe(true);
    expect(ordersAlert.textContent).toBe("");

    const expandBtn = screen.getByRole("button", { name: "Show more orders" });
    expandBtn.focus();
    await user.click(expandBtn);
    expect(expandBtn.getAttribute("aria-disabled")).toBe("true");
    expect((expandBtn as unknown as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(expandBtn);

    // Duplicate click while loading is ignored.
    await user.click(expandBtn);
    expect(ordersPage).toHaveBeenCalledTimes(1);

    // Error updates the pre-mounted alert and keeps focus on the button.
    req1.resolve({ error: { message: "Temporary outage" } });
    await waitFor(() => {
      expect(ordersAlert.textContent).toContain("Temporary outage");
    });
    expect(ordersSection.querySelector('[role="alert"]')).toBe(ordersAlert);
    expect(expandBtn.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(expandBtn);

    // Next attempt succeeds with hasMore=false -> Show more orders unmounts and focus moves to Show fewer.
    await user.click(expandBtn);
    req2.resolve({ data: { orders: secondPage, hasMore: false, nextCursor: null } });

    const showFewerBtn = await screen.findByRole("button", { name: "Show fewer" });
    await waitFor(() => {
      expect(document.activeElement).toBe(showFewerBtn);
    });
  });

  it("keeps focus on subscription row action and order submit button during requests and on errors while guarding duplicates", async () => {
    const user = userEvent.setup();
    const subReq = Promise.withResolvers<{ error?: { message: string } }>();
    const orderReq = Promise.withResolvers<{ error?: { message: string } }>();
    const updateSubscription = vi.fn().mockReturnValue(subReq.promise);
    const createOrder = vi.fn().mockReturnValue(orderReq.promise);
    actions.pricing = { ...actions.pricing, updateSubscription, createOrder };

    render(PricesSettings, {
      subscriptions: [makeSub({ id: 1, seller: "Shoebox", name: "Decaf" })],
      orders: [],
      sellers: ["Shoebox"],
      tracking: true,
      today: "2026-12-20",
    });

    const subsSection = screen.getByRole("heading", { name: "Subscriptions" }).closest("section")!;
    const subAlert = subsSection.querySelector('[role="alert"]')!;
    expect(subAlert).not.toBeNull();
    expect(subAlert.getAttribute("aria-live")).toBe("assertive");
    expect(subAlert.getAttribute("aria-atomic")).toBe("true");
    expect(subAlert.classList.contains("block")).toBe(true);
    expect(subAlert.classList.contains("empty:hidden")).toBe(true);
    expect(subAlert.textContent).toBe("");

    const pauseBtn = screen.getByRole("button", { name: "Pause Shoebox Decaf" });
    pauseBtn.focus();
    await user.click(pauseBtn);
    expect(pauseBtn.getAttribute("aria-disabled")).toBe("true");
    expect((pauseBtn as unknown as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(pauseBtn);

    // Duplicate click while busy is ignored.
    await user.click(pauseBtn);
    expect(updateSubscription).toHaveBeenCalledTimes(1);

    subReq.resolve({ error: { message: "Subscription failed" } });
    await waitFor(() => {
      expect(subAlert.textContent).toBe("Subscription failed");
    });
    expect(subsSection.querySelector('[role="alert"]')).toBe(subAlert);
    expect(document.activeElement).toBe(pauseBtn);

    // New order form submit keeps focus during request, blocks duplicate submit, and keeps focus on error.
    await user.click(screen.getByRole("button", { name: "New order" }));
    await user.type(screen.getByLabelText("Total ($)"), "48");
    const saveOrderBtn = screen.getByRole("button", { name: "Save order" });
    saveOrderBtn.focus();
    await user.click(saveOrderBtn);
    expect(saveOrderBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(saveOrderBtn);

    await user.click(saveOrderBtn);
    expect(createOrder).toHaveBeenCalledTimes(1);

    orderReq.resolve({ error: { message: "Order creation failed" } });
    await waitFor(() => {
      expect(document.getElementById("new-order-error")?.textContent).toBe("Order creation failed");
    });
    expect(saveOrderBtn.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(saveOrderBtn);
  });
});

describe("OrderPage focus preservation and persistent LiveStatus alert", () => {
  it("preserves focus on Unlink, Attach, Save order, and Delete across async errors and updates the pre-mounted bag alert", async () => {
    const user = userEvent.setup();
    const unlinkReq = Promise.withResolvers<{ error?: { message: string } }>();
    const attachReq = Promise.withResolvers<{ error?: { message: string } }>();
    const updateOrderReq = Promise.withResolvers<{ error?: { message: string } }>();
    const deleteOrderReq = Promise.withResolvers<{ error?: { message: string } }>();

    const updateBag = vi.fn().mockReturnValueOnce(unlinkReq.promise).mockReturnValueOnce(attachReq.promise);
    const updateOrder = vi.fn().mockReturnValue(updateOrderReq.promise);
    const deleteOrder = vi.fn().mockReturnValue(deleteOrderReq.promise);
    actions.bags = { update: updateBag };
    actions.pricing = { ...actions.pricing, updateOrder, deleteOrder };

    render(OrderPage, {
      props: { order: makeOrderView(), sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20" },
    });

    const bagsSection = screen.getByRole("heading", { name: "Bags" }).closest("section")!;
    const bagAlert = bagsSection.querySelector('[role="alert"]')!;
    expect(bagAlert).not.toBeNull();
    expect(bagAlert.getAttribute("aria-live")).toBe("assertive");
    expect(bagAlert.getAttribute("aria-atomic")).toBe("true");
    expect(bagAlert.classList.contains("block")).toBe(true);
    expect(bagAlert.classList.contains("empty:hidden")).toBe(true);
    expect(bagAlert.textContent).toBe("");

    // Unlink keeps focus during request and on error, and updates the same LiveStatus node.
    const unlinkBtn = screen.getByRole("button", { name: "Unlink El Paraiso" });
    unlinkBtn.focus();
    await user.click(unlinkBtn);
    expect(unlinkBtn.getAttribute("aria-disabled")).toBe("true");
    expect((unlinkBtn as unknown as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(unlinkBtn);

    await user.click(unlinkBtn);
    expect(updateBag).toHaveBeenCalledTimes(1);

    unlinkReq.resolve({ error: { message: "Couldn’t unlink bag." } });
    await waitFor(() => {
      expect(bagAlert.textContent).toBe("Couldn’t unlink bag.");
    });
    expect(bagsSection.querySelector('[role="alert"]')).toBe(bagAlert);
    expect(document.activeElement).toBe(unlinkBtn);

    // Attach select keeps native disabled during request, while Attach button uses aria-disabled.
    const select = screen.getByRole("combobox", { name: "Attach existing bag" });
    select.querySelector("option")!.setAttribute("disabled", "");
    await user.selectOptions(select, "3");
    const attachBtn = screen.getByRole("button", { name: "Attach" });
    attachBtn.focus();
    await user.click(attachBtn);
    expect(attachBtn.getAttribute("aria-disabled")).toBe("true");
    expect((attachBtn as unknown as HTMLButtonElement).disabled).toBe(false);
    expect((select as unknown as HTMLSelectElement).disabled).toBe(true);
    expect(document.activeElement).toBe(attachBtn);

    attachReq.resolve({ error: { message: "Couldn’t attach bag." } });
    await waitFor(() => {
      expect(bagAlert.textContent).toBe("Couldn’t attach bag.");
    });
    expect(bagsSection.querySelector('[role="alert"]')).toBe(bagAlert);
    expect((select as unknown as HTMLSelectElement).disabled).toBe(false);
    expect(document.activeElement).toBe(attachBtn);

    // Edit form Save order and Delete keep focus during request and on error and block duplicate submissions.
    await user.click(screen.getByRole("button", { name: "Edit order" }));
    const saveBtn = screen.getByRole("button", { name: "Save order" });
    saveBtn.focus();
    await user.click(saveBtn);
    expect(saveBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(saveBtn);

    await user.click(saveBtn);
    expect(updateOrder).toHaveBeenCalledTimes(1);

    updateOrderReq.resolve({ error: { message: "Save failed." } });
    await waitFor(() => {
      expect(document.getElementById("order-error")?.textContent).toBe("Save failed.");
    });
    expect(document.activeElement).toBe(saveBtn);

    await user.click(screen.getByRole("button", { name: "Delete order" }));
    const deleteBtn = screen.getByRole("button", { name: "Delete" });
    deleteBtn.focus();
    await user.click(deleteBtn);
    expect(deleteBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(deleteBtn);

    await user.click(deleteBtn);
    expect(deleteOrder).toHaveBeenCalledTimes(1);

    deleteOrderReq.resolve({ error: { message: "Delete failed." } });
    await waitFor(() => {
      expect(document.getElementById("order-error")?.textContent).toBe("Delete failed.");
    });
    expect(document.activeElement).toBe(deleteBtn);
  });

  it("leaves focus on a different control when a pending unlink fails", async () => {
    const req = Promise.withResolvers<{ error: { message: string } }>();
    actions.bags = { update: vi.fn().mockReturnValue(req.promise) };
    render(OrderPage, {
      props: { order: makeOrderView(), sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20" },
    });
    screen.getByRole("combobox", { name: "Attach existing bag" }).focus();
    const unlink = screen.getByRole("button", { name: "Unlink El Paraiso" });
    await fireEvent.click(unlink);
    unlink.focus();
    req.resolve({ error: { message: "Network error" } });
    await screen.findByText("Network error");
    expect(document.activeElement).toBe(unlink);
  });

  it("restores focus to attachSelect if it loses focus during a request", async () => {
    const req = Promise.withResolvers<{ error?: { message: string } }>();
    actions.bags = { update: vi.fn().mockReturnValue(req.promise) };

    render(OrderPage, {
      props: { order: makeOrderView(), sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20" },
    });

    const select = screen.getByRole("combobox", { name: "Attach existing bag" });
    select.focus();
    expect(document.activeElement).toBe(select);

    const unlinkBtn = within(screen.getByRole("table")).getByRole("button", { name: "Unlink El Paraiso" });
    await fireEvent.click(unlinkBtn);
    expect((select as unknown as HTMLSelectElement).disabled).toBe(true);

    req.resolve({ error: { message: "Network error" } });
    await waitFor(() => {
      expect((select as unknown as HTMLSelectElement).disabled).toBe(false);
      expect(document.activeElement).toBe(select);
    });
  });
});

describe("aria-disabled styling", () => {
  it("styles both disabled and aria-disabled states on .btn and .row-action", () => {
    const globalCss = readFileSync(resolve(import.meta.dirname, "../../src/styles/global.css"), "utf8");
    const appCss = readFileSync(resolve(import.meta.dirname, "../../src/styles/app.css"), "utf8");
    const btnBlock = globalCss.slice(globalCss.indexOf(".btn {"), globalCss.indexOf(".btn-quiet {"));
    const rowActionBlock = appCss.slice(appCss.indexOf(".row-action {"), appCss.indexOf(".row-action-danger {"));

    expect(btnBlock).toContain("disabled:cursor-not-allowed disabled:opacity-60");
    expect(btnBlock).toContain("aria-disabled:cursor-not-allowed aria-disabled:opacity-60");
    expect(rowActionBlock).toContain("disabled:cursor-not-allowed disabled:opacity-50");
    expect(rowActionBlock).toContain("aria-disabled:cursor-not-allowed aria-disabled:opacity-50");
  });
});
