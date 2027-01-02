import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

const fetchExportSummary = vi.hoisted(() => vi.fn());
vi.mock("astro:actions", () => ({
  actions: {
    bags: {},
    account: {
      exportSummary: fetchExportSummary,
    },
  },
}));

import Board from "../../src/views/Board.svelte";
import BagForm from "../../src/components/bags/BagForm.svelte";
import BoardCard from "../../src/components/bags/BoardCard.svelte";
import ExportData from "../../src/components/ExportData.svelte";
import TagManager from "../../src/components/TagManager.svelte";
import { NEW_BAG, type PickerLists } from "../../src/components/bags/types";
import type { Bag } from "../../src/lib/db/bags";
import type { Options } from "../../src/lib/db/options";
import type { Settings } from "../../src/lib/db/stats";
import { FAMILY_LABEL } from "../../src/lib/ui";
import { bagFullTitle } from "../../src/shared/bag-title";
import { FAMILIES } from "../../src/shared/enums";

afterEach(cleanup);

function accessibleGroupName(el: Element): string {
  const ariaLabel = el.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;

  const labelledBy = el.getAttribute("aria-labelledby")?.trim();
  if (labelledBy) {
    return labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
      .filter(Boolean)
      .join(" ");
  }

  if (el.tagName === "FIELDSET") {
    return el.querySelector(":scope > legend")?.textContent?.trim() ?? "";
  }

  return "";
}

function assertAllGroupsNamed(container: HTMLElement) {
  const containers = container.querySelectorAll('[role="group"], [role="radiogroup"]');
  expect(containers.length).toBeGreaterThan(0);
  for (const el of containers) {
    expect(accessibleGroupName(el), `Expected ${el.outerHTML.slice(0, 120)} to have an accessible name`).not.toBe("");
  }
}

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
  state: "open",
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
  opened_on: "2026-12-01",
  emptied_on: null,
  rest_at_open: 11,
  days_open: 9,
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

