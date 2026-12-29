import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import StatBarCard from "../../src/components/StatBarCard.svelte";
import { initChartViews } from "../../src/scripts/chart-view";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("StatBarCard.svelte", () => {
  it("renders the empty state without ViewToggle, DonutChart, or note", () => {
    const { container } = render(StatBarCard, {
      props: {
        title: "Origins",
        unit: ["origin", "origins"],
        items: [],
        donut: "origins",
        note: "Bags with an origin recorded.",
      },
    });

    expect(screen.getByRole("heading", { name: "Origins" })).toBeTruthy();
    expect(screen.getByText("0 origins")).toBeTruthy();
    expect(screen.getByText("No data yet.")).toBeTruthy();
    expect(container.querySelector("[data-donut]")).toBeNull();
    expect(container.querySelector("[data-view-btn]")).toBeNull();
    expect(screen.queryByText("Bags with an origin recorded.")).toBeNull();
  });

  it("renders linked and unlinked bar rows, note, and collapsible overflow beyond limit", () => {
    const items = [
      { id: 1, name: "Ethiopia", bags: 10, href: "/all?origin=1" },
      { name: "Kenya", bags: 9 },
      { name: "Guatemala", bags: 8 },
      { name: "Costa Rica", bags: 7 },
      { name: "Burundi", bags: 6 },
      { name: "Rwanda", bags: 5 },
      { name: "Peru", bags: 5 },
      { name: "Brazil", bags: 4 },
      { name: "Colombia", bags: 4 },
      { name: "Panama", bags: 2 },
    ];

    const { container } = render(StatBarCard, {
      props: {
        title: "Origins",
        unit: ["origin", "origins"],
        items,
        note: "Top countries this year.",
      },
    });

    expect(screen.getByText("10 origins")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Ethiopia/ }).getAttribute("href")).toBe("/all?origin=1");
    expect(screen.getByText("Kenya")).toBeTruthy();
    expect(screen.getByText("Top countries this year.")).toBeTruthy();

    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    expect(screen.getByText("Show 2 more")).toBeTruthy();
    expect(screen.getByText("Colombia")).toBeTruthy();
    expect(screen.getByText("Panama")).toBeTruthy();
  });

  it("groups items beyond top 5 into an Other slice in donut mode and toggles views with initChartViews()", async () => {
    const items = Array.from({ length: 8 }, (_, i) => ({
      id: i + 1,
      name: `Roaster ${i + 1}`,
      bags: 10 - i,
      href: `/all?roaster=${i + 1}`,
    }));

    const { container } = render(StatBarCard, {
      props: {
        title: "Roasters",
        unit: ["roaster", "roasters"],
        items,
        donut: "roasters",
        bagTotal: 45,
      },
    });

    initChartViews();
    const user = userEvent.setup();

    const section = container.querySelector<HTMLElement>("[data-chart-view='roasters']")!;
    expect(section.dataset.view).toBe("donut");
    expect(container.querySelector("[data-center-value]")?.textContent).toBe("45");

    // 8 items > TOP + 1 (6), so top 5 + "3 other roasters" button slice
    const otherButton = screen.getByRole("button", { name: /3 other roasters/ });
    expect(otherButton.getAttribute("data-view-set")).toBe("bars");

    // Clicking the "other" slice switches the card to bars view and persists to localStorage
    await user.click(otherButton);
    expect(section.dataset.view).toBe("bars");
    expect(localStorage.getItem("offroast:stats-view:roasters")).toBe("bars");

    // Switching back to donut clears localStorage entry
    const donutBtn = container.querySelector<HTMLButtonElement>('[data-view-btn="donut"]')!;
    await user.click(donutBtn);
    expect(section.dataset.view).toBe("donut");
    expect(localStorage.getItem("offroast:stats-view:roasters")).toBeNull();
  });
});
