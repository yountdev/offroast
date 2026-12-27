import { cleanup, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import RestBar from "../../src/components/bags/RestBar.svelte";
import RestRuler from "../../src/components/bags/RestRuler.svelte";
import RestTimeline from "../../src/components/bags/RestTimeline.svelte";
import type { Bag } from "../../src/lib/db/bags";
import { type RulerView, rulerView } from "../../src/lib/rest-ui";
import type { RestStatus } from "../../src/shared/rest-window";

afterEach(cleanup);

const baseWindow: RestStatus["window"] = {
  ready: 7,
  peak_start: 14,
  peak_end: 35,
  source: "level",
};

const makeStatus = (over: Partial<RestStatus> = {}): RestStatus => ({
  stage: "peak",
  days_to_next: 15,
  alert: null,
  window: baseWindow,
  agtronAdjustment: null,
  decafAdjustment: false,
  ...over,
});

const makeBag = (over: Partial<Bag> = {}): Bag => ({
  id: 1,
  name: "Benti Nenka",
  state: "open",
  caffeine: "regular",
  decaf_method: null,
  low_caf_reason: null,
  product_url: null,
  image_key: null,
  region: null,
  producer: null,
  farm: null,
  roaster: { id: 1, name: "Sey" },
  origin: { id: 1, name: "Ethiopia" },
  amount_g: 250,
  roast_date: "2026-11-01",
  processing: [],
  varietals: [],
  tasting_notes: [],
  freezes: [],
  days_frozen: 0,
  days_rested: 20,
  opened_on: "2026-11-15",
  emptied_on: null,
  rest_at_open: 14,
  days_open: 6,
  order_id: null,
  item_cents: null,
  created_at: "2026-11-02 09:00:00",
  updated_at: "2026-11-02 09:00:00",
  roast_level: "light",
  agtron: null,
  rest_days: null,
  roaster_rest_days: null,
  rest: makeStatus(),
  ...over,
});

function requireView(bag: Bag): RulerView {
  const view = rulerView(bag);
  if (!view) throw new Error("Expected rulerView to return a view");
  return view;
}

describe("RestBar", () => {
  it("renders compact sizing classes and accessible image attributes when label is provided", () => {
    const bag = makeBag();
    const view = requireView(bag);
    const { container } = render(RestBar, {
      props: { view, daysRested: bag.days_rested, size: "compact", label: view.label },
    });

    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains("relative")).toBe(true);
    expect(root.classList.contains("h-1.5")).toBe(true);
    expect(root.classList.contains("h-2")).toBe(false);
    expect(root.getAttribute("role")).toBe("img");
    expect(root.getAttribute("aria-label")).toBe(view.label);
    expect(root.getAttribute("aria-hidden")).toBeNull();

    const needle = root.children[1] as HTMLElement;
    expect(needle.classList.contains("-inset-y-[2px]")).toBe(true);
    expect(needle.classList.contains("w-0.5")).toBe(true);
    expect(needle.classList.contains("bg-ink")).toBe(true);
    expect(needle.style.left).toBe(`calc(${view.pct(20)}% - 1px)`);
  });

  it("renders expanded sizing classes, custom class, and aria-hidden when label is omitted", () => {
    const bag = makeBag();
    const view = requireView(bag);
    const { container } = render(RestBar, {
      props: { view, daysRested: bag.days_rested, size: "expanded", class: "mt-1" },
    });

    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains("relative")).toBe(true);
    expect(root.classList.contains("h-2")).toBe(true);
    expect(root.classList.contains("mt-1")).toBe(true);
    expect(root.getAttribute("aria-hidden")).toBe("true");
    expect(root.getAttribute("role")).toBeNull();
    expect(root.getAttribute("aria-label")).toBeNull();

    const needle = root.children[1] as HTMLElement;
    expect(needle.classList.contains("-inset-y-1")).toBe(true);
  });

  it("renders the fading overlay only when view.fading is true", () => {
    const peakBag = makeBag({ rest: makeStatus({ stage: "peak" }) });
    const peakView = requireView(peakBag);
    const peakRender = render(RestBar, {
      props: { view: peakView, daysRested: peakBag.days_rested, size: "compact" },
    });
    expect(peakRender.container.querySelector(".bg-danger\\/25")).toBeNull();
    cleanup();

    const fadingBag = makeBag({ days_rested: 42, rest: makeStatus({ stage: "fading", days_to_next: null }) });
    const fadingView = requireView(fadingBag);
    const fadingRender = render(RestBar, {
      props: { view: fadingView, daysRested: fadingBag.days_rested, size: "compact" },
    });
    const overlay = fadingRender.container.querySelector(".bg-danger\\/25") as HTMLElement | null;
    expect(overlay).not.toBeNull();
    expect(overlay?.style.left).toBe(`${fadingView.peakEndLeft}%`);
  });

  it("renders paused needle styling for frozen bags and active styling otherwise", () => {
    const frozenBag = makeBag({ state: "frozen", days_rested: 18 });
    const frozenView = requireView(frozenBag);
    const { container } = render(RestBar, {
      props: { view: frozenView, daysRested: frozenBag.days_rested, size: "compact" },
    });

    const root = container.firstElementChild as HTMLElement;
    const needle = root.children[1] as HTMLElement;
    expect(needle.classList.contains("w-1")).toBe(true);
    expect(needle.classList.contains("border")).toBe(true);
    expect(needle.classList.contains("border-muted")).toBe(true);
    expect(needle.classList.contains("bg-surface")).toBe(true);
    expect(needle.classList.contains("bg-ink")).toBe(false);
    expect(needle.style.left).toBe(`calc(${frozenView.pct(18)}% - 2px)`);
  });

  it("handles null and zero daysRested without producing NaN in needle positioning", () => {
    const bag = makeBag({ days_rested: 0 });
    const view = requireView(bag);
    const { container } = render(RestBar, {
      props: { view, daysRested: null, size: "compact" },
    });

    const needle = container.firstElementChild?.children[1] as HTMLElement;
    const left = needle.style.left;
    expect(left).not.toContain("NaN");
    expect(left).toBe(`calc(${view.pct(0)}% - 1px)`);
  });
});

