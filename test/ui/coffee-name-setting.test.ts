import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import BagForm from "../../src/components/bags/BagForm.svelte";
import BagList from "../../src/components/bags/BagList.svelte";
import BoardCard from "../../src/components/bags/BoardCard.svelte";
import HelpEmbed from "../../src/components/help/HelpEmbed.svelte";
import UpNext from "../../src/components/bags/UpNext.svelte";
import History from "../../src/views/History.svelte";
import Detail from "../../src/views/Detail.svelte";
import { NEW_BAG, type PickerLists } from "../../src/components/bags/types";
import type { Bag } from "../../src/lib/db/bags";
import type { Settings } from "../../src/lib/db/stats";

afterEach(cleanup);

const lists: PickerLists = {
  roasters: [{ name: "Hydrangea" }],
  origins: [{ name: "Kenya" }],
  processing: [{ name: "Washed" }],
  varietals: [{ name: "Landrace" }],
  tasting_notes: [{ name: "Blackcurrant" }],
  producers: [],
  farms: [],
  regions: [],
};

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

const settings = (coffee_name_enabled: boolean): Settings => ({
  weekly_grams: 200,
  other_threshold: 2,
  show_roast_level: true,
  rewind_dismissed: 0,
  rewind_enabled: false,
  up_next_enabled: true,
  coffee_name_enabled,
  price_tracking: false,
  currency: "USD",
  agtron_enabled: false,
  keyboard_shortcuts_enabled: true,
});

