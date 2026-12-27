import { cleanup, render } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import BagList from "../../src/components/bags/BagList.svelte";
import type { Bag } from "../../src/lib/db/bags";

afterEach(cleanup);

const sampleBag = (over: Partial<Bag> = {}): Bag => ({
  id: 1,
  name: "Kamwangi AA",
  state: "sealed",
  caffeine: "regular",
  decaf_method: null,
  low_caf_reason: null,
  product_url: null,
  image_key: null,
  region: "Kirinyaga",
  producer: null,
  farm: null,
  roaster: { id: 1, name: "Hydrangea" },
  origin: { id: 1, name: "Kenya" },
  amount_g: 250,
  roast_date: "2026-11-20",
  processing: [{ id: 1, name: "Washed", family: null }],
  varietals: [{ id: 2, name: "Landrace", family: null }],
  tasting_notes: [{ id: 3, name: "Blackcurrant", family: "purple" }],
  freezes: [],
  days_frozen: 0,
  days_rested: 20,
  opened_on: null,
  emptied_on: null,
  rest_at_open: null,
  days_open: null,
  order_id: null,
  item_cents: null,
  created_at: "2026-11-21 09:00:00",
  updated_at: "2026-11-21 09:00:00",
  roast_level: "light",
  agtron: null,
  rest_days: null,
  roaster_rest_days: null,
  rest: null,
  ...over,
});

describe("BagList table header scopes", () => {
  it.each([
    {
      coffeeName: true,
      menu: true,
      expectedHeaders: [
        "State",
        "Coffee / Roaster",
        "Rested",
        "Origin",
        "Process",
        "Variety",
        "Tasting notes",
        "Roasted",
        "Actions",
      ],
    },
    {
      coffeeName: true,
      menu: false,
      expectedHeaders: [
        "State",
        "Coffee / Roaster",
        "Rested",
        "Origin",
        "Process",
        "Variety",
        "Tasting notes",
        "Roasted",
      ],
    },
    {
      coffeeName: false,
      menu: true,
      expectedHeaders: [
        "State",
        "Origin / Roaster",
        "Rested",
        "Process",
        "Variety",
        "Tasting notes",
        "Roasted",
        "Actions",
      ],
    },
    {
      coffeeName: false,
      menu: false,
      expectedHeaders: ["State", "Origin / Roaster", "Rested", "Process", "Variety", "Tasting notes", "Roasted"],
    },
  ])(
    "sets scope='col' on all thead headers when coffeeName=$coffeeName and menu=$menu",
    ({ coffeeName, menu, expectedHeaders }) => {
      const { container } = render(BagList, {
        props: {
          bags: [sampleBag()],
          coffeeName,
          menu,
        },
      });

      const headers = [...container.querySelectorAll("table[data-bag-table] thead th")];
      expect(headers.map((th) => th.textContent?.trim())).toEqual(expectedHeaders);
      for (const th of headers) {
        expect(th.getAttribute("scope")).toBe("col");
      }
    },
  );

  it("retains scope='rowgroup' on grouped tbody header alongside scope='col' column headers", () => {
    const { container } = render(BagList, {
      props: {
        bags: [sampleBag({ id: 1 }), sampleBag({ id: 2, name: "Worka Sakaro", state: "frozen" })],
        coffeeName: true,
        menu: true,
        group: { at: 1, label: "Frozen" },
      },
    });

    const columnHeaders = [...container.querySelectorAll("table[data-bag-table] thead th")];
    expect(columnHeaders).toHaveLength(9);
    for (const th of columnHeaders) {
      expect(th.getAttribute("scope")).toBe("col");
    }

    const groupHeaders = [...container.querySelectorAll("table[data-bag-table] tbody th")];
    expect(groupHeaders).toHaveLength(1);
    expect(groupHeaders[0]?.textContent?.trim()).toBe("Frozen");
    expect(groupHeaders[0]?.getAttribute("scope")).toBe("rowgroup");
    expect(groupHeaders[0]?.getAttribute("colspan")).toBe(String(columnHeaders.length));
    expect(container.querySelector("table[data-bag-table] thead")?.className).toContain("max-lg:sr-only");
    expect(container.querySelectorAll("tr[data-bag-row]")).toHaveLength(2);
    expect(container.querySelectorAll("[data-bag-card]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-bag-menu]")).toHaveLength(1);
  });
});
