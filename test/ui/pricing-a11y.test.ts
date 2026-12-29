import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import OrderPage from "../../src/components/pricing/OrderPage.svelte";
import PricesSettings from "../../src/components/pricing/PricesSettings.svelte";
import { fieldErrorAttrs } from "../../src/lib/form-error";
import type { OrderView, SubscriptionView } from "../../src/lib/db/pricing";

afterEach(cleanup);

function makeOrder(overrides: Partial<OrderView> = {}): OrderView {
  return {
    id: 10,
    title: "Sey, Nov 2026",
    seller: "Sey",
    box: false,
    ordered_on: "2026-11-10",
    total_cents: 6400,
    items_cents: 5800,
    shipping_cents: 600,
    tax_cents: 0,
    discount_cents: 0,
    note: null,
    expected: 2,
    missing: 0,
    missing_cents: 0,
    split: "weight",
    bags: [],
    lines: [
      { label: "Items", cents: 5800 },
      { label: "Shipping", cents: 600 },
    ],
    ...overrides,
  };
}

function makeSub(overrides: Partial<SubscriptionView> = {}): SubscriptionView {
  return {
    id: 1,
    seller: "Shoebox",
    name: "Decaf",
    bags_per_box: 2,
    price_cents: 3600,
    shipping_cents: 600,
    tax_cents: 0,
    box_cents: 4200,
    active: true,
    ended: false,
    boxes: [],
    ...overrides,
  };
}

describe("fieldErrorAttrs", () => {
  it("omits ARIA error attributes when valid", () => {
    expect(fieldErrorAttrs(false, "order-error")).toEqual({
      "aria-invalid": undefined,
      "aria-describedby": undefined,
    });
  });

  it("sets aria-invalid and aria-describedby when invalid", () => {
    expect(fieldErrorAttrs(true, "order-error")).toEqual({
      "aria-invalid": "true",
      "aria-describedby": "order-error",
    });
  });

  it("preserves existing describedBy IDs when merging", () => {
    expect(fieldErrorAttrs(false, "order-error", "order-hint")).toEqual({
      "aria-invalid": undefined,
      "aria-describedby": "order-hint",
    });
    expect(fieldErrorAttrs(true, "order-error", "order-hint")).toEqual({
      "aria-invalid": "true",
      "aria-describedby": "order-hint order-error",
    });
  });
});

describe("OrderPage form error linking", () => {
  it.each([
    ["Total ($)", "order-total", "-5"],
    ["Items ($)", "order-items", "abc"],
    ["Shipping ($)", "order-shipping", "abc"],
    ["Tax ($)", "order-tax", "abc"],
    ["Discount ($)", "order-discount", "abc"],
  ] as const)("links %s to the error alert via aria-describedby when invalid", async (label, id, badValue) => {
    render(OrderPage, { props: { order: makeOrder(), sellers: ["Sey"], today: "2026-12-10" } });
    await fireEvent.click(screen.getByRole("button", { name: "Edit order" }));

    const input = screen.getByLabelText(label) as HTMLInputElement;
    expect(input.id).toBe(id);
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();

    await fireEvent.input(input, { target: { value: badValue } });
    await fireEvent.click(screen.getByRole("button", { name: "Save order" }));

    const alert = document.getElementById("order-error")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("order-error");
  });

  it("applies text-muted only to muted charge lines without leaking falsy class tokens", () => {
    render(OrderPage, {
      props: {
        order: makeOrder({
          lines: [
            { label: "Items", cents: 5800 },
            { label: "Shipping", cents: 600, muted: false },
            { label: "Other fees", cents: 200, muted: true },
          ],
        }),
        sellers: ["Sey"],
        today: "2026-12-10",
      },
    });

    const rowFor = (label: string) => screen.getByText(label).closest("div")!;

    const itemsRow = rowFor("Items");
    expect(itemsRow.classList.contains("flex")).toBe(true);
    expect(itemsRow.classList.contains("text-muted")).toBe(false);
    expect(itemsRow.className).not.toContain("undefined");
    expect(itemsRow.className).not.toContain("false");

    const shippingRow = rowFor("Shipping");
    expect(shippingRow.classList.contains("flex")).toBe(true);
    expect(shippingRow.classList.contains("text-muted")).toBe(false);
    expect(shippingRow.className).not.toContain("false");

    const mutedRow = rowFor("Other fees");
    expect(mutedRow.classList.contains("flex")).toBe(true);
    expect(mutedRow.classList.contains("text-muted")).toBe(true);
  });

  it("positions the bags table scroll wrapper relatively so sr-only headers stay clipped", () => {
    render(OrderPage, {
      props: {
        order: makeOrder({
          bags: [
            {
              id: 77,
              name: "Finca El Paraíso",
              amount_g: 250,
              roast_date: "2026-11-05",
              item_cents: null,
              order_id: 10,
              roaster_id: 1,
              roaster: "Sey",
              cost_cents: 3200,
              cost_per_100g_cents: 1280,
            },
          ],
        }),
        sellers: ["Sey"],
        today: "2026-12-10",
      },
    });

    const actionsHeader = screen.getByRole("columnheader", { name: "Actions" });
    const scrollWrapper = actionsHeader.closest("table")?.parentElement;
    expect(scrollWrapper).not.toBeNull();
    expect(scrollWrapper?.classList.contains("overflow-x-auto")).toBe(true);
    expect(scrollWrapper?.classList.contains("relative")).toBe(true);
  });
});

