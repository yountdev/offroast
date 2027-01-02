import { cleanup, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderView, UnlinkedBag } from "../../src/lib/db/pricing";

const bags = vi.hoisted(() => ({
  update: vi.fn(),
}));
const pricing = vi.hoisted(() => ({
  getOrder: vi.fn(),
  updateOrder: vi.fn(),
  deleteOrder: vi.fn(),
}));
const navigate = vi.hoisted(() => vi.fn());
const queueToast = vi.hoisted(() => vi.fn());
const reloadWithToast = vi.hoisted(() => vi.fn());
const showToast = vi.hoisted(() => vi.fn());

vi.mock("../../src/lib/client", () => ({
  actions: { bags, pricing },
  navigate,
  onNavFailed: () => () => {},
  route: (path: string) => path,
}));
vi.mock("../../src/lib/toast", () => ({
  queueToast,
  reloadWithToast,
  showToast,
}));

import OrderPage from "../../src/components/pricing/OrderPage.svelte";

function makeOrder(overrides: Partial<OrderView> = {}): OrderView {
  return {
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
  };
}

const unlinkedBags: UnlinkedBag[] = [
  { id: 3, name: "Kii AA", roaster: "Sey", amount_g: 250, roast_date: "2026-12-10" },
];

beforeEach(() => {
  bags.update.mockResolvedValue({ data: { id: 1 } });
  pricing.deleteOrder.mockResolvedValue({ data: { ok: true } });
  pricing.getOrder.mockReset();
  navigate.mockReset();
  queueToast.mockReset();
  reloadWithToast.mockReset();
  showToast.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("OrderPage inline bag linking and delete return path", () => {
  it("unlinks a bag inline, updates remaining bag costs in place, and shows a toast", async () => {
    const user = userEvent.setup();
    const updatedOrder = makeOrder({
      expected: 1,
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
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });
    pricing.getOrder.mockResolvedValue({ data: updatedOrder });

    render(OrderPage, { props: { order: makeOrder(), sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20" } });

    await user.click(screen.getByRole("button", { name: "Unlink El Paraiso" }));

    expect(bags.update).toHaveBeenCalledWith({ id: 2, order: { kind: "none" }, item_cents: null });
    expect(pricing.getOrder).toHaveBeenCalledWith({ id: 10 });
    expect(showToast).toHaveBeenCalledWith("Unlinked El Paraiso.");

    const table = screen.getByRole("table");
    expect(within(table).queryByText("El Paraiso")).toBeNull();
    expect(within(table).getByText("$42.00")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Unlink Kamwangi" }));

    const select = screen.getByRole("combobox", { name: "Attach existing bag" });
    const optionTexts = within(select)
      .getAllByRole("option")
      .map((opt) => opt.textContent?.trim());
    expect(optionTexts).toContain("El Paraiso — La Cabra (250g, Dec 9, 2026)");
  });

  it("displays formatted roast dates with fallback and sorts unlinked bags by proximity to the order date", () => {
    const bagsToPick: UnlinkedBag[] = [
      { id: 11, name: "Repeat Coffee", roaster: "Sey", amount_g: 250, roast_date: "2026-08-01" },
      { id: 12, name: "Undated Coffee", roaster: "Sey", amount_g: 250, roast_date: null },
      { id: 13, name: "Repeat Coffee", roaster: "Sey", amount_g: 250, roast_date: "2026-12-14" },
      { id: 14, name: "Repeat Coffee", roaster: "Sey", amount_g: 250, roast_date: "2026-12-10" },
    ];

    render(OrderPage, {
      props: {
        order: makeOrder({ ordered_on: "2026-12-12" }),
        sellers: ["La Cabra"],
        unlinkedBags: bagsToPick,
        today: "2026-12-20",
      },
    });

    const select = screen.getByRole("combobox", { name: "Attach existing bag" });
    const optionTexts = within(select)
      .getAllByRole("option")
      .map((opt) => opt.textContent?.trim());

    expect(optionTexts).toEqual([
      "Attach existing bag…",
      "Repeat Coffee — Sey (250g, Dec 14, 2026)",
      "Repeat Coffee — Sey (250g, Dec 10, 2026)",
      "Repeat Coffee — Sey (250g, Aug 1, 2026)",
      "Undated Coffee — Sey (250g, No roast date)",
    ]);
  });

  it("attaches an existing unlinked bag inline and updates the Bags table in place", async () => {
    const user = userEvent.setup();
    const initialOrder = makeOrder({
      expected: 1,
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
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });
    const afterAttach = makeOrder({
      expected: 2,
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
          id: 3,
          name: "Kii AA",
          roaster: "Sey",
          roaster_id: 2,
          amount_g: 250,
          roast_date: "2026-12-10",
          item_cents: null,
          order_id: 10,
          cost_cents: 2100,
          cost_per_100g_cents: 840,
        },
      ],
    });
    pricing.getOrder.mockResolvedValue({ data: afterAttach });

    render(OrderPage, { props: { order: initialOrder, sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20" } });

    const select = screen.getByRole("combobox", { name: "Attach existing bag" });
    select.querySelector("option")!.setAttribute("disabled", "");
    await user.selectOptions(select, "3");
    expect(bags.update).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Attach" }));

    // Clears any price left over from a deleted order.
    expect(bags.update).toHaveBeenCalledWith({ id: 3, order: { kind: "existing", id: 10 }, item_cents: null });
    expect(pricing.getOrder).toHaveBeenCalledWith({ id: 10 });
    expect(showToast).toHaveBeenCalledWith("Added Kii AA to this order.");

    const table = screen.getByRole("table");
    expect(within(table).getByRole("link", { name: "Kii AA" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Attach existing bag" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Add a bag to this order" }));
  });

  it("navigates back to the bag detail page when deleting an order opened from /bags/[id]", async () => {
    const user = userEvent.setup();
    render(OrderPage, {
      props: { order: makeOrder(), sellers: ["La Cabra"], today: "2026-12-20", returnTo: "/bags/42" },
    });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    await user.click(screen.getByRole("button", { name: "Delete order" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(pricing.deleteOrder).toHaveBeenCalledWith({ id: 10 });
    expect(queueToast).toHaveBeenCalledWith({ message: "Order deleted. Its bags no longer have a price." });
    expect(navigate).toHaveBeenCalledWith("/bags/42");
  });

  it("falls back to /settings/prices when returnTo is omitted or unsafe", async () => {
    const user = userEvent.setup();
    render(OrderPage, {
      props: {
        order: makeOrder(),
        sellers: ["La Cabra"],
        today: "2026-12-20",
        returnTo: "https://evil.example/bags/42",
      },
    });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    await user.click(screen.getByRole("button", { name: "Delete order" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(navigate).toHaveBeenCalledWith("/settings/prices");
  });

  it("renders weight inline for mobile on weight-split orders without middots", () => {
    render(OrderPage, {
      props: {
        order: makeOrder({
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
              name: "La Cabra",
              roaster: "La Cabra",
              roaster_id: 1,
              amount_g: 340,
              roast_date: "2026-12-09",
              item_cents: null,
              order_id: 10,
              cost_cents: 2100,
              cost_per_100g_cents: 618,
            },
          ],
        }),
        sellers: ["La Cabra"],
        today: "2026-12-20",
      },
    });

    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    const firstCoffeeCell = within(rows[0]).getAllByRole("cell")[0];
    const firstMeta = firstCoffeeCell.querySelector("span.sm\\:hidden");
    expect(firstMeta).not.toBeNull();
    expect(firstMeta?.textContent?.replace(/\s+/g, " ").trim()).toBe("Weight 250g");
    expect(firstMeta?.textContent).not.toContain("·");

    // When bag name matches roaster, the roaster span is omitted and metadata sits directly below the link.
    const secondCoffeeCell = within(rows[1]).getAllByRole("cell")[0];
    expect(secondCoffeeCell.querySelectorAll(":scope > span")).toHaveLength(1);
    const secondMeta = secondCoffeeCell.querySelector("span.sm\\:hidden");
    expect(secondMeta?.textContent?.replace(/\s+/g, " ").trim()).toBe("Weight 340g");
  });

  it("renders weight and item price with comma separator, proportional money figures, and null vs zero handling", () => {
    render(OrderPage, {
      props: {
        order: makeOrder({
          title: "Flower Child order",
          seller: "Flower Child",
          expected: 3,
          split: "item price",
          bags: [
            {
              id: 21,
              name: "Shantawene",
              roaster: "Flower Child",
              roaster_id: 4,
              amount_g: 227,
              roast_date: "2026-01-26",
              item_cents: 2400,
              order_id: 4,
              cost_cents: 2900,
              cost_per_100g_cents: 1278,
            },
            {
              id: 22,
              name: "Sample",
              roaster: null,
              roaster_id: null,
              amount_g: 100,
              roast_date: "2026-01-26",
              item_cents: null,
              order_id: 4,
              cost_cents: 0,
              cost_per_100g_cents: 0,
            },
            {
              id: 23,
              name: "Promo Bag",
              roaster: null,
              roaster_id: null,
              amount_g: 150,
              roast_date: "2026-01-26",
              item_cents: 0,
              order_id: 4,
              cost_cents: 0,
              cost_per_100g_cents: 0,
            },
          ],
        }),
        sellers: ["Flower Child"],
        today: "2026-02-08",
      },
    });

    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);

    // Priced bag: comma separator, visible "item" qualifier, sr-only labels, proportional price (no tabular-nums).
    const firstCells = within(rows[0]).getAllByRole("cell");
    const firstMeta = firstCells[0].querySelector("span.sm\\:hidden");
    expect(firstMeta).not.toBeNull();
    expect(firstMeta?.classList.contains("tabular-nums")).toBe(false);
    expect(firstMeta?.textContent?.replace(/\s+/g, " ").trim()).toBe("Weight 227g, item price $24.00");
    expect(firstMeta?.textContent).not.toContain("/");
    expect(firstMeta?.textContent).not.toContain("·");
    const firstPriceToken = firstMeta?.querySelectorAll(":scope > span")[1];
    expect(firstPriceToken?.classList.contains("tabular-nums")).toBe(false);
    expect(firstCells[2].textContent?.trim()).toBe("$24.00");

    // item_cents: null omits the price on mobile and renders empty on desktop instead of fabricating $0.00.
    const secondCells = within(rows[1]).getAllByRole("cell");
    expect(secondCells[0].querySelectorAll(":scope > span")).toHaveLength(1);
    const secondMeta = secondCells[0].querySelector("span.sm\\:hidden");
    expect(secondMeta?.textContent?.replace(/\s+/g, " ").trim()).toBe("Weight 100g");
    expect(secondMeta?.textContent).not.toContain("$0.00");
    expect(secondCells[2].textContent?.trim()).toBe("");

    // Explicit item_cents: 0 renders $0.00 on both mobile and desktop.
    const thirdCells = within(rows[2]).getAllByRole("cell");
    const thirdMeta = thirdCells[0].querySelector("span.sm\\:hidden");
    expect(thirdMeta?.textContent?.replace(/\s+/g, " ").trim()).toBe("Weight 150g, item price $0.00");
    expect(thirdCells[2].textContent?.trim()).toBe("$0.00");
  });

  it("formats mobile item price with zero-decimal currencies and keeps split wording on 1-bag orders", () => {
    render(OrderPage, {
      props: {
        order: makeOrder({
          expected: 1,
          missing: 0,
          split: "item price",
          bags: [
            {
              id: 31,
              name: "Ethiopia",
              roaster: "Glitch",
              roaster_id: 12,
              amount_g: 100,
              roast_date: "2026-10-20",
              item_cents: 2800,
              order_id: 71,
              cost_cents: 4600,
              cost_per_100g_cents: 4600,
            },
          ],
        }),
        sellers: ["Glitch"],
        today: "2026-10-25",
        currency: "JPY",
      },
    });

    expect(screen.getByText("1 bag, split by item price")).toBeTruthy();

    const row = within(screen.getByRole("table")).getAllByRole("row")[1];
    const meta = within(row).getAllByRole("cell")[0].querySelector("span.sm\\:hidden");
    expect(meta?.textContent?.replace(/\s+/g, " ").trim()).toBe("Weight 100g, item price ¥2,800");
  });

  it("validates edit-order amounts with shared currency copy, max limit, and parts check", async () => {
    const user = userEvent.setup();
    render(OrderPage, {
      props: { order: makeOrder(), sellers: ["La Cabra"], today: "2026-12-20", currency: "USD" },
    });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    const totalInput = screen.getByLabelText("Total ($)");
    expect(totalInput.getAttribute("inputmode")).toBe("decimal");

    // Enforces MAX_MONEY_UNITS before invoking updateOrder.
    await user.clear(totalInput);
    await user.type(totalInput, "100000.01");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(document.getElementById("order-error")?.textContent).toBe("Total can be at most $100,000.");
    expect(document.activeElement).toBe(totalInput);
    expect(pricing.updateOrder).not.toHaveBeenCalled();

    // Enforces decimal format copy.
    await user.clear(totalInput);
    await user.type(totalInput, "-10");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(document.getElementById("order-error")?.textContent).toBe(
      "Total needs to be an amount like 64 or 64.50, with no minus sign.",
    );
    expect(pricing.updateOrder).not.toHaveBeenCalled();

    // Zero-decimal currency uses numeric inputmode and whole-unit copy.
    cleanup();
    render(OrderPage, {
      props: {
        order: makeOrder({ total_cents: 2800, shipping_cents: 0 }),
        sellers: ["Glitch"],
        today: "2026-12-20",
        currency: "JPY",
      },
    });
    await user.click(screen.getByRole("button", { name: "Edit order" }));
    const jpTotal = screen.getByLabelText("Total (¥)");
    expect(jpTotal.getAttribute("inputmode")).toBe("numeric");
    await user.clear(jpTotal);
    await user.type(jpTotal, "2800.5");
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(document.getElementById("order-error")?.textContent).toBe(
      "Total needs to be a whole amount like 2800, with no minus sign.",
    );
    expect(pricing.updateOrder).not.toHaveBeenCalled();
  });

  it("blocks saving when the order date is cleared, focuses #order-date with ARIA error attributes, and saves valid edited dates", async () => {
    const user = userEvent.setup();
    pricing.updateOrder.mockResolvedValue({ data: { id: 10 } });

    render(OrderPage, {
      props: { order: makeOrder(), sellers: ["La Cabra"], today: "2026-12-20", currency: "USD" },
    });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    const dateInput = screen.getByLabelText("Order date") as HTMLInputElement;
    expect(dateInput.id).toBe("order-date");

    await user.clear(dateInput);
    await user.click(screen.getByRole("button", { name: "Save order" }));

    expect(document.getElementById("order-error")?.textContent).toBe("Pick the order date.");
    expect(document.activeElement).toBe(dateInput);
    expect(dateInput.getAttribute("aria-invalid")).toBe("true");
    expect(dateInput.getAttribute("aria-describedby")).toBe("order-error");
    expect(pricing.updateOrder).not.toHaveBeenCalled();
    expect(reloadWithToast).not.toHaveBeenCalled();

    await user.type(dateInput, "2026-12-15");
    await user.click(screen.getByRole("button", { name: "Save order" }));

    expect(pricing.updateOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 10,
        ordered_on: "2026-12-15",
      }),
    );
    expect(reloadWithToast).toHaveBeenCalledWith({ message: "Order saved." });
  });

  it("shows box-month copy when clearing the date on a subscription box", async () => {
    const user = userEvent.setup();
    render(OrderPage, {
      props: {
        order: makeOrder({ box: true, title: "La Cabra, Dec 2026" }),
        sellers: ["La Cabra"],
        today: "2026-12-20",
        currency: "USD",
      },
    });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    const dateInput = screen.getByLabelText("Box month") as HTMLInputElement;
    expect(dateInput.id).toBe("order-date");

    await user.clear(dateInput);
    await user.click(screen.getByRole("button", { name: "Save order" }));

    expect(document.getElementById("order-error")?.textContent).toBe("Pick the box month.");
    expect(document.activeElement).toBe(dateInput);
    expect(dateInput.getAttribute("aria-invalid")).toBe("true");
    expect(dateInput.getAttribute("aria-describedby")).toBe("order-error");
    expect(pricing.updateOrder).not.toHaveBeenCalled();
    expect(reloadWithToast).not.toHaveBeenCalled();
  });

  async function selectAttachBag(user: ReturnType<typeof userEvent.setup>, value: string) {
    const select = screen.getByRole("combobox", { name: "Attach existing bag" });
    select.querySelector("option")?.setAttribute("disabled", "");
    await user.selectOptions(select, value);
    return select;
  }

  it("attaches a bag with a valid item price to an item-price order and keeps item-price splitting", async () => {
    const user = userEvent.setup();
    const initialOrder = makeOrder({
      expected: 1,
      split: "item price",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });
    const afterAttach = makeOrder({
      expected: 2,
      split: "item price",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 1890,
          cost_per_100g_cents: 756,
        },
        {
          id: 3,
          name: "Kii AA",
          roaster: "Sey",
          roaster_id: 2,
          amount_g: 250,
          roast_date: "2026-12-10",
          item_cents: 2200,
          order_id: 10,
          cost_cents: 2310,
          cost_per_100g_cents: 924,
        },
      ],
    });
    pricing.getOrder.mockResolvedValue({ data: afterAttach });

    render(OrderPage, {
      props: { order: initialOrder, sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20", currency: "USD" },
    });

    expect(screen.queryByLabelText("Item price ($)")).toBeNull();
    await selectAttachBag(user, "3");

    const priceInput = screen.getByLabelText("Item price ($)");
    expect(priceInput.getAttribute("inputmode")).toBe("decimal");
    await user.type(priceInput, "22.00");
    await user.click(screen.getByRole("button", { name: "Attach" }));

    expect(bags.update).toHaveBeenCalledWith({
      id: 3,
      order: { kind: "existing", id: 10 },
      item_cents: 2200,
    });
    expect(showToast).toHaveBeenCalledWith("Added Kii AA to this order.");
    expect(screen.getByText("2 bags, split by item price")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Price" })).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("$22.00")).toBeTruthy();
  });

  it("validates the inline attach item price with validateMoneyField before calling bags.update", async () => {
    const user = userEvent.setup();
    const initialOrder = makeOrder({
      expected: 1,
      split: "item price",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });

    render(OrderPage, {
      props: { order: initialOrder, sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20", currency: "USD" },
    });

    await selectAttachBag(user, "3");
    const priceInput = screen.getByLabelText("Item price ($)");

    // Invalid format
    await user.type(priceInput, "abc");
    await user.click(screen.getByRole("button", { name: "Attach" }));

    const alert = document.getElementById("order-bag-error")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toBe("Item price needs to be an amount like 22 or 22.50.");
    expect(priceInput.getAttribute("aria-invalid")).toBe("true");
    expect(priceInput.getAttribute("aria-describedby")).toBe("order-bag-error");
    expect(document.activeElement).toBe(priceInput);
    expect(bags.update).not.toHaveBeenCalled();

    // Out of range
    await user.clear(priceInput);
    expect(alert.textContent).toBe("");
    await user.type(priceInput, "100000.01");
    await user.click(screen.getByRole("button", { name: "Attach" }));
    expect(alert.textContent).toBe("Item price can be at most $100,000.");
    expect(bags.update).not.toHaveBeenCalled();

    // Zero-decimal currency uses numeric inputmode and whole-unit copy
    cleanup();
    render(OrderPage, {
      props: { order: initialOrder, sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20", currency: "JPY" },
    });
    await selectAttachBag(user, "3");
    const jpInput = screen.getByLabelText("Item price (¥)");
    expect(jpInput.getAttribute("inputmode")).toBe("numeric");
    await user.type(jpInput, "2200.5");
    await user.click(screen.getByRole("button", { name: "Attach" }));
    expect(document.getElementById("order-bag-error")?.textContent).toBe(
      "Item price needs to be a whole amount like 2200.",
    );
    expect(bags.update).not.toHaveBeenCalled();
  });

  it("requires confirmation before attaching an unpriced bag to an item-price order and announces the weight-split switch", async () => {
    const user = userEvent.setup();
    const initialOrder = makeOrder({
      expected: 1,
      split: "item price",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });
    const afterSwitch = makeOrder({
      expected: 2,
      split: "weight",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 2100,
          cost_per_100g_cents: 840,
        },
        {
          id: 3,
          name: "Kii AA",
          roaster: "Sey",
          roaster_id: 2,
          amount_g: 250,
          roast_date: "2026-12-10",
          item_cents: null,
          order_id: 10,
          cost_cents: 2100,
          cost_per_100g_cents: 840,
        },
      ],
    });
    pricing.getOrder.mockResolvedValue({ data: afterSwitch });

    render(OrderPage, {
      props: { order: initialOrder, sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20", currency: "USD" },
    });

    await selectAttachBag(user, "3");
    await user.click(screen.getByRole("button", { name: "Attach" }));

    expect(bags.update).not.toHaveBeenCalled();
    const confirmGroup = screen.getByRole("group", {
      name: "Attaching without a price will switch all bags in this order to weight splitting.",
    });
    expect(confirmGroup).toBeTruthy();
    expect(document.activeElement).toBe(within(confirmGroup).getByRole("button", { name: "Enter price" }));

    await user.click(within(confirmGroup).getByRole("button", { name: "Attach & split by weight" }));

    expect(bags.update).toHaveBeenCalledWith({
      id: 3,
      order: { kind: "existing", id: 10 },
      item_cents: null,
    });
    expect(showToast).toHaveBeenCalledWith("Added Kii AA to this order. Order now splits by weight.");
    expect(screen.getByText("2 bags, split by weight")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Price" })).toBeNull();
  });

  it("dismisses split-fallback confirmation and clears errors when changing bag, entering a valid price, or pressing Escape", async () => {
    const user = userEvent.setup();
    const twoUnlinked: UnlinkedBag[] = [
      { id: 3, name: "Kii AA", roaster: "Sey", amount_g: 250, roast_date: "2026-12-10" },
      { id: 4, name: "Worka Sakaro", roaster: "Sey", amount_g: 250, roast_date: "2026-12-11" },
    ];
    const initialOrder = makeOrder({
      expected: 1,
      split: "item price",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });

    render(OrderPage, {
      props: {
        order: initialOrder,
        sellers: ["La Cabra"],
        unlinkedBags: twoUnlinked,
        today: "2026-12-20",
        currency: "USD",
      },
    });

    await selectAttachBag(user, "3");
    await user.click(screen.getByRole("button", { name: "Attach" }));
    expect(
      screen.getByRole("group", {
        name: "Attaching without a price will switch all bags in this order to weight splitting.",
      }),
    ).toBeTruthy();

    // Pressing Escape dismisses confirmation and focuses Item price input
    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("group", {
        name: "Attaching without a price will switch all bags in this order to weight splitting.",
      }),
    ).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Item price ($)"));

    // Entering a valid item price dismisses confirmation
    await user.click(screen.getByRole("button", { name: "Attach" }));
    expect(
      screen.getByRole("group", {
        name: "Attaching without a price will switch all bags in this order to weight splitting.",
      }),
    ).toBeTruthy();
    await user.type(screen.getByLabelText("Item price ($)"), "20");
    expect(
      screen.queryByRole("group", {
        name: "Attaching without a price will switch all bags in this order to weight splitting.",
      }),
    ).toBeNull();

    // Changing selected bag clears stale validation error and dismisses confirmation
    const priceInput = screen.getByLabelText("Item price ($)");
    await user.clear(priceInput);
    await user.type(priceInput, "bad");
    await user.click(screen.getByRole("button", { name: "Attach" }));
    expect(document.getElementById("order-bag-error")?.textContent).toContain("Item price needs to be an amount");

    await selectAttachBag(user, "4");
    expect(document.getElementById("order-bag-error")?.textContent).toBe("");
    expect((screen.getByLabelText("Item price ($)") as HTMLInputElement).value).toBe("");
    await user.click(screen.getByRole("button", { name: "Attach" }));
    expect(
      screen.getByRole("group", {
        name: "Attaching without a price will switch all bags in this order to weight splitting.",
      }),
    ).toBeTruthy();

    await selectAttachBag(user, "3");
    expect(
      screen.queryByRole("group", {
        name: "Attaching without a price will switch all bags in this order to weight splitting.",
      }),
    ).toBeNull();
    expect(bags.update).not.toHaveBeenCalled();
  });

  it("keeps focus on #order-attach-item-price during Enter submission and after a bags.update error", async () => {
    const user = userEvent.setup();
    const initialOrder = makeOrder({
      expected: 1,
      split: "item price",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });
    let resolveUpdate!: (value: { error: { message: string } }) => void;
    bags.update.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        }),
    );

    render(OrderPage, {
      props: { order: initialOrder, sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20", currency: "USD" },
    });

    await selectAttachBag(user, "3");
    const priceInput = screen.getByLabelText("Item price ($)") as HTMLInputElement;
    await user.type(priceInput, "22.00{Enter}");

    expect(bags.update).toHaveBeenCalledTimes(1);
    expect(bags.update).toHaveBeenCalledWith({
      id: 3,
      order: { kind: "existing", id: 10 },
      item_cents: 2200,
    });
    expect(priceInput.readOnly).toBe(true);
    expect(priceInput.disabled).toBe(false);
    expect(priceInput.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(priceInput);

    // Repeated Enter while busy does not double-submit
    await user.keyboard("{Enter}");
    expect(bags.update).toHaveBeenCalledTimes(1);

    resolveUpdate({ error: { message: "Could not attach bag." } });
    await vi.waitFor(() => {
      expect(document.getElementById("order-bag-error")?.textContent).toBe("Could not attach bag.");
    });

    expect(priceInput.readOnly).toBe(false);
    expect(priceInput.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(priceInput);
  });

  it("keeps split confirmation mounted and focused during pending confirmation and after a bags.update error", async () => {
    const user = userEvent.setup();
    const initialOrder = makeOrder({
      expected: 1,
      split: "item price",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });
    let resolveUpdate!: (value: { error: { message: string } }) => void;
    bags.update.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        }),
    );

    render(OrderPage, {
      props: { order: initialOrder, sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20", currency: "USD" },
    });

    await selectAttachBag(user, "3");
    await user.click(screen.getByRole("button", { name: "Attach" }));

    const confirmGroup = screen.getByRole("group", {
      name: "Attaching without a price will switch all bags in this order to weight splitting.",
    });
    const confirmBtn = within(confirmGroup).getByRole("button", { name: "Attach & split by weight" });
    await user.click(confirmBtn);

    expect(bags.update).toHaveBeenCalledTimes(1);
    expect(bags.update).toHaveBeenCalledWith({
      id: 3,
      order: { kind: "existing", id: 10 },
      item_cents: null,
    });
    expect(confirmGroup.isConnected).toBe(true);
    expect(confirmBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(confirmBtn);

    // Escape does not dismiss while busy
    await user.keyboard("{Escape}");
    expect(confirmGroup.isConnected).toBe(true);

    resolveUpdate({ error: { message: "Server busy." } });
    await vi.waitFor(() => {
      expect(document.getElementById("order-bag-error")?.textContent).toBe("Server busy.");
    });

    expect(confirmGroup.isConnected).toBe(true);
    expect(confirmBtn.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(confirmBtn);

    // User can still switch to entering a price after the error
    await user.click(within(confirmGroup).getByRole("button", { name: "Enter price" }));
    expect(
      screen.queryByRole("group", {
        name: "Attaching without a price will switch all bags in this order to weight splitting.",
      }),
    ).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Item price ($)"));
  });

  it("restores focus on attach error only when focus dropped to document.body", async () => {
    const user = userEvent.setup();
    const initialOrder = makeOrder({
      expected: 1,
      split: "item price",
      bags: [
        {
          id: 1,
          name: "Kamwangi",
          roaster: "La Cabra",
          roaster_id: 1,
          amount_g: 250,
          roast_date: "2026-12-08",
          item_cents: 1800,
          order_id: 10,
          cost_cents: 4200,
          cost_per_100g_cents: 1680,
        },
      ],
    });
    let resolveUpdate!: (value: { error: { message: string } }) => void;
    bags.update.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        }),
    );

    render(OrderPage, {
      props: { order: initialOrder, sellers: ["La Cabra"], unlinkedBags, today: "2026-12-20", currency: "USD" },
    });

    await selectAttachBag(user, "3");
    const priceInput = screen.getByLabelText("Item price ($)") as HTMLInputElement;
    await user.type(priceInput, "22{Enter}");

    // Simulate focus dropping to document.body while request is in flight
    priceInput.blur();
    expect(document.activeElement).toBe(document.body);

    resolveUpdate({ error: { message: "Network error." } });
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(priceInput);
    });

    // If the user manually moves focus elsewhere while busy, error recovery does not steal focus
    await user.keyboard("{Enter}");
    const editBtn = screen.getByRole("button", { name: "Edit order" });
    editBtn.focus();
    expect(document.activeElement).toBe(editBtn);

    resolveUpdate({ error: { message: "Still failing." } });
    await vi.waitFor(() => {
      expect(document.getElementById("order-bag-error")?.textContent).toBe("Still failing.");
    });
    expect(document.activeElement).toBe(editBtn);
  });

  it("renders a desktop-only inline return link above .page-head with context-aware labels and focus before Edit order", async () => {
    const user = userEvent.setup();
    const { container } = render(OrderPage, {
      props: { order: makeOrder(), sellers: ["La Cabra"], today: "2026-12-20" },
    });

    const pricesLink = screen.getByRole("link", { name: "Prices" });
    expect(pricesLink.getAttribute("href")).toBe("/settings/prices");
    expect(pricesLink.classList.contains("row-action")).toBe(true);
    expect(pricesLink.classList.contains("hidden")).toBe(true);
    expect(pricesLink.classList.contains("md:inline-flex")).toBe(true);
    expect(pricesLink.querySelector('[data-icon="caret-left"]')).not.toBeNull();

    const pageHead = container.querySelector(".page-head")!;
    expect(pricesLink.compareDocumentPosition(pageHead) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.tab();
    expect(document.activeElement).toBe(pricesLink);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit order" }));

    // Linked bag returnTo uses the matching bag's name.
    cleanup();
    render(OrderPage, {
      props: { order: makeOrder(), sellers: ["La Cabra"], today: "2026-12-20", returnTo: "/bags/2" },
    });
    const bagReturnLink = screen.getAllByRole("link", { name: /El Paraiso$/ })[0];
    expect(bagReturnLink.getAttribute("href")).toBe("/bags/2");
    expect(bagReturnLink.classList.contains("row-action")).toBe(true);

    // Unlinked bag returnTo falls back to "Back to bag".
    cleanup();
    render(OrderPage, {
      props: { order: makeOrder(), sellers: ["La Cabra"], today: "2026-12-20", returnTo: "/bags/999" },
    });
    const unlinkedBagReturn = screen.getByRole("link", { name: "Back to bag" });
    expect(unlinkedBagReturn.getAttribute("href")).toBe("/bags/999");

    // Unsafe returnTo falls back to Prices (/settings/prices).
    cleanup();
    render(OrderPage, {
      props: {
        order: makeOrder(),
        sellers: ["La Cabra"],
        today: "2026-12-20",
        returnTo: "https://evil.example/bags/2",
      },
    });
    const safeFallback = screen.getByRole("link", { name: "Prices" });
    expect(safeFallback.getAttribute("href")).toBe("/settings/prices");
  });
});
