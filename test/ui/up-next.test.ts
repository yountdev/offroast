import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import UpNext from "../../src/components/bags/UpNext.svelte";
import Queue from "../../src/views/Queue.svelte";
import type { Bag } from "../../src/lib/db/bags";
import type { Settings } from "../../src/lib/db/stats";
import type { RestStatus } from "../../src/shared/rest-window";

afterEach(cleanup);

const baseWindow = { ready: 14, peak_start: 21, peak_end: 40, source: "level" as const };

const rest = (stage: RestStatus["stage"], days_to_next: number | null): RestStatus => ({
  stage,
  days_to_next,
  window: baseWindow,
  alert: null,
  agtronAdjustment: null,
  decafAdjustment: false,
});

const bag = (over: Partial<Bag> = {}): Bag => ({
  id: 2,
  name: "Bukeye",
  state: "sealed",
  caffeine: "regular",
  decaf_method: null,
  low_caf_reason: null,
  product_url: null,
  image_key: null,
  region: null,
  producer: null,
  farm: null,
  roaster: { id: 1, name: "Sey" },
  origin: { id: 1, name: "Burundi" },
  amount_g: 250,
  roast_date: "2026-11-13",
  processing: [],
  varietals: [],
  tasting_notes: [],
  freezes: [],
  days_frozen: 0,
  days_rested: 36,
  opened_on: null,
  emptied_on: null,
  rest_at_open: null,
  days_open: null,
  notion_page_id: null,
  order_id: null,
  item_cents: null,
  created_at: "2026-11-14 09:00:00",
  updated_at: "2026-11-14 09:00:00",
  roast_level: "ultralight",
  agtron: null,
  rest_days: null,
  roaster_rest_days: null,
  rest: rest("peak", 4),
  ...over,
});

const settings: Settings = {
  weekly_grams: 200,
  other_threshold: 2,
  show_roast_level: false,
  rewind_dismissed: 0,
  rewind_enabled: false,
  price_tracking: false,
  agtron_enabled: false,
};

