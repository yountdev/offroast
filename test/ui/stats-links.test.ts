import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import RoasterChart from "../../src/components/RoasterChart.svelte";
import { initChart, initSpendYear } from "../../src/scripts/chart";
import { initChartViews, initDonuts } from "../../src/scripts/chart-view";
import type { loadStats } from "../../src/views/Stats";
import Stats from "../../src/views/Stats.svelte";

afterEach(cleanup);

type StatsData = Awaited<ReturnType<typeof loadStats>>;

function sampleStats(): StatsData {
  return {
    today: "2026-12-27",
    showRewind: false,
    rewindYear: 2026,
    rewindInNav: false,
    settings: {
      weekly_grams: 200,
      other_threshold: 2,
      show_roast_level: true,
      rewind_dismissed: 0,
      rewind_enabled: true,
      price_tracking: true,
      currency: "USD",
      agtron_enabled: false,
      up_next_enabled: true,
      coffee_name_enabled: true,
      keyboard_shortcuts_enabled: true,
    },
    stats: {
      origins: [
        { id: 10, name: "Colombia", bags: 8 },
        { id: 11, name: "Ethiopia", bags: 6 },
        { id: 12, name: "Kenya", bags: 4 },
        { id: 13, name: "Panama", bags: 3 },
        { id: 14, name: "Costa Rica", bags: 2 },
        { id: 15, name: "Peru", bags: 1 },
        { id: 16, name: "Rwanda", bags: 1 },
      ],
      processes: [
        { id: 20, name: "Washed", bags: 12 },
        { id: 21, name: "Natural", bags: 5 },
      ],
      varieties: [{ id: 30, name: "Pink Bourbon", bags: 7 }],
      regions: [
        { name: "Huila", origin_id: 10, origin: "Colombia", label: "Huila", bags: 5 },
        { name: "San Marcos", origin_id: null, origin: null, label: "San Marcos", bags: 2 },
      ],
      producers: [{ name: "Finca El Paraíso", bags: 3 }],
      families: [
        {
          family: "pink",
          bags: 6,
          notes: [{ id: 40, name: "jasmine", family: "pink", bags: 4 }],
        },
      ],
      unclassifiedNotes: [{ id: 41, name: "bergamot tea", family: null, bags: 2 }],
    },
    roasters: [
      { id: 7, name: "Hydrangea", total: 8, counts: { sealed: 1, open: 0, frozen: 2, empty: 5 } },
      { id: null, name: "No roaster", total: 3, counts: { sealed: 0, open: 1, frozen: 0, empty: 2 } },
    ],
    roasterCutoff: 2,
    showRoastLevel: true,
    totalBags: 11,
    stateCounts: { sealed: 3, open: 2, frozen: 1, empty: 5 },
    roastLevelCounts: {
      ultralight: 1,
      extralight: 2,
      light: 5,
      medium_light: 2,
      medium: 1,
      medium_dark: 0,
      dark: 0,
    },
    unleveledCount: 0,
    processingBagCount: 15,
    opening: { rest: null, finish: null },
    pastYears: [],
    spend: {
      year: "2026",
      total: 12000,
      orders: 3,
      pricedBags: 4,
      per100: 1450,
      extrasShare: 0.1,
      months: [],
      sellers: [
        { name: "Dayglow", cents: 6000 },
        { name: "Black & White", cents: 4000 },
        { name: "No seller", cents: 2000 },
      ],
      roasterSpend: [{ roaster_id: 7, name: "Hydrangea", cents: 6000, per100: 1500, bags: 2 }],
      roasters: [
        { roaster_id: 7, name: "Hydrangea", cents: 6000, per100: 1500, bags: 2 },
        { roaster_id: null, name: "No roaster", cents: 2000, per100: 1000, bags: 1 },
      ],
      box: { orders: 0, spent: 0, bags: 0, per100: 0, extrasShare: 0 },
      oneOff: { orders: 3, spent: 12000, bags: 4, per100: 1450, extrasShare: 0.1 },
      best: {
        id: 1,
        name: "El Paraíso",
        amount_g: 250,
        roast_date: null,
        item_cents: 2500,
        order_id: 1,
        roaster_id: 7,
        roaster: "Hydrangea",
        cost_cents: 2500,
        cost_per_100g_cents: 1000,
        box: false,
      },
      priciest: {
        id: 2,
        name: "Gesha",
        amount_g: 150,
        roast_date: null,
        item_cents: 3000,
        order_id: 2,
        roaster_id: 7,
        roaster: "Hydrangea",
        cost_cents: 3000,
        cost_per_100g_cents: 2000,
        box: false,
      },
    },
    spendYears: ["2026"],
  };
}