describe("PricesSettings accessibility", () => {
  it("wires required, invalid, and describedBy on the Seller Picker", async () => {
    render(PricesSettings, {
      props: { subscriptions: [], orders: [], sellers: ["Shoebox"], tracking: true },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Add subscription" }));

    const sellerInput = screen.getByRole("combobox", { name: "Seller" });
    expect(sellerInput.getAttribute("aria-required")).toBe("true");
    expect(sellerInput.getAttribute("aria-invalid")).toBeNull();

    const submitButtons = screen.getAllByRole("button", { name: "Add subscription" });
    await fireEvent.click(submitButtons[0]!);

    const alert = document.getElementById("sub-error")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Name the seller");
    expect(sellerInput.getAttribute("aria-invalid")).toBe("true");
    const describedBy = sellerInput.getAttribute("aria-describedby") ?? "";
    expect(describedBy.split(" ")).toContain("sub-error");
  });

  it.each([
    ["Bags per box", "sub-bags", "0"],
    ["Box price ($)", "sub-price", ""],
    ["Shipping ($)", "sub-shipping", "nope"],
    ["Tax ($)", "sub-tax", "nope"],
  ] as const)("links %s to the error alert via aria-describedby when invalid", async (label, id, badValue) => {
    render(PricesSettings, {
      props: { subscriptions: [makeSub()], orders: [], sellers: ["Shoebox"], tracking: true },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Edit Shoebox Decaf" }));

    const input = screen.getByLabelText(label) as HTMLInputElement;
    expect(input.id).toBe(id);
    await fireEvent.input(input, { target: { value: badValue } });
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = document.getElementById("sub-error")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("sub-error");
  });

  it("exposes unique accessible names on subscription row actions starting with the visible label", async () => {
    render(PricesSettings, {
      props: {
        subscriptions: [
          makeSub({ id: 1, seller: "Shoebox", name: "Decaf", active: true }),
          makeSub({ id: 2, seller: "Airworks", name: "", active: false }),
        ],
        orders: [],
        sellers: ["Shoebox", "Airworks"],
        tracking: true,
      },
    });

    expect(screen.getByRole("button", { name: "Edit Shoebox Decaf" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pause Shoebox Decaf" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "End Shoebox Decaf" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Shoebox Decaf" })).toBeTruthy();

    expect(screen.getByRole("button", { name: "Edit Airworks" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume Airworks" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "End Airworks" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Airworks" })).toBeTruthy();

    // The confirmation names the subscription it removes
    await fireEvent.click(screen.getByRole("button", { name: "Remove Shoebox Decaf" }));
    expect(screen.getByRole("group", { name: "Remove Shoebox Decaf?" })).toBeTruthy();
  });
});
