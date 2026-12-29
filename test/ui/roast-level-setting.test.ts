import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import Stats from "../../src/views/Stats.svelte";
import History from "../../src/views/History.svelte";
import type { Bag } from "../../src/lib/db/bags";
import type { Settings } from "../../src/lib/db/stats";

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

const settings = (show_roast_level: boolean): Settings => ({
  weekly_grams: 200,
  other_threshold: 2,
  show_roast_level,
  rewind_dismissed: 0,
  rewind_enabled: false,
  up_next_enabled: true,
  coffee_name_enabled: true,
  price_tracking: false,
  currency: "USD",
  agtron_enabled: false,
  keyboard_shortcuts_enabled: true,
});

function renderStats(showRoastLevel: boolean) {
  const data = {
    today: "2026-12-05",
    showRewind: false,
    rewindYear: 2026,
    rewindInNav: false,
    stats: {
      origins: [],
      processes: [],
      varieties: [],
      regions: [],
      producers: [],
      families: [],
      unclassifiedNotes: [],
    },
    roasters: [],
    roasterCutoff: 2,
    showRoastLevel,
    totalBags: 1,
    stateCounts: { sealed: 0, open: 1, frozen: 0, empty: 0 },
    roastLevelCounts: { ultralight: 0, extralight: 0, light: 1, medium_light: 0, medium: 0, medium_dark: 0, dark: 0 },
    unleveledCount: 0,
    processingBagCount: 0,
    opening: { rest: null, finish: null },
    pastYears: [],
    spend: null,
  };
  render(Stats, { props: { data } as never });
}

function renderHistory(show: boolean, search = "") {
  const all = [bag(), bag({ id: 2, name: "Gatomboya", roast_level: "medium" })];
  const level = show ? new URLSearchParams(search).get("level") : null;
  const bags = level ? all.filter((b) => b.roast_level === level) : all;
  const data = {
    bags,
    totalCount: all.length,
    filteredCount: bags.length,
    totalGrams: bags.reduce((s, b) => s + b.amount_g, 0),
    gramsOnHand: bags.filter((b) => b.state !== "empty").reduce((s, b) => s + b.amount_g, 0),
    firstRoast: "2026-11-20",
    page: 1,
    pageSize: 50,
    totalPages: 1,
    options: { roasters: [], origins: [], tags: [], producers: [], regions: [] },
    settings: settings(show),
    inNotes: new Set<number>(),
  };
  render(History, { props: { data, search } as never });
}

describe("roast level setting", () => {
  it("shows the roast level chart on Stats when on", () => {
    renderStats(true);
    expect(screen.getByRole("heading", { name: "Roast level" })).toBeTruthy();
  });

  it("hides the roast level chart on Stats when off", () => {
    renderStats(false);
    expect(screen.queryByRole("heading", { name: "Roast level" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Bags on hand" })).toBeTruthy();
  });

  it("hides the History roast level filter and ignores a stale level param when off", () => {
    renderHistory(false, "?level=light");
    expect(screen.queryByRole("combobox", { name: "Roast level", hidden: true })).toBeNull();
    expect(screen.getByText("2 bags")).toBeTruthy();
  });

  it("keeps the History roast level filter when on", () => {
    renderHistory(true, "?level=light");
    expect(screen.getByRole("combobox", { name: "Roast level", hidden: true })).toBeTruthy();
    expect(screen.getByText("1 of 2 bags")).toBeTruthy();
  });
});
