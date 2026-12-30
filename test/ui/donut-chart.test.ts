import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import DonutChart from "../../src/components/DonutChart.svelte";
import ViewToggle from "../../src/components/ViewToggle.svelte";
import { initDonuts } from "../../src/scripts/chart-view";

interface Slice {
  key: string;
  label: string;
  count: number;
  color: string;
  href?: string;
  showsBars?: boolean;
}

afterEach(() => {
  cleanup();
});

describe("DonutChart.svelte", () => {
  it("renders a full ring for a single slice, filters out zero-count slices, and uses singular unit", () => {
    const slices: Slice[] = [
      { key: "ethiopia", label: "Ethiopia", count: 1, color: "#c05621", href: "/all?origin=1" },
      { key: "empty", label: "Empty", count: 0, color: "#999999" },
    ];

    const { container } = render(DonutChart, {
      props: { title: "Origins", slices, unit: ["bag", "bags"] },
    });

    const centerVal = container.querySelector("[data-center-value]");
    const centerLabel = container.querySelector("[data-center-label]");
    expect(centerVal?.textContent).toBe("1");
    expect(centerLabel?.textContent).toBe("bag");

    expect(screen.getByRole("link", { name: /Ethiopia/ }).getAttribute("href")).toBe("/all?origin=1");
    expect(screen.queryByText("Empty")).toBeNull();
    // Single slice renders a ring without a separate hit path
    expect(container.querySelectorAll("svg [data-slice]")).toHaveLength(1);
    expect(container.querySelector("svg [data-hit]")).toBeNull();
  });

  it("renders multi-slice arcs, respects centerTotal override, and distinguishes link, button, and static legend rows", () => {
    const slices: Slice[] = [
      { key: "washed", label: "Washed", count: 95, color: "#c05621", href: "/all?process=washed" },
      { key: "natural", label: "Natural", count: 1, color: "#dd6b20" },
      { key: "other", label: "2 other processes", count: 4, color: "#a0aec0", showsBars: true },
    ];

    const { container } = render(DonutChart, {
      props: { title: "Process", slices, centerTotal: 80 },
    });

    expect(container.querySelector("[data-center-value]")?.textContent).toBe("80");
    expect(container.querySelector("[data-center-label]")?.textContent).toBe("bags");

    // Multi-slice arcs include transparent hit paths for hover stability
    expect(container.querySelectorAll("svg [data-hit]")).toHaveLength(3);

    // Legend row types: link (href), button (showsBars), static div (neither)
    expect(screen.getByRole("link", { name: /Washed/ }).getAttribute("href")).toBe("/all?process=washed");
    const otherBtn = screen.getByRole("button", { name: /2 other processes/ });
    expect(otherBtn.getAttribute("data-view-set")).toBe("bars");
    expect(container.querySelector('ul div[data-slice="natural"]')).not.toBeNull();
  });

  it("updates center value/label and highlights matching slice on hover and focus via initDonuts()", async () => {
    const slices: Slice[] = [
      { key: "kenya", label: "Kenya", count: 3, color: "#c05621", href: "/all?origin=1" },
      { key: "colombia", label: "Colombia", count: 1, color: "#dd6b20", href: "/all?origin=2" },
    ];

    const { container } = render(DonutChart, {
      props: { title: "Origins", slices },
    });
    const dispose = initDonuts();
    try {
      const donut = container.querySelector<HTMLElement>("[data-donut]")!;
      const centerVal = container.querySelector<HTMLElement>("[data-center-value]")!;
      const centerLabel = container.querySelector<HTMLElement>("[data-center-label]")!;
      const kenyaLink = screen.getByRole("link", { name: /Kenya/ });

      // Focusin on legend row highlights slice and shows percentage
      await fireEvent.focusIn(kenyaLink);
      expect(donut.dataset.active).toBe("kenya");
      expect(centerVal.textContent).toBe("75%");
      expect(centerLabel.textContent).toBe("Kenya");
      expect(kenyaLink.hasAttribute("data-on")).toBe(true);

      // Focusout outside donut resets to default total
      await fireEvent.focusOut(kenyaLink, { relatedTarget: document.body });
      expect(donut.dataset.active).toBeUndefined();
      expect(centerVal.textContent).toBe("4");
      expect(centerLabel.textContent).toBe("bags");
      expect(kenyaLink.hasAttribute("data-on")).toBe(false);

      // Mouse pointerover on SVG slice highlights and pointerleave resets
      const colombiaArc = container.querySelector<SVGElement>('svg [data-slice="colombia"]')!;
      const over = new MouseEvent("pointerover", { bubbles: true });
      Object.defineProperty(over, "pointerType", { value: "mouse" });
      colombiaArc.dispatchEvent(over);
      expect(centerVal.textContent).toBe("25%");
      expect(centerLabel.textContent).toBe("Colombia");

      const leave = new MouseEvent("pointerleave", { bubbles: false });
      Object.defineProperty(leave, "pointerType", { value: "mouse" });
      donut.dispatchEvent(leave);
      expect(centerVal.textContent).toBe("4");
      expect(centerLabel.textContent).toBe("bags");
    } finally {
      dispose();
    }
  });
});

describe("ViewToggle.svelte", () => {
  it("uses 44px coarse-pointer touch targets while keeping fine-pointer sizing", () => {
    render(ViewToggle, { props: { title: "Origins" } });

    const donutBtn = screen.getByRole("button", { name: "Donut" });
    const barsBtn = screen.getByRole("button", { name: "Bars" });

    for (const btn of [donutBtn, barsBtn]) {
      expect(btn.classList.contains("size-7")).toBe(true);
      expect(btn.classList.contains("pointer-coarse:size-11")).toBe(true);
      expect(btn.classList.contains("pointer-coarse:size-10")).toBe(false);
    }
  });
});