describe("UpNext", () => {
  it("renders a sealed bag near the end of peak with an accessible Open bag action", () => {
    const { container } = render(UpNext, { props: { bag: bag(), readyCount: 3 } });

    expect(screen.getByRole("heading", { name: "Up next" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Bukeye" }).getAttribute("href")).toBe("/bags/2");
    expect(screen.getByText("Sey / Burundi")).toBeTruthy();
    expect(screen.getByText("In peak, 4 days left")).toBeTruthy();
    expect(screen.getByText("36 days rested")).toBeTruthy();

    const whyBtn = screen.getByRole("button", { name: "Why? (how Up next picks this bag)" });
    expect(whyBtn.getAttribute("popovertarget")).toBe("up-next-why");
    expect(screen.getByRole("link", { name: "Queue help" }).getAttribute("href")).toBe("/help/queue");
    expect(screen.getByRole("link", { name: "View all 3 ready" }).getAttribute("href")).toBe("/?view=sealed");

    const btn = screen.getByRole("button", { name: "Open bag (Bukeye)" });
    expect(btn.dataset.bagAction).toBe("open");
    expect(btn.classList.contains("btn-quiet")).toBe(false);
    expect(btn.querySelector("[data-action-label]")?.textContent).toContain("Open bag");
    expect(btn.querySelector(".icon-\\[ph--scissors-bold\\]")).not.toBeNull();
    expect(btn.querySelector("[data-action-busy]")?.textContent).toBe("Saving…");
    expect(container.querySelector("[data-rest-content]")).not.toBeNull();
  });

  it("renders the peak 7-day boundary without jumping to weeks", () => {
    render(UpNext, { props: { bag: bag({ rest: rest("peak", 7) }) } });
    expect(screen.getByText("In peak, 7 days left")).toBeTruthy();

    cleanup();
    render(UpNext, { props: { bag: bag({ rest: rest("peak", 8) }) } });
    expect(screen.getByText("In peak window")).toBeTruthy();
  });

  it("marks fading bags with danger styling", () => {
    render(UpNext, { props: { bag: bag({ rest: rest("fading", null) }) } });
    const reason = screen.getByText("Past peak, drink soon").parentElement;
    expect(reason?.classList.contains("text-danger")).toBe(true);
  });

  it("renders ready bags with days_to_next", () => {
    render(UpNext, { props: { bag: bag({ rest: rest("ready", 5) }) } });
    expect(screen.getByText("Ready, peak in 5 days")).toBeTruthy();

    cleanup();
    render(UpNext, { props: { bag: bag({ rest: rest("ready", 14) }) } });
    expect(screen.getByText("Ready, peak in about 2 weeks")).toBeTruthy();
  });

  it("renders the default fallback cleanly when rest windows are disabled", () => {
    const { container } = render(UpNext, { props: { bag: bag({ rest: null }) } });

    expect(screen.getByText("Most rested unopened bag")).toBeTruthy();
    expect(screen.getByText("36 days rested")).toBeTruthy();
    expect(container.querySelector("[data-rest-slot]")).toBeNull();
    expect(container.querySelector("[data-rest-content]")).toBeNull();
    expect(screen.getByRole("link", { name: "Rest settings" }).getAttribute("href")).toBe("/settings/rest");
    expect(screen.getByRole("button", { name: "Open bag (Bukeye)" })).toBeTruthy();
  });

  it("uses Thaw with box-arrow-up for frozen bags", () => {
    render(UpNext, {
      props: {
        bag: bag({
          id: 7,
          name: "Las Flores Sidra",
          state: "frozen",
          days_rested: 60,
          rest: rest("peak", 12),
        }),
      },
    });

    expect(screen.getByText("Frozen, in peak")).toBeTruthy();
    const btn = screen.getByRole("button", { name: "Thaw (Las Flores Sidra)" });
    expect(btn.dataset.bagAction).toBe("thaw-seal");
    expect(btn.querySelector(".icon-\\[ph--box-arrow-up-bold\\]")).not.toBeNull();
  });

  it("shows a quiet Open bag anyway action when still resting, plus a primary fallback", () => {
    const { container } = render(UpNext, {
      props: {
        bag: bag({
          name: "Huye Mountain",
          days_rested: 9,
          rest: rest("resting", 5),
        }),
      },
    });

    expect(screen.getByText("Nothing ready yet, ready in 5 days")).toBeTruthy();
    const quietBtn = container.querySelector<HTMLButtonElement>("button[data-rest-slot]");
    const fallbackBtn = container.querySelector<HTMLButtonElement>("button[data-rest-fallback]");
    expect(quietBtn?.classList.contains("btn-quiet")).toBe(true);
    expect(quietBtn?.querySelector("[data-action-label]")?.textContent).toContain("Open bag anyway (Huye Mountain)");
    expect(fallbackBtn?.classList.contains("btn-quiet")).toBe(false);
    expect(fallbackBtn?.querySelector("[data-action-label]")?.textContent).toContain("Open bag (Huye Mountain)");
  });

  it("shows a quiet Thaw anyway action for frozen resting bags", () => {
    const { container } = render(UpNext, {
      props: {
        bag: bag({
          name: "Frozen Pink Bourbon",
          state: "frozen",
          days_rested: 8,
          rest: rest("resting", 6),
        }),
      },
    });

    expect(screen.getByText("Frozen, resting")).toBeTruthy();
    const quietBtn = container.querySelector<HTMLButtonElement>("button[data-rest-slot]");
    const fallbackBtn = container.querySelector<HTMLButtonElement>("button[data-rest-fallback]");
    expect(quietBtn?.classList.contains("btn-quiet")).toBe(true);
    expect(quietBtn?.dataset.bagAction).toBe("thaw-seal");
    expect(quietBtn?.querySelector("[data-action-label]")?.textContent).toContain("Thaw anyway (Frozen Pink Bourbon)");
    expect(fallbackBtn?.classList.contains("btn-quiet")).toBe(false);
    expect(fallbackBtn?.dataset.bagAction).toBe("thaw-seal");
    expect(fallbackBtn?.querySelector("[data-action-label]")?.textContent).toContain("Thaw (Frozen Pink Bourbon)");
  });

  it("shows CaffeineChip for decaf and low-caf bags", () => {
    render(UpNext, {
      props: {
        bag: bag({
          name: "El Paraíso Decaf",
          caffeine: "decaf",
          decaf_method: "EA",
        }),
      },
    });

    expect(screen.getAllByText("Decaf").length).toBeGreaterThan(0);
    expect(screen.getAllByTitle("Decaf / EA").length).toBeGreaterThan(0);
  });

  it("includes freeze-adjusted tooltip for previously-frozen sealed bags", () => {
    render(UpNext, {
      props: {
        bag: bag({
          state: "sealed",
          days_frozen: 14,
          days_rested: 36,
        }),
      },
    });

    expect(screen.getByTitle("Days since roast minus 14 days frozen")).toBeTruthy();
  });

  it("handles bags without a roast date", () => {
    render(UpNext, {
      props: { bag: bag({ days_rested: null, roast_date: null, rest: null }) },
    });

    expect(screen.getByText("From your unopened bags")).toBeTruthy();
    expect(screen.queryByText(/days rested/)).toBeNull();
  });

  it("renders fallback slot without rest metadata", () => {
    const { container } = render(UpNext, {
      props: { bag: bag({ id: 9, name: "Old Frozen", state: "frozen", days_rested: 90 }), slot: "fallback" },
    });

    const section = container.querySelector("section[data-rest-fallback]");
    expect(section).not.toBeNull();
    expect(section?.hasAttribute("data-rest-content")).toBe(false);
    expect(screen.getByText("Most rested unopened bag")).toBeTruthy();
  });

  it("omits unreachable fallback nodes inside slot='rest' and avoids aria-haspopup='dialog'", () => {
    const { container } = render(UpNext, {
      props: {
        bag: bag({ name: "Resting Sealed", days_rested: 8, rest: rest("resting", 6) }),
        slot: "rest",
      },
    });

    expect(container.querySelector("[data-rest-fallback]")).toBeNull();
    expect(container.querySelectorAll("[data-up-next-action]")).toHaveLength(1);
    const whyBtn = screen.getByRole("button", { name: "Why? (how Up next picks this bag)" });
    expect(whyBtn.hasAttribute("aria-haspopup")).toBe(false);
  });
});

describe("Queue UpNext integration", () => {
  const openBag = bag({ id: 1, name: "Morning Open", state: "open", days_rested: 20, rest: rest("ready", 2) });
  const peakSealed = bag({ id: 2, name: "Peak Sealed", state: "sealed", days_rested: 25, rest: rest("peak", 3) });
  const olderFrozen = bag({ id: 3, name: "Older Frozen", state: "frozen", days_rested: 60, rest: rest("peak", 12) });

  const queueData = {
    onHand: [openBag, peakSealed, olderFrozen],
    grams: 750,
    weeks: 3.75,
    settings,
  };

  it("hides UpNext on the Open tab", () => {
    const { container } = render(Queue, { props: { data: queueData, search: "?view=open" } });
    expect(container.querySelector("[data-up-next]")).toBeNull();
  });

  it("renders dual UpNext bands when readiness pick differs from most rested bag", () => {
    const { container } = render(Queue, { props: { data: queueData, search: "" } });
    const restBand = container.querySelector<HTMLElement>("section[data-up-next][data-rest-slot]");
    const fallbackBand = container.querySelector<HTMLElement>("section[data-up-next][data-rest-fallback]");
    expect(restBand?.dataset.upNextName).toBe("Peak Sealed");
    expect(fallbackBand?.dataset.upNextName).toBe("Older Frozen");
    expect(container.querySelector("td .chip-plain")).toBeNull();
    // Only 1 sealed bag is ready (frozen bags are excluded from the Sealed link count).
    expect(screen.queryByRole("link", { name: /View all \d+ ready/ })).toBeNull();
  });

  it("counts only sealed ready bags and hides the link on the Sealed view", () => {
    const secondReadySealed = bag({ id: 4, name: "Ready Sealed", state: "sealed", days_rested: 16, rest: rest("ready", 5) });
    const data = { ...queueData, onHand: [openBag, peakSealed, secondReadySealed, olderFrozen] };

    render(Queue, { props: { data, search: "" } });
    expect(screen.getByRole("link", { name: "View all 2 ready" }).getAttribute("href")).toBe("/?view=sealed");

    cleanup();
    render(Queue, { props: { data, search: "?view=sealed" } });
    expect(screen.queryByRole("link", { name: /View all \d+ ready/ })).toBeNull();
  });
});