describe("Stats drill-down links", () => {
  it("links every Stats dimension to filtered /all views while keeping static items non-navigable", () => {
    const { container } = render(Stats, { props: { data: sampleStats() } });

    const hrefs = [...container.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));

    // Bags on hand & Roast level (donut SVG + legend + bars panes)
    expect(hrefs).toContain("/all?state=sealed");
    expect(hrefs).toContain("/all?state=open");
    expect(hrefs).toContain("/all?state=frozen");
    expect(hrefs).toContain("/all?level=light");
    expect(hrefs).toContain("/all?level=medium_light");

    // Named roaster row links to /all?roaster=7, No roaster stays role="img" div
    expect(hrefs).toContain("/all?roaster=7");
    expect(screen.getByRole("img", { name: /No roaster/ })).toBeTruthy();

    // Coffees: Origins, Processes, Varieties, Regions (with and without origin_id), Producers
    expect(hrefs).toContain("/all?origin=10");
    expect(hrefs).toContain("/all?processing=20");
    expect(hrefs).toContain("/all?varietal=30");
    expect(hrefs).toContain("/all?region=Huila&origin=10");
    expect(hrefs).toContain("/all?region=San+Marcos");
    expect(hrefs).toContain("/all?producer=Finca+El+Para%C3%ADso");

    // Flavors: family row + classified and unassigned tasting note chips
    expect(hrefs).toContain("/all?family=pink");
    expect(hrefs).toContain("/all?note=40");
    expect(hrefs).toContain("/all?note=41");

    // Spend: named roaster and seller rows link, No seller and No roaster stay static
    const spendSection = container.querySelector("#spending")!;
    const spendLinks = [...spendSection.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
    expect(spendLinks).toContain("/all?roaster=7");
    expect(spendLinks).toContain("/settings/prices?seller=Dayglow");
    expect(spendLinks).toContain("/settings/prices?seller=Black%20%26%20White");
    expect(spendSection.textContent).toContain("No seller");
    expect(spendLinks.some((h) => h?.includes("No%20seller"))).toBe(false);
    expect(spendSection.querySelector('a[href*="roaster=null"]')).toBeNull();
    // Single-year data hides the year switcher
    expect(spendSection.querySelector("[data-spend-years]")).toBeNull();
    expect(spendSection.querySelector("[data-spend-year]")).toBeNull();
  });

  it("renders segmented year switcher for 2 to 4 years and compact select dropdown for 5 or more years", async () => {
    const data = sampleStats();
    data.spend!.year = "2025";
    data.spendYears = ["2026", "2025", "2024"];

    const { container, unmount } = render(Stats, { props: { data } });
    const nav = container.querySelector("[data-spend-years]")!;
    expect(nav).not.toBeNull();
    const links = [...nav.querySelectorAll("a[href]")];
    expect(links.map((a) => [a.textContent?.trim(), a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
      ["2026", "/stats?year=2026#spending", null],
      ["2025", "/stats?year=2025#spending", "page"],
      ["2024", "/stats?year=2024#spending", null],
    ]);
    unmount();

    const fiveYears = sampleStats();
    fiveYears.spend!.year = "2024";
    fiveYears.spendYears = ["2026", "2025", "2024", "2023", "2022"];
    const { container: selectContainer } = render(Stats, { props: { data: fiveYears } });
    expect(selectContainer.querySelector("[data-spend-years]")).toBeNull();
    const select = selectContainer.querySelector("select[data-spend-year]") as unknown as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.className).toContain("field-small");
    expect(select.value).toBe("2024");
    expect([...select.options].map((o) => o.value)).toEqual(["2026", "2025", "2024", "2023", "2022"]);

    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    try {
      initSpendYear();
      select.value = "2022";
      fireEvent.change(select);
      expect(assign).toHaveBeenCalledWith("/stats?year=2022#spending");
    } finally {
      assign.mockRestore();
    }
  });

  it("renders updated zero-order empty state linking to /settings/prices without a redundant switcher", () => {
    const data = sampleStats();
    data.spend!.orders = 0;
    data.spend!.pricedBags = 0;
    data.spend!.total = 0;
    data.spend!.sellers = [];
    data.spend!.roasters = [];
    data.spendYears = [];

    const { container } = render(Stats, { props: { data } });
    const spendSection = container.querySelector("#spending")!;
    expect(spendSection.querySelector("[data-spend-years]")).toBeNull();
    expect(spendSection.querySelector("[data-spend-year]")).toBeNull();
    expect(spendSection.textContent).toContain("No orders in 2026 yet.");
    expect(spendSection.textContent).toContain("one-off order");
    expect(spendSection.textContent).toContain("subscription");
    expect(spendSection.textContent).toContain("add a bag");
    const settingsLink = spendSection.querySelector('a[href="/settings/prices"]');
    expect(settingsLink).not.toBeNull();
  });

  it("keeps the N other donut slice as a button that switches to bars view without navigating", async () => {
    const { container } = render(Stats, { props: { data: sampleStats() } });
    initChartViews();
    const user = userEvent.setup();

    const originsCard = container.querySelector('[data-chart-view="origins"]')!;
    expect(originsCard.getAttribute("data-view")).toBe("donut");

    const otherBtn = screen.getByRole("button", { name: /2 other origins/i });
    await user.click(otherBtn);
    expect(originsCard.getAttribute("data-view")).toBe("bars");
  });

  it("preserves donut focus readout and uses two-tap inspection on touch for SVG donut slices", () => {
    const { container } = render(Stats, { props: { data: sampleStats() } });
    const cleanupDonuts = initDonuts();
    try {
      const roastDonut = container.querySelector('[data-chart-view="roast"] [data-donut]')!;
      const value = roastDonut.querySelector("[data-center-value]")!;
      const label = roastDonut.querySelector("[data-center-label]")!;

      const lightLegendLink = roastDonut.querySelector('ul a[data-slice="light"]')!;
      fireEvent.focusIn(lightLegendLink);
      expect(value.textContent).toBe("45%");
      expect(label.textContent).toBe("Light");
      fireEvent.focusOut(lightLegendLink, { relatedTarget: null });
      expect(label.textContent).toBe("bags");

      // Touch two-tap on SVG slice: first tap prevents navigation and selects; second tap allows navigation.
      const lightSvgLink = roastDonut.querySelector('svg a[data-slice="light"]')!;
      expect(lightSvgLink.getAttribute("href")).toBe("/all?level=light");

      lightSvgLink.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      const firstClick = new MouseEvent("click", { bubbles: true, cancelable: true });
      lightSvgLink.dispatchEvent(firstClick);
      expect(firstClick.defaultPrevented).toBe(true);
      expect(roastDonut.getAttribute("data-active")).toBe("light");

      lightSvgLink.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      const secondClick = new MouseEvent("click", { bubbles: true, cancelable: true });
      lightSvgLink.dispatchEvent(secondClick);
      expect(secondClick.defaultPrevented).toBe(false);
    } finally {
      cleanupDonuts();
    }
  });

  it("renders the Donut note in the card footer below the chart panes so adjacent card headers stay single-row", () => {
    const { container } = render(Stats, { props: { data: sampleStats() } });

    const stateCard = container.querySelector('[data-chart-view="state"]');
    const roastCard = container.querySelector('[data-chart-view="roast"]');

    const stateHeader = stateCard?.firstElementChild;
    expect(stateHeader?.textContent).toContain("Bags on hand");
    expect(stateHeader?.textContent).not.toContain("Not counting 5 empty bags");

    const stateFooter = stateCard?.lastElementChild;
    expect(stateFooter?.textContent?.trim()).toBe("Not counting 5 empty bags");
    expect(stateCard?.querySelector('[data-view-pane="donut"]')).not.toBeNull();
    expect(stateCard?.querySelector('[data-view-pane="bars"]')).not.toBeNull();

    const roastFooter = roastCard?.lastElementChild;
    expect(roastFooter?.textContent?.trim()).toBe("");
  });

  it("shows the Flavors jump link and Unassigned card when only unassigned tasting notes exist", () => {
    const data = sampleStats();
    data.stats.families = [];
    data.stats.unclassifiedNotes = [
      { id: 41, name: "bergamot tea", family: null, bags: 2 },
      { id: 42, name: "white peach", family: null, bags: 1 },
    ];

    const { container } = render(Stats, { props: { data } });

    const flavorsJump = container.querySelector('nav[aria-label="Sections"] a[href="#flavors"]');
    expect(flavorsJump).not.toBeNull();
    expect(flavorsJump?.textContent?.trim()).toBe("Flavors");

    const flavorsSection = container.querySelector("#flavors")!;
    expect(flavorsSection).not.toBeNull();
    expect(flavorsSection.textContent).toContain("2 tasting notes");
    expect(flavorsSection.textContent).not.toContain("Flavor families");
    expect(flavorsSection.textContent).not.toContain("Tasting notes by family");

    const unassignedHeading = flavorsSection.querySelector("h3");
    expect(unassignedHeading?.textContent?.trim()).toBe("Unassigned");
    expect(flavorsSection.querySelector("h4")).toBeNull();

    const assignLink = flavorsSection.querySelector('a[href="/settings/notes"]');
    expect(assignLink).not.toBeNull();
    expect(assignLink?.textContent?.trim()).toBe("Assign in Settings");
    expect(flavorsSection.querySelector('a[href="/all?note=41"]')).not.toBeNull();
    expect(flavorsSection.querySelector('a[href="/all?note=42"]')).not.toBeNull();
  });

  it("hides the Flavors jump link and section when both families and unassigned notes are empty", () => {
    const data = sampleStats();
    data.stats.families = [];
    data.stats.unclassifiedNotes = [];

    const { container } = render(Stats, { props: { data } });

    expect(container.querySelector('nav[aria-label="Sections"] a[href="#flavors"]')).toBeNull();
    expect(container.querySelector("#flavors")).toBeNull();
  });

  it("keeps Flavor families, Tasting notes by family, and h4 Unassigned heading when classified and unassigned notes both exist", () => {
    const { container } = render(Stats, { props: { data: sampleStats() } });

    expect(container.querySelector('nav[aria-label="Sections"] a[href="#flavors"]')).not.toBeNull();
    const flavorsSection = container.querySelector("#flavors")!;
    expect(flavorsSection).not.toBeNull();
    expect(flavorsSection.textContent).toContain("2 tasting notes");
    expect([...flavorsSection.querySelectorAll("h3")].map((h) => h.textContent?.trim())).toEqual([
      "Flavor families",
      "Tasting notes by family",
    ]);
    expect([...flavorsSection.querySelectorAll("h4")].map((h) => h.textContent?.trim())).toEqual([
      "Floral",
      "Unassigned",
    ]);
    expect(flavorsSection.querySelector('a[href="/settings/notes"]')).not.toBeNull();
  });
});

