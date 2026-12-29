import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import type { Bag } from "../../src/lib/db/bags";
import type { Settings } from "../../src/lib/db/stats";
import Detail from "../../src/views/Detail.svelte";
import Queue from "../../src/views/Queue.svelte";

afterEach(cleanup);

const makeBag = (over: Partial<Bag> = {}): Bag => ({
  id: 1,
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
  days_rested: 20,
  opened_on: null,
  emptied_on: null,
  rest_at_open: null,
  days_open: null,
  order_id: null,
  item_cents: null,
  created_at: "2026-11-14 09:00:00",
  updated_at: "2026-11-14 09:00:00",
  roast_level: "light",
  agtron: null,
  rest_days: null,
  roaster_rest_days: null,
  rest: null,
  ...over,
});

const settings: Settings = {
  weekly_grams: 250,
  other_threshold: 2,
  show_roast_level: true,
  rewind_dismissed: 0,
  rewind_enabled: false,
  up_next_enabled: true,
  coffee_name_enabled: true,
  price_tracking: false,
  currency: "USD",
  agtron_enabled: false,
  keyboard_shortcuts_enabled: true,
};

describe("view runes mode behavior", () => {
  it("Detail reactively updates figure border on image load and hides figure on error", async () => {
    const completeDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "complete");
    Object.defineProperty(HTMLImageElement.prototype, "complete", {
      value: false,
      configurable: true,
    });
    try {
      const bag = makeBag({ id: 10, name: "La Papaya", image_key: "bags/10.jpg" });
      const { container } = render(Detail, {
        props: {
          data: {
            bag,
            restConfig: null,
            today: "2026-12-10",
            imgSrc: "/images/bags/10.jpg",
            price: null,
            currency: "USD",
            agtron: false,
            roastLevel: true,
            coffeeName: true,
            notes: [],
            timeZone: undefined,
          },
        },
      });

      const figure = container.querySelector("figure");
      const img = container.querySelector("figure img");
      expect(figure).toBeTruthy();
      expect(img).toBeTruthy();
      expect(figure?.className).not.toContain("border-line");

      if (!img) throw new Error("expected img");
      Object.defineProperty(img, "complete", { value: true, configurable: true });
      Object.defineProperty(img, "naturalWidth", { value: 400, configurable: true });
      await fireEvent.load(img);
      expect(figure?.className).toContain("border-line");
      expect(figure?.className).toContain("bg-sunken");

      Object.defineProperty(img, "naturalWidth", { value: 0, configurable: true });
      await fireEvent.error(img);
      expect(container.querySelector("figure")).toBeNull();
    } finally {
      if (completeDesc) Object.defineProperty(HTMLImageElement.prototype, "complete", completeDesc);
      else Reflect.deleteProperty(HTMLImageElement.prototype, "complete");
    }
  });

  it("Queue derives sorted onHand without mutating data.onHand and reacts to search changes", async () => {
    const frozenBag = makeBag({ id: 1, name: "Frozen Bag", state: "frozen", days_rested: 30 });
    const openBag = makeBag({ id: 2, name: "Open Bag", state: "open", days_rested: 15 });
    const onHand = Object.freeze([frozenBag, openBag]) as Bag[];

    const view = render(Queue, {
      props: {
        data: {
          onHand,
          settings,
          grams: 500,
          weeks: 2,
        },
        search: "",
      },
    });

    expect(onHand.map((b) => b.id)).toEqual([1, 2]);
    expect(view.container.textContent).toContain("Open Bag");
    expect(view.container.textContent).toContain("Frozen Bag");

    await view.rerender({
      data: {
        onHand,
        settings,
        grams: 500,
        weeks: 2,
      },
      search: "?view=open",
    });

    const rows = view.container.querySelectorAll("tbody tr");
    expect(rows.length).toBe(1);
    expect(rows[0]?.textContent).toContain("Open Bag");
  });
});
