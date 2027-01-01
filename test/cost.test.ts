import { describe, expect, it } from "vitest";
import {
  currencyDecimals,
  currencyOptionLabel,
  currencySymbol,
  formatMoney,
  formatWholeMoney,
  MAX_MONEY_UNITS,
  moneyInput,
  moneyInputMode,
  orderPartsError,
  parseMoney,
  splitOrder,
  validateMoneyField,
  validateOrderMoney,
} from "../src/shared/cost";

const bag = (id: number, amount_g: number, item_cents: number | null = null) => ({ id, amount_g, item_cents });
const sum = (costs: { cost_cents: number }[]) => costs.reduce((a, c) => a + c.cost_cents, 0);

describe("splitOrder", () => {
  it("splits by item price when every bag has one", () => {
    const costs = splitOrder(5400, [bag(1, 250, 3000), bag(2, 250, 1500)]);
    expect(costs.map((c) => c.cost_cents)).toEqual([3600, 1800]);
  });

  it("splits by weight when any bag lacks an item price", () => {
    const costs = splitOrder(6600, [bag(1, 125), bag(2, 100, 2000), bag(3, 100)]);
    expect(costs.map((c) => c.cost_cents)).toEqual([2540, 2030, 2030]);
    expect(sum(costs)).toBe(6600);
  });

  it("gives leftover cents to the largest bag so the order adds up", () => {
    const costs = splitOrder(8000, [bag(1, 100), bag(2, 100), bag(3, 101)]);
    expect(sum(costs)).toBe(8000);
    expect(costs[2].cost_cents).toBeGreaterThan(costs[0].cost_cents);
  });

  it("keeps a share for bags not added yet", () => {
    const costs = splitOrder(9000, [bag(1, 100), bag(2, 100)], 4);
    expect(costs.map((c) => c.cost_cents)).toEqual([2250, 2250]);
  });

  it("gives a free sample nothing when items are priced", () => {
    const costs = splitOrder(3300, [bag(1, 250, 3000), bag(2, 30, 0)]);
    expect(costs.map((c) => c.cost_cents)).toEqual([3300, 0]);
  });

  it("reports cost per 100g", () => {
    expect(splitOrder(2200, [bag(1, 125)])[0].cost_per_100g_cents).toBe(1760);
  });
});

describe("formatMoney", () => {
  it("drops cents only when asked and the amount is whole", () => {
    expect(formatMoney(8400, { whole: true })).toBe("$84");
    expect(formatMoney(8450, { whole: true })).toBe("$84.50");
    expect(formatMoney(2200)).toBe("$22.00");
  });

  it("formats 2-decimal and 0-decimal currencies via Intl.NumberFormat", () => {
    expect(formatMoney(1850, { currency: "EUR" })).toBe("€18.50");
    expect(formatMoney(1800, { currency: "EUR", whole: true })).toBe("€18");
    expect(formatMoney(1600, { currency: "GBP" })).toBe("£16.00");
    expect(formatMoney(2450, { currency: "CAD" })).toBe("CA$24.50");
    expect(formatMoney(2800, { currency: "JPY" })).toBe("¥2,800");
    expect(formatMoney(2800, { currency: "JPY", whole: true })).toBe("¥2,800");
    expect(formatMoney(18000, { currency: "KRW" })).toBe("₩18,000");

    expect(formatWholeMoney(8450, "USD")).toBe("$85");
    expect(formatWholeMoney(8450, "EUR")).toBe("€85");
    expect(formatWholeMoney(2800, "JPY")).toBe("¥2,800");
    expect(formatWholeMoney(18000, "KRW")).toBe("₩18,000");

    expect(currencyDecimals("USD")).toBe(2);
    expect(currencyDecimals("EUR")).toBe(2);
    expect(currencyDecimals("JPY")).toBe(0);
    expect(currencyDecimals("KRW")).toBe(0);

    expect(currencySymbol("USD")).toBe("$");
    expect(currencySymbol("EUR")).toBe("€");
    expect(currencySymbol("GBP")).toBe("£");
    expect(currencySymbol("JPY")).toBe("¥");
    expect(currencySymbol("KRW")).toBe("₩");
    expect(currencyOptionLabel("EUR")).toBe("EUR (€) — Euro");
    expect(currencyOptionLabel("JPY")).toBe("JPY (¥) — Japanese Yen");
  });
});

