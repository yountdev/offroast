import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import UpNext from "../../src/components/bags/UpNext.svelte";
import type { Bag } from "../../src/lib/db/bags";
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

describe("UpNext", () => {
  it("renders a sealed bag near the end of peak with an Open bag action", () => {
    render(UpNext, { props: { bag: bag() } });

    expect(screen.getByRole("heading", { name: "Up next" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Bukeye" }).getAttribute("href")).toBe("/bags/2");
    expect(screen.getByText("Sey / Burundi")).toBeTruthy();
    expect(screen.getByText("In peak, 4 days left")).toBeTruthy();
    expect(screen.getByText("36 days rested")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Why this bag is up next" }).getAttribute("href")).toBe("/help/queue");

    const btn = screen.getByRole("button", { name: "Open Bukeye" });
    expect(btn.textContent).toBe("Open bag");
    expect(btn.dataset.bagAction).toBe("open");
    expect(btn.classList.contains("btn-quiet")).toBe(false);
  });

  it("renders the default fallback cleanly when rest windows are disabled", () => {
    const { container } = render(UpNext, { props: { bag: bag({ rest: null }) } });

    expect(screen.getByText("Most rested sealed or frozen bag")).toBeTruthy();
    expect(screen.getByText("36 days rested")).toBeTruthy();
    expect(container.querySelector("[data-rest-slot]")).toBeNull();
    expect(screen.getByRole("button", { name: "Open Bukeye" }).textContent).toBe("Open bag");
  });

  it("uses Thaw & open for frozen bags", () => {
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

    expect(screen.getByText("Frozen in its peak window")).toBeTruthy();
    const btn = screen.getByRole("button", { name: "Thaw and open Las Flores Sidra" });
    expect(btn.textContent).toBe("Thaw & open");
    expect(btn.dataset.bagAction).toBe("thaw-open");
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
    expect(quietBtn?.textContent).toBe("Open bag anyway");
    expect(quietBtn?.classList.contains("btn-quiet")).toBe(true);
    expect(fallbackBtn?.textContent).toBe("Open bag");
    expect(fallbackBtn?.classList.contains("btn-quiet")).toBe(false);
  });

  it("handles bags without a roast date", () => {
    render(UpNext, {
      props: { bag: bag({ days_rested: null, roast_date: null, rest: null }) },
    });

    expect(screen.getByText("From your sealed and frozen bags")).toBeTruthy();
    expect(screen.queryByText(/days rested/)).toBeNull();
  });
});