const sampleSettings: Settings = {
  weekly_grams: 200,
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

describe("Board.svelte ARIA relationships", () => {
  it("points each mobile column tab aria-controls to its section panel and labels sections by their headings", () => {
    const { container } = render(Board, {
      props: {
        data: {
          bags: [sampleBag({ id: 1, state: "open" }), sampleBag({ id: 2, state: "sealed" })],
          settings: sampleSettings,
        },
      },
    });

    const tabs = [...container.querySelectorAll<HTMLButtonElement>("[data-board-tab]")];
    expect(tabs.map((t) => t.dataset.boardTab)).toEqual(["open", "sealed", "frozen"]);

    for (const tab of tabs) {
      const state = tab.dataset.boardTab!;
      const controlsId = tab.getAttribute("aria-controls");
      expect(controlsId).toBe(`col-panel-${state}`);

      const target = document.getElementById(controlsId!);
      expect(target).not.toBeNull();
      expect(target!.tagName).toBe("SECTION");
      expect(target!.getAttribute("data-board-column")).toBe(state);

      const labelledBy = target!.getAttribute("aria-labelledby");
      expect(labelledBy).toBe(`col-${state}`);
      const heading = document.getElementById(labelledBy!);
      expect(heading).not.toBeNull();
      expect(heading!.tagName).toBe("H2");
      expect(controlsId).not.toBe(heading!.id);
    }

    assertAllGroupsNamed(container);
  });
});

describe("BagForm.svelte ARIA relationships", () => {
  it("names the Roaster and origin identity group and links validation errors via aria-describedby", async () => {
    const submit = vi.fn(async () => null);
    const { container } = render(BagForm, {
      props: {
        initial: { ...NEW_BAG, roast_date: "2026-12-01" },
        lists,
        today: "2026-12-10",
        coffeeName: false,
        adding: true,
        submitLabel: "Add bag",
        submit,
      },
    });

    const identityGroup = screen.getByRole("group", { name: "Roaster and origin" });
    expect(identityGroup.getAttribute("aria-describedby")).toBeNull();
    expect(within(identityGroup).getByRole("combobox", { name: "Roaster" })).toBeTruthy();
    expect(within(identityGroup).getByRole("combobox", { name: "Origin" })).toBeTruthy();

    assertAllGroupsNamed(container);

    await fireEvent.click(screen.getByRole("button", { name: "Add bag" }));

    const alerts = screen.getAllByRole("alert").filter((el) => el.textContent);
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(alert.id).toMatch(/-identity-error$/);
    expect(identityGroup.getAttribute("aria-describedby")).toBe(alert.id);
    expect(document.getElementById(identityGroup.getAttribute("aria-describedby")!)).toBe(alert);
  });

  it("scopes missing roast date aria-describedby to the warning text and announces it via a persistent status LiveStatus", async () => {
    const submit = vi.fn(async () => null);
    const { container } = render(BagForm, {
      props: {
        initial: { ...NEW_BAG, name: "Kamwangi AA" },
        lists,
        today: "2026-12-10",
        adding: true,
        submitLabel: "Add bag",
        submit,
      },
    });

    const initialStatuses = [
      ...container.querySelectorAll('span[role="status"][aria-live="polite"][aria-atomic="true"]'),
    ];
    expect(initialStatuses.length).toBeGreaterThanOrEqual(2);
    expect(initialStatuses.every((el) => el.textContent === "")).toBe(true);
    expect(screen.getAllByRole("alert").every((el) => el.textContent === "")).toBe(true);

    await fireEvent.click(screen.getByRole("button", { name: "Add bag" }));

    expect(screen.getAllByRole("alert").every((el) => el.textContent === "")).toBe(true);

    const roastDate = screen.getByLabelText("Roast date");
    const describedIds = (roastDate.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    const askId = describedIds.find((id) => id.endsWith("-roast-date-ask"));
    expect(askId).toBeTruthy();

    const askEl = document.getElementById(askId!);
    expect(askEl?.tagName).toBe("P");
    expect(askEl?.textContent).toMatch(/can’t count/);
    expect(askEl?.querySelector("button")).toBeNull();

    const describedText = describedIds.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(describedText).toMatch(/Recommended/);
    expect(describedText).toMatch(/can’t count/);
    expect(describedText).not.toMatch(/Add date|Save anyway/);

    const activeStatus = initialStatuses.find((el) => /can’t count/.test(el.textContent ?? ""));
    expect(activeStatus).toBeTruthy();
    expect(activeStatus?.querySelector("button")).toBeNull();
    expect(screen.getByRole("button", { name: "Add date" }).closest('[role="status"], [role="alert"]')).toBeNull();
    expect(screen.getByRole("button", { name: "Save anyway" }).closest('[role="status"], [role="alert"]')).toBeNull();
  });
});

describe("ExportData.svelte ARIA relationships", () => {
  it("names the roast date radiogroup inside the Roasted fieldset and resolves aria-controls to the builder panel", async () => {
    fetchExportSummary.mockResolvedValue({
      data: {
        bags: [
          { state: "open", roast_date: "2026-12-01", count: 1 },
          { state: "sealed", roast_date: "2026-11-15", count: 1 },
        ],
        counts: { roasters: 1, origins: 1, tags: 2, orders: 0 },
      },
    });

    const { container } = render(ExportData, {
      props: {
        today: "2026-12-10",
      },
    });

    const toggle = screen.getByRole("button", { name: "Choose" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBeNull();
    expect(document.getElementById("export-builder")).toBeNull();

    await fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const controlsId = toggle.getAttribute("aria-controls");
    expect(controlsId).toBe("export-builder");
    const panel = document.getElementById(controlsId!);
    expect(panel).not.toBeNull();
    expect(panel!.tagName).toBe("DIV");

    const radiogroup = await screen.findByRole("radiogroup", { name: "Roast date range" });
    expect(radiogroup.getAttribute("aria-label")).toBe("Roast date range");
    expect(within(radiogroup).getAllByRole("radio")).toHaveLength(4);

    const roastedFieldset = screen.getByRole("group", { name: "Roasted" });
    expect(roastedFieldset.tagName).toBe("FIELDSET");
    expect(roastedFieldset.contains(radiogroup)).toBe(true);

    await fireEvent.click(within(radiogroup).getByRole("radio", { name: "Custom" }));
    const fromInput = within(roastedFieldset).getByLabelText(/^From\b/);
    const toInput = within(roastedFieldset).getByLabelText(/^To\b/);
    expect(fromInput).toBeTruthy();
    expect(toInput).toBeTruthy();
    expect(radiogroup.contains(fromInput)).toBe(false);
    expect(radiogroup.contains(toInput)).toBe(false);

    assertAllGroupsNamed(container);

    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBeNull();
    expect(document.getElementById("export-builder")).toBeNull();
  });
});

describe("TagManager.svelte ARIA relationships", () => {
  const [firstFamily] = FAMILIES;
  const sampleOptions = (): Options =>
    ({
      roasters: [],
      origins: [],
      tags: [
        { id: 10, kind: "tasting_note", name: "Blackberry", family: firstFamily, bags: 2 },
        { id: 11, kind: "tasting_note", name: "Mystery note", family: null, bags: 1 },
      ],
    }) as unknown as Options;

  it("omits aria-controls on collapsed family and row disclosure buttons and resolves them when expanded", async () => {
    localStorage.clear();
    render(TagManager, {
      props: {
        options: sampleOptions(),
        list: "tasting_note",
      },
    });

    const firstFamilyButton = within(
      screen.getByRole("heading", { name: new RegExp(`^${FAMILY_LABEL[firstFamily]}`) }),
    ).getByRole("button");
    const noFamilyButton = within(screen.getByRole("heading", { name: /^No family/ })).getByRole("button");

    expect(firstFamilyButton.getAttribute("aria-expanded")).toBe("false");
    expect(firstFamilyButton.getAttribute("aria-controls")).toBeNull();
    expect(document.getElementById(`family-notes-${firstFamily}`)).toBeNull();

    expect(noFamilyButton.getAttribute("aria-expanded")).toBe("true");
    const noFamilyControls = noFamilyButton.getAttribute("aria-controls");
    expect(noFamilyControls).toBe("family-notes-none");
    expect(document.getElementById(noFamilyControls!)?.tagName).toBe("UL");

    await fireEvent.click(firstFamilyButton);
    expect(firstFamilyButton.getAttribute("aria-expanded")).toBe("true");
    const firstFamilyControls = firstFamilyButton.getAttribute("aria-controls");
    expect(firstFamilyControls).toBe(`family-notes-${firstFamily}`);
    expect(document.getElementById(firstFamilyControls!)?.tagName).toBe("UL");

    const rowToggle = screen.getByRole("button", { name: /^Blackberry\b/ });
    expect(rowToggle.getAttribute("aria-expanded")).toBe("false");
    expect(rowToggle.getAttribute("aria-controls")).toBeNull();
    expect(document.getElementById("edit-10")).toBeNull();

    await fireEvent.click(rowToggle);
    expect(rowToggle.getAttribute("aria-expanded")).toBe("true");
    const editControls = rowToggle.getAttribute("aria-controls");
    expect(editControls).toBe("edit-10");
    expect(document.getElementById(editControls!)?.tagName).toBe("DIV");

    await fireEvent.click(rowToggle);
    expect(rowToggle.getAttribute("aria-expanded")).toBe("false");
    expect(rowToggle.getAttribute("aria-controls")).toBeNull();
    expect(document.getElementById("edit-10")).toBeNull();

    await fireEvent.click(firstFamilyButton);
    expect(firstFamilyButton.getAttribute("aria-expanded")).toBe("false");
    expect(firstFamilyButton.getAttribute("aria-controls")).toBeNull();
    expect(document.getElementById(`family-notes-${firstFamily}`)).toBeNull();
  });
});

describe("BagMenu.svelte ARIA relationships", () => {
  it("names role=menu popovers via bagFullTitle in BoardCard.svelte", () => {
    const bag = sampleBag({ id: 7, name: "Kamwangi AA" });
    render(BoardCard, {
      props: {
        bag,
        coffeeName: false,
      },
    });

    const expectedTitle = bagFullTitle(bag, false);
    const menu = screen.getByRole("menu", { name: expectedTitle });
    expect(menu.id).toBe("bag-menu-7");
    expect(menu.getAttribute("aria-labelledby")).toBe("bag-menu-title-7");

    const titleEl = document.getElementById("bag-menu-title-7");
    expect(titleEl).not.toBeNull();
    expect(titleEl!.tagName).toBe("P");
    expect(titleEl!.getAttribute("role")).toBe("presentation");
    expect(titleEl!.getAttribute("aria-hidden")).toBeNull();
    expect(titleEl!.textContent?.trim()).toBe(expectedTitle);
    for (const child of Array.from(menu.children)) {
      if (child === titleEl) {
        expect(child.getAttribute("role")).toBe("presentation");
      } else {
        expect(child.getAttribute("role")).toBe("menuitem");
      }
    }
  });
});