describe("RestRuler and RestTimeline integration", () => {
  it("renders nothing when rulerView returns null", () => {
    const emptyBag = makeBag({ rest: null });
    const ruler = render(RestRuler, { props: { bag: emptyBag } });
    expect(ruler.container.querySelector("[data-rest-ruler]")).toBeNull();
    expect(ruler.container.innerHTML.replace(/<!--[\s\S]*?-->/g, "").trim()).toBe("");
    cleanup();

    const timeline = render(RestTimeline, { props: { bag: emptyBag } });
    expect(timeline.container.querySelector("[data-rest-timeline]")).toBeNull();
    expect(timeline.container.innerHTML.replace(/<!--[\s\S]*?-->/g, "").trim()).toBe("");
  });

  it("preserves data-rest-ruler and compact RestBar in RestRuler", () => {
    const bag = makeBag();
    const { container } = render(RestRuler, { props: { bag } });
    const wrapper = container.querySelector("[data-rest-ruler]");
    expect(wrapper).not.toBeNull();
    const bar = wrapper?.querySelector('[role="img"]');
    expect(bar).not.toBeNull();
    expect(bar?.classList.contains("h-1.5")).toBe(true);
  });

  it("preserves data-rest-timeline and expanded RestBar in RestTimeline", () => {
    const bag = makeBag();
    const { container } = render(RestTimeline, { props: { bag } });
    const wrapper = container.querySelector("[data-rest-timeline]");
    expect(wrapper).not.toBeNull();
    const bar = wrapper?.querySelector('[aria-hidden="true"].h-2');
    expect(bar).not.toBeNull();
    expect(bar?.classList.contains("mt-1")).toBe(true);
  });
});
