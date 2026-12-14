import { describe, expect, it } from "vitest";
import { formatMoney, moneyInput, orderPartsError, parseMoney, splitOrder } from "../src/shared/cost";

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

  it("reports cost per 100 g", () => {
    expect(splitOrder(2200, [bag(1, 125)])[0].cost_per_100g_cents).toBe(1760);
  });
});

describe("formatMoney", () => {
  it("drops cents only when asked and the amount is whole", () => {
    expect(formatMoney(8400, { whole: true })).toBe("$84");
    expect(formatMoney(8450, { whole: true })).toBe("$84.50");
    expect(formatMoney(2200)).toBe("$22.00");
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
});

describe("orderPartsError", () => {
  it("rejects shipping and tax above the total", () => {
    expect(orderPartsError(4000, 6500, 0, 0)).toMatch(/more than the total/);
    expect(orderPartsError(4000, 3000, 500, 0)).toBeNull();
    expect(orderPartsError(4000, 4500, 0, 1000)).toBeNull();
  });
});