describe("coffee_name_enabled UI", () => {
  it("hides Name in BagForm, requires at least one identifying field, and preserves existing name on edit", async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue(null);

    render(BagForm, {
      props: {
        initial: { ...NEW_BAG, roast_date: "2026-12-01" },
        lists,
        today: "2026-12-10",
        coffeeName: false,
        submitLabel: "Add bag",
        adding: true,
        submit,
      },
    });

    expect(screen.queryByLabelText("Name")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add bag" }));
    expect(submit).not.toHaveBeenCalled();
    expect(
      screen
        .getAllByRole("alert")
        .map((el) => el.textContent)
        .filter(Boolean)
        .join(" "),
    ).toContain("Add an origin, process, variety, or roaster");

    // Pick an origin and submit
    const originInput = screen.getByLabelText("Origin");
    await user.type(originInput, "Kenya{Enter}");
    await user.click(screen.getByRole("button", { name: "Add bag" }));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0][0].name).toBe("");
    expect(submit.mock.calls[0][0].origin).toBe("Kenya");
  });

  it("preserves stored bag name when editing with coffeeName off", async () => {
    const user = userEvent.setup();
    const submit = vi.fn().mockResolvedValue(null);

    render(BagForm, {
      props: {
        initial: {
          ...NEW_BAG,
          name: "Saved Name",
          origin: "Kenya",
          roast_date: "2026-12-01",
        },
        lists,
        today: "2026-12-10",
        coffeeName: false,
        submitLabel: "Save changes",
        submit,
      },
    });

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0][0].name).toBe("Saved Name");
  });

  it("switches BagList table to Origin / Roaster and preserves composed title on shared menu triggers", () => {
    const { container } = render(BagList, {
      props: { bags: [sampleBag()], coffeeName: false, menu: true },
    });

    // Table headers: Origin / Roaster, no standalone Origin column, Variety visible (not hidden)
    const headers = [...container.querySelectorAll("thead th")].map((th) => th.textContent?.trim());
    expect(headers).toContain("Origin / Roaster");
    expect(headers).not.toContain("Coffee / Roaster");
    expect(headers).not.toContain("Origin");
    const varietyTh = [...container.querySelectorAll("thead th")].find((th) => th.textContent?.trim() === "Variety");
    expect(varietyTh?.className).not.toContain("hidden");

    // Desktop table row + mobile card: primary link is Origin ("Kenya"), roaster link follows
    expect(container.querySelectorAll("tr[data-bag-row]")).toHaveLength(1);
    expect(container.querySelectorAll("li[data-bag-card]")).toHaveLength(1);
    const nameLinks = [...container.querySelectorAll("tbody td[data-name-cell] a")].map((a) => a.textContent?.trim());
    expect(nameLinks).toEqual(["Kenya", "Hydrangea"]);

    // Action menu buttons in both mobile card and desktop table use composed title for the shared popover
    const menuButtons = [...container.querySelectorAll("[data-bag-menu-button]")];
    expect(menuButtons).toHaveLength(2);
    for (const button of menuButtons) {
      expect(button.getAttribute("aria-label")).toBe("Actions for Hydrangea Washed Kenya Landrace");
      expect(button.getAttribute("data-bag-name")).toBe("Hydrangea Washed Kenya Landrace");
    }
  });

  it("renders composed title without duplicating origin on BoardCard, UpNext, Detail, and HelpEmbed", () => {
    const bag = sampleBag();

    const board = render(BoardCard, { props: { bag, coffeeName: false } });
    expect(board.container.querySelector("a")?.textContent?.trim()).toBe("Washed Kenya Landrace");
    expect(board.container.querySelector("p.muted")?.textContent?.trim()).toBe("Hydrangea");
    expect(board.container.querySelector("[data-bag-menu-button]")?.getAttribute("aria-label")).toBe(
      "Actions for Hydrangea Washed Kenya Landrace",
    );
    cleanup();

    const upNext = render(UpNext, { props: { bag, coffeeName: false } });
    expect(upNext.container.querySelector("section[data-up-next]")?.getAttribute("data-up-next-name")).toBe(
      "Washed Kenya Landrace",
    );
    expect(upNext.container.textContent).not.toContain("Hydrangea / Kenya");
    cleanup();

    const help = render(HelpEmbed, {
      props: {
        name: "bar",
        sample: {
          timeline: sampleBag({
            name: "",
            rest: {
              window: { ready: 14, peak_start: 21, peak_end: 42, source: "level" },
              stage: "ready",
              alert: null,
              agtronAdjustment: 0,
              decafAdjustment: false,
              days_to_next: 1,
            },
          }),
          coffeeName: false,
        },
      },
    });
    expect(help.container.querySelector("figcaption")?.textContent).toContain(
      "Example from your bags: Washed Kenya Landrace, 20 days rested.",
    );
    cleanup();

    const detail = render(Detail, {
      props: {
        data: {
          notes: [],
          timeZone: undefined,
          bag,
          restConfig: null,
          today: "2026-12-10",
          imgSrc: null,
          price: null,
          currency: "USD",
          agtron: false,
          roastLevel: true,
          coffeeName: false,
        },
      },
    });
    expect(detail.getByRole("heading", { level: 1 }).textContent?.trim()).toBe("Washed Kenya Landrace");
    // Origin appears in the profile dl instead of repeating next to Roaster under h1
    expect(detail.getByRole("heading", { name: "Origin" })).toBeTruthy();
    expect(detail.getByText("From").nextElementSibling?.textContent?.trim()).toBe("Kenya");
  });

  it("matches multi-word composed title queries in History search", () => {
    const bag = sampleBag({ name: "" });
    const data = {
      bags: [bag],
      totalCount: 1,
      filteredCount: 1,
      totalGrams: bag.amount_g,
      gramsOnHand: bag.amount_g,
      firstRoast: bag.roast_date,
      page: 1,
      pageSize: 50,
      totalPages: 1,
      options: { roasters: [], origins: [], tags: [], producers: [], regions: [] },
      settings: settings(false),
      inNotes: new Set<number>(),
    };
    render(History, { props: { data, search: "?q=washed+kenya" } as never });
    expect(screen.getAllByRole("button", { name: "Actions for Hydrangea Washed Kenya Landrace" })).toHaveLength(2);
  });

  it("does not duplicate roaster on roaster-only nameless bags in BagList when coffeeName is on", () => {
    const roasterOnly = sampleBag({
      name: "",
      origin: null,
      region: null,
      processing: [],
      varietals: [],
      tasting_notes: [],
      roaster: { id: 1, name: "Airworks" },
    });
    const { container } = render(BagList, {
      props: { bags: [roasterOnly], coffeeName: true, menu: false },
    });
    const nameCellLinks = [...container.querySelectorAll("tbody td[data-name-cell] a")].map((a) =>
      a.textContent?.trim(),
    );
    expect(nameCellLinks).toEqual(["Airworks"]);
  });

  it("ignores name-only drafts when coffeeName is off", () => {
    const draftKey = "test-bag-draft-name-only";
    sessionStorage.setItem(draftKey, JSON.stringify({ values: { name: "Old Draft Name" } }));
    const { container } = render(BagForm, {
      props: {
        initial: { ...NEW_BAG, roast_date: "2026-12-01" },
        lists,
        today: "2026-12-10",
        coffeeName: false,
        draftKey,
        submitLabel: "Add bag",
        adding: true,
        submit: vi.fn().mockResolvedValue(null),
      },
    });
    expect(container.textContent).not.toContain("Draft restored");
    expect(sessionStorage.getItem(draftKey)).toBeNull();
  });
});