describe("parseMoney", () => {
  it("reads dollars as cents and rejects anything else", () => {
    expect(parseMoney("22")).toBe(2200);
    expect(parseMoney("$1,234.5")).toBe(123450);
    expect(parseMoney(".99")).toBe(99);
    expect(parseMoney(" ")).toBeNull();
    expect(parseMoney("12.345")).toBeUndefined();
    expect(parseMoney("-3")).toBeUndefined();
    expect(parseMoney("6,5")).toBe(650);
    expect(parseMoney("6,50")).toBe(650);
    expect(parseMoney("1,250")).toBe(125000);
    expect(parseMoney("1,2,3")).toBeUndefined();
    expect(moneyInput(8400)).toBe("84");
    expect(moneyInput(8450)).toBe("84.50");
  });

  it("parses and formats non-USD and zero-decimal currencies accurately", () => {
    expect(parseMoney("€18.50", "EUR")).toBe(1850);
    expect(parseMoney("18,50 €", "EUR")).toBe(1850);
    expect(parseMoney("18.50 EUR", "EUR")).toBe(1850);
    expect(parseMoney("£16", "GBP")).toBe(1600);
    expect(parseMoney("CA$24.50", "CAD")).toBe(2450);
    expect(parseMoney("250 SEK", "SEK")).toBe(25000);
    expect(parseMoney("89,50 zł", "PLN")).toBe(8950);

    // Zero-decimal currencies store whole units directly and reject decimals.
    expect(parseMoney("¥2,800", "JPY")).toBe(2800);
    expect(parseMoney("2800 JPY", "JPY")).toBe(2800);
    expect(parseMoney("2800", "JPY")).toBe(2800);
    expect(parseMoney("2800.5", "JPY")).toBeUndefined();
    expect(parseMoney("2800.50", "JPY")).toBeUndefined();
    expect(parseMoney("₩18,000", "KRW")).toBe(18000);

    // Reject foreign currency symbols.
    expect(parseMoney("€18.50", "USD")).toBeUndefined();
    expect(parseMoney("$18.50", "EUR")).toBeUndefined();

    expect(moneyInput(2800, "JPY")).toBe("2800");
    expect(moneyInput(18000, "KRW")).toBe("18000");
    expect(moneyInput(1850, "EUR")).toBe("18.50");
  });
});

describe("orderPartsError", () => {
  it("rejects shipping and tax above the total", () => {
    expect(orderPartsError(4000, 6500, 0, 0)).toMatch(/more than the total/);
    expect(orderPartsError(4000, 3000, 500, 0)).toBeNull();
    expect(orderPartsError(4000, 4500, 0, 1000)).toBeNull();
  });
});

describe("moneyInputMode", () => {
  it("returns numeric for zero-decimal currencies and decimal otherwise", () => {
    expect(moneyInputMode("USD")).toBe("decimal");
    expect(moneyInputMode("EUR")).toBe("decimal");
    expect(moneyInputMode("JPY")).toBe("numeric");
    expect(moneyInputMode("KRW")).toBe("numeric");
    expect(moneyInputMode()).toBe("decimal");
  });
});