describe("RoasterChart touch two-tap", () => {
  it("previews breakdown on first touch tap and allows navigation on second tap, while mouse clicks navigate directly", () => {
    const bars = [{ id: 7, name: "Hydrangea", total: 8, counts: { sealed: 1, open: 0, frozen: 2, empty: 5 } }];
    render(RoasterChart, { props: { bars } });
    const cleanupChart = initChart();
    try {
      const link = screen.getByRole("link", { name: /Hydrangea: 8 bags/ });
      expect(link.getAttribute("href")).toBe("/all?roaster=7");

      // Touch first tap: selects row and prevents navigation
      link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      const firstTap = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(firstTap);
      expect(firstTap.defaultPrevented).toBe(true);
      expect(link.hasAttribute("data-on")).toBe(true);
      expect(screen.getByRole("status").textContent).toBe("Hydrangea: 8 bags (1 sealed, 2 frozen, 5 empty)");

      // Touch second tap: allows native navigation
      link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      const secondTap = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(secondTap);
      expect(secondTap.defaultPrevented).toBe(false);

      // Tap outside clears selection
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      expect(link.hasAttribute("data-on")).toBe(false);

      // Mouse click navigates on first click without preventing default
      link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      const mouseClick = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(mouseClick);
      expect(mouseClick.defaultPrevented).toBe(false);
    } finally {
      cleanupChart();
    }
  });
});
