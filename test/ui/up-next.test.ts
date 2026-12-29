import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import BagList from "../../src/components/bags/BagList.svelte";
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
  up_next_enabled: true,
  coffee_name_enabled: true,
  price_tracking: false,
  currency: "USD",
  agtron_enabled: false,
  keyboard_shortcuts_enabled: true,
};

describe("UpNext", () => {
  it("renders a sealed bag near the end of peak with an accessible Open bag action", () => {
    const { container } = render(UpNext, { props: { bag: bag() } });

    expect(screen.getByRole("heading", { name: "Up next" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Bukeye" }).getAttribute("href")).toBe("/bags/2");
    expect(screen.getAllByText("Sey / Burundi").length).toBeGreaterThan(0);
    expect(screen.getByText("In peak, 4 days left")).toBeTruthy();
    expect(screen.getByText("36 days rested")).toBeTruthy();

    expect(screen.queryByRole("link", { name: /View all/ })).toBeNull();

    const btn = screen.getByRole("button", { name: "Open bag (Sey Bukeye)" });
    expect(btn.dataset.bagAction).toBe("open");
    expect(btn.classList.contains("btn-quiet")).toBe(false);
    expect(btn.querySelector("[data-action-label]")?.textContent).toContain("Open bag");
    expect(btn.querySelector('[data-icon="scissors"]')).not.toBeNull();
    expect(btn.querySelector("[data-action-busy]")?.textContent).toBe("Saving…");
    expect(container.querySelectorAll("[data-up-next-action]")).toHaveLength(1);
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
    render(UpNext, { props: { bag: bag({ rest: null }) } });

    expect(screen.getByText("Most rested unopened bag")).toBeTruthy();
    expect(screen.getByText("36 days rested")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open bag (Sey Bukeye)" })).toBeTruthy();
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

    expect(screen.getByText("In peak")).toBeTruthy();
    const btn = screen.getByRole("button", { name: "Thaw (Sey Las Flores Sidra)" });
    expect(btn.dataset.bagAction).toBe("thaw");
    expect(btn.querySelector('[data-icon="box-arrow-up"]')).not.toBeNull();
  });

  it("shows a quiet Open bag anyway action when still resting", () => {
    render(UpNext, {
      props: {
        bag: bag({
          name: "Huye Mountain",
          days_rested: 9,
          rest: rest("resting", 5),
        }),
      },
    });

    expect(screen.getByText("Nothing ready yet, ready in 5 days")).toBeTruthy();
    const quietBtn = screen.getByRole("button", { name: "Open bag anyway (Sey Huye Mountain)" });
    expect(quietBtn.classList.contains("btn-quiet")).toBe(true);
    expect(quietBtn.dataset.bagAction).toBe("open");
  });

  it("shows a quiet Thaw anyway action for frozen resting bags", () => {
    render(UpNext, {
      props: {
        bag: bag({
          name: "Frozen Pink Bourbon",
          state: "frozen",
          days_rested: 8,
          rest: rest("resting", 6),
        }),
      },
    });

    expect(screen.getByText("Resting")).toBeTruthy();
    const quietBtn = screen.getByRole("button", { name: "Thaw anyway (Sey Frozen Pink Bourbon)" });
    expect(quietBtn.classList.contains("btn-quiet")).toBe(true);
    expect(quietBtn.dataset.bagAction).toBe("thaw");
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

  it.each([
    ["peak (>7d)", bag({ rest: rest("peak", 10) }), "In peak window"],
    ["ready", bag({ rest: rest("ready", 5) }), "Ready, peak in 5 days"],
    ["resting", bag({ rest: rest("resting", 5) }), "Nothing ready yet, ready in 5 days"],
    ["frozen", bag({ state: "frozen", rest: rest("peak", 12) }), "In peak"],
    ["rest windows off", bag({ rest: null }), "Most rested unopened bag"],
  ])("keeps the readiness reason visible on mobile for %s picks", (_label, sample, expectedText) => {
    render(UpNext, { props: { bag: sample } });
    const reason = screen.getByText(expectedText).parentElement;
    expect(reason?.classList.contains("max-sm:hidden")).toBe(false);
  });
});

describe("BagList Up next label", () => {
  const first = bag({ id: 2, name: "Bukeye", roaster: { id: 1, name: "Sey" }, origin: { id: 1, name: "Burundi" } });
  const second = bag({
    id: 3,
    name: "Las Flores Sidra",
    roaster: { id: 2, name: "Hydrangea" },
    origin: { id: 2, name: "Colombia" },
  });

  it.each([true, false])(
    "renders an inline accent Up next label for the matching bag when coffeeName=%s",
    (coffeeName) => {
      const { container } = render(BagList, {
        props: { bags: [first, second], coffeeName, upNextId: 3 },
      });
      const rows = [...container.querySelectorAll("tr[data-bag-row]")];
      expect(rows[0]?.querySelector("[data-name-cell] a + span")).toBeNull();
      const label = rows[1]?.querySelector("[data-name-cell] a + span");
      expect(label?.textContent?.trim()).toBe("Up next");
      expect(label?.classList.contains("text-accent")).toBe(true);
    },
  );

  it("renders no Up next label when upNextId is omitted", () => {
    const { container } = render(BagList, { props: { bags: [first, second] } });
    expect(container.querySelector("[data-name-cell] a + span")).toBeNull();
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

  it.each(["", "?view=sealed", "?view=frozen"])("shows UpNext on All, Sealed, and Frozen tabs (%s)", (search) => {
    const { container } = render(Queue, { props: { data: queueData, search } });
    expect(container.querySelectorAll("section[data-up-next]")).toHaveLength(1);
  });

  it("hides UpNext and omits the Up next list label on the Open tab", () => {
    const { container } = render(Queue, { props: { data: queueData, search: "?view=open" } });
    expect(container.querySelectorAll("section[data-up-next]")).toHaveLength(0);
    expect(container.querySelector("[data-name-cell] a + span")).toBeNull();
  });

  it("hides UpNext when up_next_enabled is false", () => {
    const { container } = render(Queue, {
      props: { data: { ...queueData, settings: { ...settings, up_next_enabled: false } }, search: "" },
    });
    expect(container.querySelectorAll("section[data-up-next]")).toHaveLength(0);
    expect(container.querySelector("[data-name-cell] a + span")).toBeNull();
  });

  it("renders a single UpNext band with no per-page Rest windows switch and labels the picked bag in the list", () => {
    const { container } = render(Queue, { props: { data: queueData, search: "" } });
    const bands = container.querySelectorAll<HTMLElement>("section[data-up-next]");
    expect(bands).toHaveLength(1);
    expect(bands[0]?.dataset.upNextName).toBe("Peak Sealed");
    expect(container.querySelector("[data-rest-toggle]")).toBeNull();
    const rows = [...container.querySelectorAll("tr[data-bag-row]")];
    const pickedRow = rows.find(
      (row) => row.querySelector("[data-name-cell] a")?.textContent?.trim() === "Peak Sealed",
    );
    const label = pickedRow?.querySelector("[data-name-cell] a + span");
    expect(label?.textContent?.trim()).toBe("Up next");
    expect(label?.classList.contains("text-accent")).toBe(true);
    const otherRow = rows.find(
      (row) => row.querySelector("[data-name-cell] a")?.textContent?.trim() === "Morning Open",
    );
    expect(otherRow?.querySelector("[data-name-cell] a + span")).toBeNull();
  });
});