describe("validateMoneyField", () => {
  it("validates required and optional fields with currency-aware errors", () => {
    expect(validateMoneyField("42.50", { label: "Total", currency: "USD", required: true })).toEqual({
      ok: true,
      value: 4250,
    });
    expect(validateMoneyField("0", { label: "Total", currency: "USD", required: true })).toEqual({
      ok: true,
      value: 0,
    });
    expect(
      validateMoneyField(" ", {
        label: "Total",
        currency: "USD",
        required: true,
        requiredMessage: "Enter what the order cost in total.",
      }),
    ).toEqual({
      ok: false,
      error: "Enter what the order cost in total.",
    });
    expect(validateMoneyField("", { label: "Box price", currency: "USD", required: true })).toEqual({
      ok: false,
      error: "Enter box price.",
    });
    expect(validateMoneyField("", { label: "Shipping", currency: "USD" })).toEqual({
      ok: true,
      value: null,
    });
    expect(validateMoneyField("6.50", { label: "Shipping", currency: "USD" })).toEqual({
      ok: true,
      value: 650,
    });
  });

  it("reports decimal and zero-decimal format errors with consistent examples", () => {
    expect(validateMoneyField("-10", { label: "Total", currency: "USD", required: true })).toEqual({
      ok: false,
      error: "Total needs to be an amount like 64 or 64.50, with no minus sign.",
    });
    expect(validateMoneyField("2800.5", { label: "Total", currency: "JPY", required: true })).toEqual({
      ok: false,
      error: "Total needs to be a whole amount like 2800, with no minus sign.",
    });
    expect(validateMoneyField("abc", { label: "Shipping", currency: "USD" })).toEqual({
      ok: false,
      error: "Shipping needs to be an amount like 6 or 6.50.",
    });
    expect(validateMoneyField("6.5", { label: "Shipping", currency: "JPY" })).toEqual({
      ok: false,
      error: "Shipping needs to be a whole amount like 600.",
    });
    expect(
      validateMoneyField("bad", {
        label: "Box price",
        currency: "JPY",
        required: true,
        example: { decimal: "32 or 32.50", whole: "3200" },
      }),
    ).toEqual({
      ok: false,
      error: "Box price needs to be a whole amount like 3200, with no minus sign.",
    });
  });

  it("enforces MAX_MONEY_UNITS for both decimal and zero-decimal currencies", () => {
    expect(MAX_MONEY_UNITS).toBe(10_000_000);
    expect(validateMoneyField("100000", { label: "Total", currency: "USD", required: true })).toEqual({
      ok: true,
      value: MAX_MONEY_UNITS,
    });
    expect(validateMoneyField("100000.01", { label: "Total", currency: "USD", required: true })).toEqual({
      ok: false,
      error: "Total can be at most $100,000.",
    });
    expect(validateMoneyField("10000000", { label: "Total", currency: "JPY", required: true })).toEqual({
      ok: true,
      value: MAX_MONEY_UNITS,
    });
    expect(validateMoneyField("10000001", { label: "Total", currency: "JPY", required: true })).toEqual({
      ok: false,
      error: "Total can be at most ¥10,000,000.",
    });
  });
});

describe("validateOrderMoney", () => {
  it("parses valid order totals and breakdown fields", () => {
    expect(validateOrderMoney({ total: "64.50", items: "58", shipping: "6.50", tax: "", discount: "" }, "USD")).toEqual(
      {
        ok: true,
        values: {
          total_cents: 6450,
          items_cents: 5800,
          shipping_cents: 650,
          tax_cents: 0,
          discount_cents: 0,
        },
        errors: {},
        firstError: null,
      },
    );

    expect(validateOrderMoney({ total: "¥2,800", shipping: "¥600" }, "JPY")).toEqual({
      ok: true,
      values: {
        total_cents: 2800,
        items_cents: null,
        shipping_cents: 600,
        tax_cents: 0,
        discount_cents: 0,
      },
      errors: {},
      firstError: null,
    });
  });

  it("collects field-level errors and reports firstError in field order", () => {
    const res = validateOrderMoney({ total: "", items: "bad", shipping: "abc", tax: "100000.01" }, "USD");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors).toEqual({
        total: "Enter what the order cost in total.",
        items: "Items needs to be an amount like 6 or 6.50.",
        shipping: "Shipping needs to be an amount like 6 or 6.50.",
        tax: "Tax can be at most $100,000.",
      });
      expect(res.firstError).toEqual({
        field: "total",
        message: "Enter what the order cost in total.",
      });
    }
  });

  it("integrates orderPartsError when total and breakdown fields are individually valid", () => {
    const res = validateOrderMoney({ total: "10", shipping: "8", tax: "5", discount: "" }, "USD");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors).toEqual({
        parts: "Shipping and tax come to more than the total charged.",
      });
      expect(res.firstError).toEqual({
        field: "parts",
        message: "Shipping and tax come to more than the total charged.",
      });
    }

    // Discount allows shipping + tax up to total + discount.
    const discounted = validateOrderMoney({ total: "10", shipping: "8", tax: "5", discount: "3" }, "USD");
    expect(discounted.ok).toBe(true);
  });

  it("enforces MAX_MONEY_UNITS and zero-decimal copy across breakdown fields", () => {
    const tooBig = validateOrderMoney({ total: "10000001" }, "JPY");
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) {
      expect(tooBig.firstError).toEqual({
        field: "total",
        message: "Total can be at most ¥10,000,000.",
      });
    }

    const decimalInJpy = validateOrderMoney({ total: "2800", discount: "5.5" }, "JPY");
    expect(decimalInJpy.ok).toBe(false);
    if (!decimalInJpy.ok) {
      expect(decimalInJpy.firstError).toEqual({
        field: "discount",
        message: "Discount needs to be a whole amount like 600.",
      });
    }
  });
});
