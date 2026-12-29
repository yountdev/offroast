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

    const tableWrapper = container.querySelector("table[data-bag-table]")?.parentElement;
    expect(tableWrapper?.className).toContain("hidden");
    expect(tableWrapper?.className).toContain("lg:block");
    expect(container.querySelector("table[data-bag-table] thead")?.className).not.toContain("max-lg:sr-only");
    expect(container.querySelectorAll("tr[data-bag-row]")).toHaveLength(2);

    const mobileCards = container.querySelector("[data-bag-cards]");
    expect(mobileCards?.className).toContain("lg:hidden");
    const mobileLists = [...(mobileCards?.querySelectorAll("ul") ?? [])];
    expect(mobileLists).toHaveLength(2);
    expect(mobileLists[0]?.querySelectorAll(":scope > li[data-bag-card]")).toHaveLength(1);
    expect(mobileLists[1]?.querySelectorAll(":scope > li[data-bag-card]")).toHaveLength(1);
    const groupHeading = mobileCards?.querySelector("h2");
    expect(groupHeading?.textContent?.trim()).toBe("Frozen");
    expect(groupHeading?.nextElementSibling).toBe(mobileLists[1]);

    expect(container.querySelectorAll("[data-bag-card]")).toHaveLength(2);
    expect(container.querySelectorAll("[data-bag-menu]")).toHaveLength(1);
  });

  it("renders ungrouped mobile cards in a semantic ul/li list in visual reading order with sr-only labels", () => {
    const bagWithRuler = sampleBag({
      rest: {
        window: { ready: 14, peak_start: 21, peak_end: 42, source: "level" },
        stage: "ready",
        alert: null,
        agtronAdjustment: 0,
        decafAdjustment: false,
        days_to_next: 1,
      },
    });
    const { container } = render(BagList, {
      props: {
        bags: [bagWithRuler],
        coffeeName: true,
        menu: true,
        showAmount: true,
        roastLevel: true,
      },
    });

    const mobileCards = container.querySelector("[data-bag-cards]");
    expect(mobileCards?.className).toContain("lg:hidden");
    expect(mobileCards?.querySelector("h2")).toBeNull();
    const lists = [...(mobileCards?.querySelectorAll("ul") ?? [])];
    expect(lists).toHaveLength(1);

    const card = lists[0]?.querySelector(":scope > li[data-bag-card]");
    expect(card).not.toBeNull();
    expect(card?.querySelector("[data-tag-clamp]")).toBeNull();

    const text = card?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const expectedSequence = [
      "State: Sealed",
      "Rested: 20 days",
      "Kamwangi AA",
      "Hydrangea",
      "Origin: Kenya",
      "Process: Washed",
      "Variety: Landrace",
      "Tasting notes: Blackcurrant",
      "Roasted: Nov 20, 2026",
    ];
    let lastIndex = -1;
    for (const token of expectedSequence) {
      const idx = text.indexOf(token);
      expect(idx, `expected "${token}" in "${text}"`).toBeGreaterThan(lastIndex);
      lastIndex = idx;
    }

    const originIdx = text.indexOf("Origin: Kenya");
    const rulerEl = card?.querySelector("[data-rest-ruler]");
    expect(rulerEl).not.toBeNull();
    const rulerText = rulerEl?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const rulerIdx = text.indexOf(rulerText);
    const processIdx = text.indexOf("Process: Washed");
    expect(rulerIdx).toBeGreaterThan(originIdx);
    expect(processIdx).toBeGreaterThan(rulerIdx);

    const menuButton = card?.querySelector("[data-bag-menu-button]");
    expect(menuButton?.getAttribute("popovertarget")).toBe("bag-menu");
    expect(menuButton?.getAttribute("aria-label")).toBe("Actions for Hydrangea Kamwangi AA");
  });

  it("omits standalone Origin and Roasted prefix when coffeeName is off or roast_date is missing", () => {
    const { container } = render(BagList, {
      props: {
        bags: [sampleBag({ roast_date: null, days_rested: null })],
        coffeeName: false,
        menu: false,
      },
    });

    const card = container.querySelector("[data-bag-cards] li[data-bag-card]");
    const text = card?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    expect(text).not.toContain("Origin:");
    expect(text).not.toContain("Roasted:");
    expect(text).toContain("No roast date");
    const links = [...(card?.querySelectorAll("a") ?? [])].map((a) => a.textContent?.trim());
    expect(links).toEqual(["Kenya", "Hydrangea"]);
  });

  it("widens the desktop Process column so multi-word process chips fit without clipping", () => {
    const { container } = render(BagList, {
      props: {
        bags: [
          sampleBag({
            processing: [{ id: 10, name: "Carbonic Maceration", family: null }],
          }),
        ],
        coffeeName: true,
        menu: true,
      },
    });

    const headers = [...container.querySelectorAll("table[data-bag-table] thead th")];
    const processHeader = headers.find((th) => th.textContent?.trim() === "Process");
    expect(processHeader?.className).toContain("w-[10rem]");
    expect(processHeader?.className).toContain("xl:w-[11rem]");

    const processClamp = container.querySelector('table[data-bag-table] td[data-bag-cell="process"] [data-tag-clamp]');
    expect(processClamp?.className).toContain("min-w-[9.5rem]");
    expect(processClamp?.className).toContain("max-w-[11rem]");

    const chip = processClamp?.querySelector("[data-tag-item]");
    expect(chip?.textContent?.trim()).toBe("Carbonic Maceration");
    expect(chip?.getAttribute("title")).toBe("Carbonic Maceration");
  });

  it("combines Roaster / Origin on one muted line and merges plain tags into one row above colored tasting notes", () => {
    const { container } = render(BagList, {
      props: {
        bags: [
          sampleBag({
            caffeine: "decaf",
            decaf_method: "EA",
            processing: [{ id: 1, name: "Washed", family: null }],
            varietals: [{ id: 2, name: "SL28", family: null }],
            tasting_notes: [
              { id: 3, name: "Blackcurrant", family: "purple" },
              { id: 4, name: "Peach", family: "stone" },
            ],
          }),
        ],
        coffeeName: true,
        menu: true,
      },
    });

    const card = container.querySelector("[data-bag-cards] li[data-bag-card]");
    expect(card).not.toBeNull();

    // Roaster / Origin share a single muted paragraph with an interactive roaster link
    const subtitle = card?.querySelector("p");
    expect(subtitle).not.toBeNull();
    expect(subtitle?.textContent?.replace(/\s+/g, " ").trim()).toBe("Hydrangea / Origin: Kenya");
    const roasterLink = subtitle?.querySelector("a");
    expect(roasterLink?.getAttribute("href")).toBe("/all?roaster=1");
    expect(roasterLink?.getAttribute("aria-label")).toBe("Filter History by Hydrangea");
    expect(subtitle?.querySelectorAll("a")).toHaveLength(1);

    // Exactly two [data-tag-list] rows: plain (caffeine + processing + varietals) then colored (tasting notes)
    const tagLists = [...(card?.querySelectorAll("[data-tag-list]") ?? [])];
    expect(tagLists).toHaveLength(2);
    const plainItems = [...(tagLists[0]?.querySelectorAll("[data-tag-item]") ?? [])].map((el) =>
      el.textContent?.trim(),
    );
    expect(plainItems).toEqual(["Decaf", "Washed", "SL28"]);
    const noteItems = [...(tagLists[1]?.querySelectorAll("[data-tag-item]") ?? [])].map((el) => el.textContent?.trim());
    expect(noteItems).toEqual(["Blackcurrant", "Peach"]);
  });

  it("omits slash separator for roaster-only or origin-only cards and does not repeat origin on nameless bags", () => {
    const { container } = render(BagList, {
      props: {
        bags: [sampleBag({ id: 1, origin: null }), sampleBag({ id: 2, roaster: null }), sampleBag({ id: 3, name: "" })],
        coffeeName: true,
        menu: false,
      },
    });

    const cards = [...container.querySelectorAll("[data-bag-cards] li[data-bag-card]")];
    expect(cards).toHaveLength(3);

    // Roaster-only
    expect(cards[0]?.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim()).toBe("Hydrangea");
    // Origin-only
    expect(cards[1]?.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim()).toBe("Origin: Kenya");
    // Nameless bag when coffeeName is on: composed title includes Kenya, subtitle shows only Hydrangea
    expect(cards[2]?.querySelector("a")?.textContent?.trim()).toBe("Washed Kenya Landrace");
    expect(cards[2]?.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim()).toBe("Hydrangea");
  });

  it.each([true, false])(
    "enforces 24px minimum target size classes on desktop and mobile title and roaster links when coffeeName=%s",
    (coffeeName) => {
      const { container } = render(BagList, {
        props: {
          bags: [sampleBag()],
          coffeeName,
          menu: false,
        },
      });

      const desktopLinks = [...container.querySelectorAll("table[data-bag-table] td[data-name-cell] a")];
      expect(desktopLinks).toHaveLength(2);
      for (const link of desktopLinks) {
        expect(link.classList.contains("min-h-6")).toBe(true);
        expect(link.classList.contains("min-w-6")).toBe(true);
        expect(link.classList.contains("inline-flex")).toBe(true);
        expect(link.classList.contains("items-center")).toBe(true);
      }

      const mobileLinks = [...container.querySelectorAll("[data-bag-cards] li[data-bag-card] a")];
      expect(mobileLinks).toHaveLength(2);
      for (const link of mobileLinks) {
        expect(link.classList.contains("min-h-6")).toBe(true);
        expect(link.classList.contains("min-w-6")).toBe(true);
        expect(link.classList.contains("inline-flex")).toBe(true);
        expect(link.classList.contains("items-center")).toBe(true);
      }
    },
  );

  it("pins the Actions header on the right edge and balances desktop column widths with rest rulers", () => {
    const bagWithRuler = sampleBag({
      rest: {
        window: { ready: 14, peak_start: 21, peak_end: 42, source: "level" },
        stage: "ready",
        alert: null,
        agtronAdjustment: 0,
        decafAdjustment: false,
        days_to_next: 1,
      },
    });
    const { container } = render(BagList, {
      props: {
        bags: [bagWithRuler],
        coffeeName: true,
        menu: true,
      },
    });

    const wrap = container.querySelector("[data-bag-table-wrap]");
    expect(wrap).not.toBeNull();
    expect(wrap?.querySelector("table[data-bag-table]")).not.toBeNull();

    const actionsHeader = container.querySelector('table[data-bag-table] thead th[data-bag-cell="actions"]');
    expect(actionsHeader).not.toBeNull();
    expect(actionsHeader?.classList.contains("sticky")).toBe(true);
    expect(actionsHeader?.classList.contains("top-0")).toBe(true);
    expect(actionsHeader?.classList.contains("right-0")).toBe(true);
    expect(actionsHeader?.classList.contains("z-20")).toBe(true);
    expect(actionsHeader?.classList.contains("pl-1.5")).toBe(true);
    expect(actionsHeader?.classList.contains("pr-2")).toBe(true);

    const actionsCell = container.querySelector('table[data-bag-table] td[data-bag-cell="actions"]');
    expect(actionsCell?.classList.contains("sticky")).toBe(true);
    expect(actionsCell?.classList.contains("right-0")).toBe(true);
    expect(actionsCell?.classList.contains("pl-1.5")).toBe(true);
    expect(actionsCell?.classList.contains("pr-2")).toBe(true);

    const nameCell = container.querySelector("table[data-bag-table] td[data-name-cell]");
    expect(nameCell?.className).toContain("px-2");
    expect(nameCell?.className).not.toContain("px-2.5");
    expect(nameCell?.className).toContain("min-w-[8.5rem]");
    expect(nameCell?.className).toContain("xl:min-w-36");

    const restedInner = container.querySelector('table[data-bag-table] td[data-bag-cell="rested"] > div');
    expect(restedInner?.className).toContain("min-w-[7.25rem]");
    expect(restedInner?.className).toContain("xl:min-w-32");

    const varietyHeader = [...container.querySelectorAll("table[data-bag-table] thead th")].find(
      (th) => th.textContent?.trim() === "Variety",
    );
    expect(varietyHeader?.className).toContain("w-[7.75rem]");
    const varietyClamp = container.querySelector('table[data-bag-table] td[data-bag-cell="variety"] [data-tag-clamp]');
    expect(varietyClamp?.className).toContain("w-[6.75rem]");

    const notesHeader = [...container.querySelectorAll("table[data-bag-table] thead th")].find(
      (th) => th.textContent?.trim() === "Tasting notes",
    );
    expect(notesHeader?.className).toContain("w-[10.5rem]");
    expect(notesHeader?.className).toContain("xl:w-[12.5rem]");
    const notesClamp = container.querySelector('table[data-bag-table] td[data-bag-cell="notes"] [data-tag-clamp]');
    expect(notesClamp?.className).toContain("w-[9.5rem]");
    expect(notesClamp?.className).toContain("xl:w-[11.5rem]");
  });
});
