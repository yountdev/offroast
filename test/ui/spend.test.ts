import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import Spend from "../../src/components/pricing/Spend.svelte";
import type { SpendView } from "../../src/lib/db/pricing";
import { initChart } from "../../src/scripts/chart";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function makeMonths(values: Record<number, number> = {}) {
  return MONTHS.map((label, i) => ({
    key: `2026-${String(i + 1).padStart(2, "0")}`,
    label,
    cents: values[i] ?? 0,
  }));
}

function makeSpend(overrides: Partial<SpendView> = {}): SpendView {
  return {
    year: "2026",
    total: 0,
    orders: 0,
    pricedBags: 0,
    per100: 0,
    extrasShare: 0,
    months: makeMonths(),
    sellers: [],
    roasterSpend: [],
    roasters: [],
    box: { orders: 0, spent: 0, bags: 0, per100: 0, extrasShare: 0 },
    oneOff: { orders: 0, spent: 0, bags: 0, per100: 0, extrasShare: 0 },
    best: null as unknown as SpendView["best"],
    priciest: null as unknown as SpendView["priciest"],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe("Spend.svelte", () => {
  it("renders the zero-order empty state with a link to pricing settings", () => {
    render(Spend, { props: { spend: makeSpend({ year: "2026", orders: 0 }) } });

    expect(screen.getByRole("heading", { name: "Spending in 2026" })).toBeTruthy();
    expect(screen.getByText(/No orders in 2026 yet\./)).toBeTruthy();
    const settingsLink = screen.getByRole("link", { name: "Settings" });
    expect(settingsLink.getAttribute("href")).toBe("/settings/prices");
    expect(screen.queryByRole("list", { name: "Spend per month" })).toBeNull();
    expect(screen.queryByText("By seller")).toBeNull();
    expect(screen.queryByText("Compare subscriptions and one-off orders")).toBeNull();
  });

  it("hides the monthly chart when fewer than 3 months have spend and renders it at 3+ active months", () => {
    const twoMonths = makeSpend({
      orders: 2,
      pricedBags: 2,
      total: 6400,
      per100: 1280,
      months: makeMonths({ 0: 3200, 1: 3200 }),
      sellers: [{ name: "Sey Coffee", cents: 6400 }],
      roasters: [{ roaster_id: 1, name: "Sey Coffee", bags: 2, cents: 6400, per100: 1280 }],
      oneOff: { orders: 2, spent: 6400, bags: 2, per100: 1280, extrasShare: 0.1 },
    });

    const { container, rerender } = render(Spend, { props: { spend: twoMonths } });
    expect(screen.getByText("Based on 2 priced bags")).toBeTruthy();
    const summary = container.querySelector("dl")!;
    expect(within(summary).getByText("$64")).toBeTruthy();
    expect(within(summary).getByText("$12.80")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Spend per month" })).toBeNull();

    const threeMonths = makeSpend({
      ...twoMonths,
      orders: 3,
      pricedBags: 3,
      total: 9600,
      months: makeMonths({ 0: 3200, 1: 3200, 5: 3200 }),
    });
    rerender({ spend: threeMonths });

    const monthlyList = screen.getByRole("list", { name: "Spend per month" });
    expect(within(monthlyList).getAllByRole("listitem")).toHaveLength(12);
    expect(within(monthlyList).getByText("Jan: $32.00")).toBeTruthy();
    expect(within(monthlyList).getByText("Jun: $32.00")).toBeTruthy();
  });

  it("renders seller and roaster bars with links for named entries, plain rows for unknown ones, and caps at 8", () => {
    const sellers = [
      { name: "Sey Coffee", cents: 9000 },
      { name: "No seller", cents: 5000 },
      ...Array.from({ length: 8 }, (_, i) => ({ name: `Seller ${i + 3}`, cents: 4000 - i * 100 })),
    ];
    const roasters = [
      { roaster_id: 42, name: "Hydrangea", bags: 3, cents: 7500, per100: 1500 },
      { roaster_id: null, name: "No roaster", bags: 1, cents: 2000, per100: 800 },
      ...Array.from({ length: 8 }, (_, i) => ({
        roaster_id: i + 100,
        name: `Roaster ${i + 3}`,
        bags: 1,
        cents: 2000,
        per100: 700 - i * 20,
      })),
    ];

    render(Spend, {
      props: {
        spend: makeSpend({
          orders: 10,
          pricedBags: 10,
          total: 25000,
          per100: 1100,
          sellers,
          roasters,
          best: {
            id: 7,
            name: "Worka Sakaro",
            amount_g: 250,
            roast_date: "2026-04-01",
            item_cents: 1800,
            order_id: 1,
            roaster_id: 42,
            roaster: "Hydrangea",
            box: false,
            cost_cents: 1800,
            cost_per_100g_cents: 720,
          },
        }),
      },
    });

    const bestLink = screen.getByRole("link", { name: "Worka Sakaro" });
    expect(bestLink.getAttribute("href")).toBe("/bags/7");

    const sellerLink = screen.getByRole("link", { name: /Sey Coffee/ });
    expect(sellerLink.getAttribute("href")).toBe("/settings/prices?seller=Sey%20Coffee");
    expect(screen.getByText("No seller")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /No seller/ })).toBeNull();
    // 10 sellers provided, capped at 8
    expect(screen.queryByText("Seller 9")).toBeNull();
    expect(screen.queryByText("Seller 10")).toBeNull();

    const roasterLink = screen.getByRole("link", { name: /Hydrangea/ });
    expect(roasterLink.getAttribute("href")).toBe("/all?roaster=42");
    expect(screen.getByText("No roaster")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /No roaster/ })).toBeNull();
    expect(screen.queryByText("Roaster 9")).toBeNull();
  });

  it("renders the subscription vs one-off comparison table only when both order kinds exist", () => {
    const onlyOneOff = makeSpend({
      orders: 2,
      pricedBags: 2,
      total: 5000,
      per100: 1000,
      sellers: [{ name: "Sey", cents: 5000 }],
      oneOff: { orders: 2, spent: 5000, bags: 2, per100: 1000, extrasShare: 0.12 },
    });

    const { rerender } = render(Spend, { props: { spend: onlyOneOff } });
    expect(screen.queryByText("Compare subscriptions and one-off orders")).toBeNull();

    rerender({
      spend: makeSpend({
        ...onlyOneOff,
        orders: 4,
        pricedBags: 6,
        total: 12000,
        box: { orders: 2, spent: 7000, bags: 4, per100: 875, extrasShare: 0.05 },
      }),
    });

    expect(screen.getByText("Compare subscriptions and one-off orders")).toBeTruthy();
    const table = screen.getByRole("table");
    const subRow = within(table).getByRole("row", { name: /Subscription boxes/ });
    expect(subRow.textContent).toContain("4");
    expect(subRow.textContent).toContain("$8.75");
    expect(subRow.textContent).toContain("5%");

    const oneOffRow = within(table).getByRole("row", { name: /One-off orders/ });
    expect(oneOffRow.textContent).toContain("2");
    expect(oneOffRow.textContent).toContain("$10.00");
    expect(oneOffRow.textContent).toContain("12%");
  });

  it("renders nav links for up to 4 years and a select menu when more than 4 years exist", () => {
    const spend = makeSpend({ year: "2026" });
    const { rerender } = render(Spend, { props: { spend, years: ["2026", "2025", "2024"] } });

    const nav = screen.getByRole("navigation", { name: "Spending year" });
    expect(within(nav).getByRole("link", { name: "2026" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "2025" }).getAttribute("href")).toBe("/stats?year=2025#spending");

    rerender({ spend, years: ["2026", "2025", "2024", "2023", "2022"] });
    const select = screen.getByLabelText("Spending year");
    expect(select).toHaveProperty("value", "2026");
    expect([...select.querySelectorAll("option")].map((o) => o.getAttribute("value"))).toEqual([
      "2026",
      "2025",
      "2024",
      "2023",
      "2022",
    ]);
  });

  it("shows only the first peak dollar label and single-letter month initials on mobile while keeping full desktop and sr-only labels", () => {
    const spend = makeSpend({
      orders: 6,
      pricedBags: 6,
      total: 109400,
      per100: 1416,
      months: makeMonths({
        0: 10300,
        4: 41200,
        7: 27400,
        10: 41200, // tied with May for maxMonth
      }),
    });

    render(Spend, { props: { spend } });

    const monthlyList = screen.getByRole("list", { name: "Spend per month" });
    const items = within(monthlyList).getAllByRole("listitem");
    expect(items).toHaveLength(12);

    const mobileVisibleValues: string[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      const label = MONTHS[i]!;
      const valueSpan = item.children[0] as HTMLElement;
      const monthSpan = item.children[2] as HTMLElement;

      if (!valueSpan.classList.contains("max-sm:hidden")) {
        mobileVisibleValues.push(valueSpan.textContent?.trim() ?? "");
        expect(valueSpan.classList.contains("whitespace-nowrap")).toBe(true);
      }

      // Preserves sr-only full month + exact dollar text
      const srOnly = monthSpan.querySelector(".sr-only");
      expect(srOnly?.textContent).toBe(`${label}: ${item.getAttribute("data-tip")?.split(": ")[1]}`);

      // Single-letter mobile label (sm:hidden) + 3-letter desktop label (max-sm:hidden)
      const mobileLabel = monthSpan.querySelector(".sm\\:hidden");
      const desktopLabel = monthSpan.querySelector(".max-sm\\:hidden");
      expect(mobileLabel?.textContent).toBe(label.slice(0, 1));
      expect(desktopLabel?.textContent).toBe(label);
    }

    // Only the first tied peak (May, index 4) remains visible on mobile; Nov (index 10) is hidden on mobile.
    expect(mobileVisibleValues).toEqual(["$412"]);
    expect(items[4]!.children[0]!.classList.contains("max-sm:hidden")).toBe(false);
    expect(items[10]!.children[0]!.classList.contains("max-sm:hidden")).toBe(true);
  });

  it("wires data-chart tap, click, and keyboard focus readout for both active and zero-spend months", async () => {
    const spend = makeSpend({
      orders: 4,
      pricedBags: 4,
      total: 88900,
      per100: 1416,
      months: makeMonths({
        0: 10300,
        7: 27400,
        10: 41200,
      }),
    });

    const { container } = render(Spend, { props: { spend } });
    const stop = initChart();

    try {
      const chart = container.querySelector("[data-chart]")!;
      expect(chart).toBeTruthy();
      const rows = chart.querySelector("[data-rows]")!;
      expect(rows.tagName).toBe("OL");
      const status = within(chart as HTMLElement).getByRole("status");
      expect(status.hasAttribute("data-tip-out")).toBe(true);
      expect(status.textContent).toBe("");

      const items = within(rows as HTMLElement).getAllByRole("listitem");
      expect(items[7]!.getAttribute("tabindex")).toBe("0");
      expect(items[7]!.getAttribute("data-tip")).toBe("Aug: $274.00");
      expect(items[1]!.getAttribute("data-tip")).toBe("Feb: $0.00");

      // Zero-spend month retains 1px hairline bar
      const febBar = items[1]!.children[1] as HTMLElement;
      expect(febBar.style.minHeight).toBe("1px");

      // Tap / click selects August and updates readout
      await fireEvent.click(items[7]!);
      expect(items[7]!.hasAttribute("data-on")).toBe(true);
      expect(status.textContent).toBe("Aug: $274.00");

      // Keyboard focus on a zero-spend month announces $0.00 and moves active marker
      const user = userEvent.setup();
      items[0]!.focus();
      expect(status.textContent).toBe("Jan: $103.00");
      await user.tab();
      expect(document.activeElement).toBe(items[1]);
      expect(items[1]!.hasAttribute("data-on")).toBe(true);
      expect(items[7]!.hasAttribute("data-on")).toBe(false);
      expect(status.textContent).toBe("Feb: $0.00");
    } finally {
      stop();
    }
  });
});
