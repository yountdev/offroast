import { cleanup, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderView, UnlinkedBag } from "../../src/lib/db/pricing";

const bags = vi.hoisted(() => ({
  update: vi.fn(),
}));
const pricing = vi.hoisted(() => ({
  getOrder: vi.fn(),
  unlinkedBags: vi.fn(),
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
  pricing.unlinkedBags.mockReset();
  pricing.unlinkedBags.mockResolvedValue({ data: { bags: unlinkedBags, hasMore: false, nextCursor: null } });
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
  it("does not fetch unlinked bags on initial render and hides the attach control on completed subscription boxes", () => {
    const completedBox = makeOrder({
      title: "Shoebox, December 2026",
      box: true,
      expected: 2,
      missing: 0,
    });
    render(OrderPage, {
      props: { order: completedBox, sellers: ["Shoebox"], hasUnlinkedBags: true, today: "2026-12-20" },
    });

    expect(pricing.unlinkedBags).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Attach existing bag" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Attach existing bag" })).toBeNull();
  });

  it("reveals and opens the attach picker after unlinking a bag when hasUnlinkedBags starts false", async () => {
    const user = userEvent.setup();
    const fullBox = makeOrder({
      title: "Shoebox, December 2026",
      box: true,
      expected: 2,
      missing: 0,
    });
    const afterUnlink = makeOrder({
      title: "Shoebox, December 2026",
      box: true,
      expected: 2,
      missing: 1,
      missing_cents: 2100,
      bags: [fullBox.bags[0]],
    });
    pricing.getOrder.mockResolvedValue({ data: afterUnlink });
    pricing.unlinkedBags.mockResolvedValue({
      data: {
        bags: [{ id: 2, name: "El Paraiso", roaster: "La Cabra", amount_g: 250, roast_date: "2026-12-09" }],
        hasMore: false,
        nextCursor: null,
      },
    });

    render(OrderPage, {
      props: { order: fullBox, sellers: ["Shoebox"], hasUnlinkedBags: false, today: "2026-12-20" },
    });

    await user.click(screen.getByRole("button", { name: "Unlink El Paraiso" }));
    const openBtn = screen.getByRole("button", { name: "Attach existing bag" });
    await user.click(openBtn);

    const table = screen.getByRole("table");
    expect(within(table).queryByText("El Paraiso")).toBeNull();
    const select = screen.getByRole("combobox", { name: "Attach existing bag" });
    const optionTexts = within(select)
      .getAllByRole("option")
      .map((opt) => opt.textContent?.trim());
    expect(optionTexts).toContain("El Paraiso — La Cabra (250g, Dec 9, 2026)");
  });

  it("unlinks a bag inline, updates remaining bag costs in place, and adds it to the open attach picker", async () => {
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

    render(OrderPage, {
      props: { order: makeOrder(), sellers: ["La Cabra"], hasUnlinkedBags: true, today: "2026-12-20" },
    });

    await user.click(screen.getByRole("button", { name: "Attach existing bag" }));
    expect(pricing.unlinkedBags).toHaveBeenCalledWith({ limit: 25, cursor: null, query: undefined });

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

  it("displays formatted roast dates with fallback and sorts loaded unlinked bags by proximity to the order date", async () => {
    const user = userEvent.setup();
    const bagsToPick: UnlinkedBag[] = [
      { id: 11, name: "Repeat Coffee", roaster: "Sey", amount_g: 250, roast_date: "2026-08-01" },
      { id: 12, name: "Undated Coffee", roaster: "Sey", amount_g: 250, roast_date: null },
      { id: 13, name: "Repeat Coffee", roaster: "Sey", amount_g: 250, roast_date: "2026-12-14" },
      { id: 14, name: "Repeat Coffee", roaster: "Sey", amount_g: 250, roast_date: "2026-12-10" },
    ];
    pricing.unlinkedBags.mockResolvedValue({ data: { bags: bagsToPick, hasMore: false, nextCursor: null } });

    render(OrderPage, {
      props: {
        order: makeOrder({ ordered_on: "2026-12-12" }),
        sellers: ["La Cabra"],
        hasUnlinkedBags: true,
        today: "2026-12-20",
      },
    });

    expect(pricing.unlinkedBags).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Attach existing bag" }));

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

  it("supports loading more pages and filtering to attach an older unlinked bag", async () => {
    const user = userEvent.setup();
    const firstPage: UnlinkedBag[] = [
      { id: 201, name: "Recent Lot", roaster: "Sey", amount_g: 250, roast_date: "2026-12-11" },
    ];
    const secondPage: UnlinkedBag[] = [
      { id: 101, name: "Oldest 101st Bag", roaster: "Tim Wendelboe", amount_g: 250, roast_date: "2025-01-15" },
    ];
    pricing.unlinkedBags
      .mockResolvedValueOnce({
        data: { bags: firstPage, hasMore: true, nextCursor: { sort_date: "2026-12-11", id: 201 } },
      })
      .mockResolvedValueOnce({
        data: { bags: secondPage, hasMore: false, nextCursor: null },
      });

    render(OrderPage, {
      props: { order: makeOrder(), sellers: ["La Cabra"], hasUnlinkedBags: true, today: "2026-12-20" },
    });

    await user.click(screen.getByRole("button", { name: "Attach existing bag" }));
    const loadMoreBtn = screen.getByRole("button", { name: "Load more" });
    await user.click(loadMoreBtn);

    expect(pricing.unlinkedBags).toHaveBeenNthCalledWith(2, {
      limit: 25,
      cursor: { sort_date: "2026-12-11", id: 201 },
      query: undefined,
    });

    const select = screen.getByRole("combobox", { name: "Attach existing bag" });
    const optionTexts = within(select)
      .getAllByRole("option")
      .map((opt) => opt.textContent?.trim());
    expect(optionTexts).toContain("Oldest 101st Bag — Tim Wendelboe (250g, Jan 15, 2025)");
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();

    // Filtering queries the server with the trimmed term.
    pricing.unlinkedBags.mockResolvedValueOnce({
      data: { bags: secondPage, hasMore: false, nextCursor: null },
    });
    const filter = screen.getByRole("searchbox", { name: "Filter unlinked bags" });
    await user.type(filter, "101st");
    await vi.waitFor(() => {
      expect(pricing.unlinkedBags).toHaveBeenLastCalledWith({
        limit: 25,
        cursor: null,
        query: "101st",
      });
    });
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

    render(OrderPage, {
      props: { order: initialOrder, sellers: ["La Cabra"], hasUnlinkedBags: true, today: "2026-12-20" },
    });

    await user.click(screen.getByRole("button", { name: "Attach existing bag" }));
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
});
