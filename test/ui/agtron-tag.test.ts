import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import BagList from "../../src/components/bags/BagList.svelte";
import BoardCard from "../../src/components/bags/BoardCard.svelte";
import type { Bag } from "../../src/lib/db/bags";

afterEach(cleanup);

const bag = (over: Partial<Bag> = {}): Bag => ({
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
  roast_date: "2026-11-20",
  processing: [],
  varietals: [],
  tasting_notes: [],
  freezes: [],
  days_frozen: 0,
  days_rested: 10,
  opened_on: "2026-11-30",
  emptied_on: null,
  rest_at_open: 10,
  days_open: 5,
  notion_page_id: null,
  order_id: null,
  item_cents: null,
  created_at: "2026-11-21 09:00:00",
  updated_at: "2026-11-21 09:00:00",
  roast_level: "light",
  agtron: 78,
  rest_days: null,
  roaster_rest_days: null,
  rest: null,
  ...over,
});

const card = (props: { roastLevel: boolean; agtron: boolean; bag?: Bag }) =>
  render(BoardCard, { props: { bag: props.bag ?? bag(), roastLevel: props.roastLevel, agtron: props.agtron } });

describe("Agtron without roast level", () => {
  it("shows Agtron alone in lists when roast level is off", () => {
    const { container } = render(BagList, { props: { bags: [bag()], roastLevel: false, agtron: true } });
    expect(container.querySelector("[data-bag-card]")?.textContent).toContain("Agtron 78");
    expect(container.querySelector("[data-bag-row]")?.textContent).toContain("Agtron 78");
  });

  it("shows level with the reading in brackets when both are on", () => {
    const { container } = render(BagList, { props: { bags: [bag()], roastLevel: true, agtron: true } });
    expect(container.querySelector("[data-bag-card]")?.textContent).toContain("L (78)");
  });

  it("shows neither when both are off", () => {
    const { container } = render(BagList, { props: { bags: [bag()], roastLevel: false, agtron: false } });
    expect(container.querySelector("[data-bag-card]")?.textContent).not.toContain("78");
  });

  it("shows an Agtron tag on Board cards when roast level is off", () => {
    card({ roastLevel: false, agtron: true });
    expect(screen.getByText("Agtron 78")).toBeTruthy();
  });

  it("shows an Agtron tag on Board cards for a bag with no level", () => {
    card({ roastLevel: true, agtron: true, bag: bag({ roast_level: null }) });
    expect(screen.getByText("Agtron 78")).toBeTruthy();
  });

  it("hides the Agtron tag on Board cards when Agtron is off", () => {
    card({ roastLevel: false, agtron: false });
    expect(screen.queryByText(/Agtron/)).toBeNull();
  });
});
