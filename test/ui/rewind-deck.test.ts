import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const rewindCardMocks = vi.hoisted(() => ({
  canShareRewindCard: vi.fn(() => false),
  downloadRewindCardPng: vi.fn<() => Promise<void>>(),
  shareRewindCardPng: vi.fn<() => Promise<boolean>>(),
}));

vi.mock("../../src/lib/rewind-card", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/rewind-card")>();
  return {
    ...actual,
    canShareRewindCard: rewindCardMocks.canShareRewindCard,
    downloadRewindCardPng: rewindCardMocks.downloadRewindCardPng,
    shareRewindCardPng: rewindCardMocks.shareRewindCardPng,
  };
});

import RewindDeck from "../../src/components/RewindDeck.svelte";
import RewindUnavailable from "../../src/components/RewindUnavailable.svelte";
import type { Bag } from "../../src/lib/db/bags";
import type { SpendView } from "../../src/lib/db/pricing";
import { buildRewind } from "../../src/lib/rewind";
import { FAMILY_LABEL, FAMILY_TONE } from "../../src/lib/ui";
import { setKeyboardShortcutsEnabled } from "../../src/lib/shortcuts";
import { FAMILIES, type Family } from "../../src/shared/enums";

afterEach(() => {
  cleanup();
  setKeyboardShortcutsEnabled(true);
  rewindCardMocks.canShareRewindCard.mockReset().mockReturnValue(false);
  rewindCardMocks.downloadRewindCardPng.mockReset();
  rewindCardMocks.shareRewindCardPng.mockReset();
});

function sampleBags(): Bag[] {
  return [
    {
      id: 1,
      name: "Benti Nenka",
      state: "empty",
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
      roast_date: "2026-01-12",
      processing: [{ id: 10, name: "Washed", family: null }],
      varietals: [{ id: 20, name: "Heirloom", family: null }],
      tasting_notes: [
        { id: 30, name: "Jasmine", family: "pink" },
        { id: 31, name: "Peach", family: "stone" },
      ],
      freezes: [],
      days_frozen: 0,
      days_rested: null,
      opened_on: null,
      emptied_on: null,
      rest_at_open: null,
      days_open: null,
      order_id: null,
      item_cents: null,
      created_at: "2026-01-14 09:00:00",
      updated_at: "2026-01-14 09:00:00",
      roast_level: null,
      agtron: null,
      rest_days: null,
      roaster_rest_days: null,
      rest: null,
    },
    {
      id: 2,
      name: "Worka Chelbessa",
      state: "empty",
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
      roast_date: "2026-01-24",
      processing: [{ id: 10, name: "Washed", family: null }],
      varietals: [{ id: 20, name: "Heirloom", family: null }],
      tasting_notes: [{ id: 30, name: "Jasmine", family: "pink" }],
      freezes: [],
      days_frozen: 0,
      days_rested: null,
      opened_on: null,
      emptied_on: null,
      rest_at_open: null,
      days_open: null,
      order_id: null,
      item_cents: null,
      created_at: "2026-01-25 09:00:00",
      updated_at: "2026-01-25 09:00:00",
      roast_level: null,
      agtron: null,
      rest_days: null,
      roaster_rest_days: null,
      rest: null,
    },
    {
      id: 3,
      name: "La Pradera",
      state: "open",
      caffeine: "regular",
      decaf_method: null,
      low_caf_reason: null,
      product_url: null,
      image_key: null,
      region: null,
      producer: null,
      farm: null,
      roaster: { id: 2, name: "April" },
      origin: { id: 2, name: "Colombia" },
      amount_g: 300,
      roast_date: "2026-04-02",
      processing: [{ id: 11, name: "Natural", family: null }],
      varietals: [{ id: 21, name: "Pink Bourbon", family: null }],
      tasting_notes: [{ id: 32, name: "Blood Orange", family: "yellow" }],
      freezes: [],
      days_frozen: 0,
      days_rested: 24,
      opened_on: null,
      emptied_on: null,
      rest_at_open: null,
      days_open: null,
      order_id: null,
      item_cents: null,
      created_at: "2026-04-04 09:00:00",
      updated_at: "2026-04-04 09:00:00",
      roast_level: null,
      agtron: null,
      rest_days: null,
      roaster_rest_days: null,
      rest: null,
    },
    {
      id: 4,
      name: "El Paraiso",
      state: "sealed",
      caffeine: "regular",
      decaf_method: null,
      low_caf_reason: null,
      product_url: null,
      image_key: null,
      region: null,
      producer: null,
      farm: null,
      roaster: { id: 3, name: "H&S" },
      origin: { id: 2, name: "Colombia" },
      amount_g: 250,
      roast_date: "2026-07-10",
      processing: [{ id: 10, name: "Washed", family: null }],
      varietals: [{ id: 21, name: "Pink Bourbon", family: null }],
      tasting_notes: [{ id: 33, name: "Peach", family: "stone" }],
      freezes: [],
      days_frozen: 0,
      days_rested: 14,
      opened_on: null,
      emptied_on: null,
      rest_at_open: null,
      days_open: null,
      order_id: null,
      item_cents: null,
      created_at: "2026-07-12 09:00:00",
      updated_at: "2026-07-12 09:00:00",
      roast_level: null,
      agtron: null,
      rest_days: null,
      roaster_rest_days: null,
      rest: null,
    },
  ];
}

describe("RewindDeck", () => {
  it("renders the empty state when the year has no bags", () => {
    const report = buildRewind([], 2026, 200, 2026);
    render(RewindDeck, { props: { report } });
    expect(screen.getByText("No bags logged in 2026")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add bag" })).toBeTruthy();
  });

  it("supports month drill-down, roaster trivia reveal, keyboard navigation, and View all cards", async () => {
    const user = userEvent.setup();
    const report = buildRewind(sampleBags(), 2026, 200, 2026);
    render(RewindDeck, { props: { report } });

    expect(screen.getByText("Your year on the counter")).toBeTruthy();
    expect(screen.getByText(/1 \/ 8/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/2 \/ 8/)).toBeTruthy();
    expect(screen.getByText(/January was your biggest month/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "January: 2 bags" }));
    expect(screen.getByRole("link", { name: "Benti Nenka" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Worka Chelbessa" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("link", { name: "Benti Nenka" })).toBeNull();

    await user.keyboard("{ArrowRight}");
    expect(screen.getByText(/3 \/ 8/)).toBeTruthy();
    expect(screen.getByText("Who showed up most in 2026?")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Sey/ }));
    expect(screen.getByText(/Nailed it. Sey led/)).toBeTruthy();
    expect(screen.getByText(/Sey led your rotation/)).toBeTruthy();

    await user.click(screen.getByRole("switch", { name: "All cards" }));
    expect(screen.getByText("Your 2026 in coffee, itemized")).toBeTruthy();
    expect(screen.getByText(/single bag/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save receipt" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "All cards" }).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps pace description list items as direct children of each row div", async () => {
    window.history.replaceState(null, "", "/");
    const user = userEvent.setup();
    const report = buildRewind(sampleBags(), 2026, 200, 2026);
    render(RewindDeck, { props: { report } });

    await user.keyboard("{End}");
    const firstTerm = screen.getByText("Cups a day");
    const dl = firstTerm.closest("dl");
    expect(dl).toBeTruthy();

    const rows = [...dl!.children];
    expect(rows.length).toBe(3);
    for (const row of rows) {
      expect(row.tagName).toBe("DIV");
      expect(row.querySelector("div")).toBeNull();
      expect([...row.children].map((el) => el.tagName)).toEqual(["DT", "DD", "DD"]);
    }

    const items = [...dl!.querySelectorAll("dt, dd")];
    expect(items.length).toBe(9);
    for (const item of items) {
      expect(item.parentElement?.tagName).toBe("DIV");
      expect(item.parentElement?.parentElement).toBe(dl);
    }

    // First dd in DOM order is the metric value, followed by the secondary note
    const firstRowChildren = [...rows[0].children];
    expect(firstRowChildren[0].textContent).toBe("Cups a day");
    expect(firstRowChildren[1].textContent).toMatch(/^~/);
    expect(firstRowChildren[2].textContent).toBe("At 15g a cup");
  });

  it("renders the Step 5 persona header inline with a dominant-family chip and right-aligned flavor counts", () => {
    window.history.replaceState(null, "", "/?slide=flavors");
    const report = buildRewind(sampleBags(), 2026, 200, 2026);
    const { container, unmount } = render(RewindDeck, { props: { report } });

    const personaHeading = screen.getByRole("heading", { name: report.persona.title });
    const personaHeader = personaHeading.parentElement;
    expect(personaHeader).toBeTruthy();
    expect(personaHeader?.classList.contains("border-b")).toBe(true);
    expect(personaHeader?.classList.contains("border-line")).toBe(true);
    expect(personaHeader?.classList.contains("pb-5")).toBe(true);
    expect(personaHeader?.classList.contains("border")).toBe(false);
    expect(personaHeader?.classList.contains("rounded-md")).toBe(false);
    expect(personaHeader?.classList.contains("border-l-[3px]")).toBe(false);
    expect(personaHeader?.classList.contains("border-l-tone-bar")).toBe(false);
    expect(personaHeader?.classList.contains("bg-tone-bg")).toBe(false);
    expect(personaHeader?.classList.contains("text-tone-fg")).toBe(false);
    expect(personaHeading.classList.contains("text-ink")).toBe(true);
    expect(personaHeader?.querySelector("p")?.classList.contains("text-muted")).toBe(true);

    const dominant = report.persona.dominantFamily;
    expect(dominant).toBeTruthy();
    if (!dominant) throw new Error("Expected dominantFamily to be set");
    const personaChip = personaHeader?.querySelector<HTMLElement>(".chip");
    expect(personaChip).toBeTruthy();
    expect(personaChip?.textContent?.trim()).toBe(FAMILY_LABEL[dominant]);
    expect(personaChip?.classList.contains(`tone-${FAMILY_TONE[dominant]}`)).toBe(true);

    const familyGroup = container.querySelector<HTMLElement>('[role="group"][aria-label="Flavor families"]');
    expect(familyGroup).toBeTruthy();
    expect(familyGroup?.classList.contains("grid-cols-[max-content_1fr]")).toBe(true);
    const familyButtons = [...(familyGroup?.querySelectorAll("button") ?? [])];
    expect(familyButtons.length).toBeGreaterThan(0);
    for (const btn of familyButtons) {
      expect(btn.classList.contains("col-span-2")).toBe(true);
      expect(btn.classList.contains("grid-cols-subgrid")).toBe(true);
      const bar = btn.querySelector<HTMLElement>(".rewind-bar-x");
      expect(bar).toBeTruthy();
      expect(bar?.classList.contains("block")).toBe(true);
      const track = bar?.parentElement;
      expect(track?.classList.contains("flex-1")).toBe(true);
      expect(track?.classList.contains("min-w-0")).toBe(true);
      const count = track?.nextElementSibling;
      expect(count?.classList.contains("tabular-nums")).toBe(true);
      expect(count?.classList.contains("text-right")).toBe(true);
    }

    unmount();

    window.history.replaceState(null, "", "/?slide=flavors");
    const noDominantReport = {
      ...report,
      persona: { ...report.persona, dominantFamily: null },
    };
    render(RewindDeck, { props: { report: noDominantReport } });
    const neutralHeader = screen.getByRole("heading", { name: noDominantReport.persona.title }).parentElement;
    expect(neutralHeader?.classList.contains("border-b")).toBe(true);
    expect(neutralHeader?.classList.contains("border-line")).toBe(true);
    expect(neutralHeader?.querySelector(".chip")).toBeNull();
    expect(neutralHeader?.classList.contains("border-l-tone-bar")).toBe(false);
    expect(neutralHeader?.classList.contains("bg-tone-bg")).toBe(false);
  });

  it("renders the Step 9 receipt heading in one rewind-heading and vertically centers pace rows", async () => {
    window.history.replaceState(null, "", "/");
    const user = userEvent.setup();
    const report = buildRewind(sampleBags(), 2026, 200, 2026);
    const { container } = render(RewindDeck, { props: { report } });

    await user.keyboard("{End}");

    const heading = screen.getByRole("heading", { name: "Your 2026 in coffee, itemized" });
    expect(heading.classList.contains("rewind-heading")).toBe(true);
    expect(heading.classList.contains("rewind-mono")).toBe(false);
    expect(heading.classList.contains("text-rewind-stat")).toBe(false);
    expect(container.querySelector(".rewind-mono")).toBeNull();

    const dl = screen.getByText("Cups a day").closest("dl");
    expect(dl).toBeTruthy();
    for (const row of [...(dl?.children ?? [])]) {
      expect(row.classList.contains("items-center")).toBe(true);
      expect(row.classList.contains("items-baseline")).toBe(false);
      expect(row.classList.contains("min-h-[4.75rem]")).toBe(true);
      const value = row.children[1];
      expect(value.classList.contains("tabular-nums")).toBe(false);
    }
  });

  it("derives month button accessible names from DOM content without aria-label", async () => {
    window.history.replaceState(null, "", "/");
    const user = userEvent.setup();
    const base = sampleBags();
    const bags: Bag[] = [
      ...base,
      {
        ...base[2],
        id: 5,
        name: "Finca Takesi",
        roast_date: "2026-05-15",
        created_at: "2026-05-16 09:00:00",
        updated_at: "2026-05-16 09:00:00",
      },
      {
        ...base[3],
        id: 6,
        name: "Las Lajas",
        roast_date: "2026-05-22",
        created_at: "2026-05-23 09:00:00",
        updated_at: "2026-05-23 09:00:00",
      },
    ];
    const report = buildRewind(bags, 2026, 200, 2026);
    const { container } = render(RewindDeck, { props: { report } });

    await user.click(screen.getByRole("button", { name: "Next" }));

    const janBtn = screen.getByRole("button", { name: "January: 2 bags" });
    const aprBtn = screen.getByRole("button", { name: "April: 1 bag" });
    const mayBtn = screen.getByRole("button", { name: "May: 2 bags" });
    const julBtn = screen.getByRole("button", { name: "July: 1 bag" });

    for (const btn of [janBtn, aprBtn, mayBtn, julBtn]) {
      expect(btn.hasAttribute("aria-label")).toBe(false);
    }

    const monthBtns = container.querySelectorAll("button[data-month-btn]");
    expect(monthBtns.length).toBe(4);
    for (const btn of monthBtns) {
      expect(btn.hasAttribute("aria-label")).toBe(false);
    }

    await user.click(mayBtn);
    expect(screen.getByRole("link", { name: "Finca Takesi" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Las Lajas" })).toBeTruthy();
  });

  it("shows typical rest and finish stats only when dated bags exist", async () => {
    window.history.replaceState(null, "", "/");
    const user = userEvent.setup();
    const plain = buildRewind(sampleBags(), 2026, 200, 2026);
    const { unmount } = render(RewindDeck, { props: { report: plain } });
    await user.click(await screen.findByRole("switch", { name: "All cards" }));
    expect(screen.queryByText("Typical rest at opening")).toBeNull();
    expect(screen.queryByText("Typical days to finish")).toBeNull();
    unmount();
    window.history.replaceState(null, "", "/");

    const dated = sampleBags().map((b, i) => ({
      ...b,
      opened_on: "2026-05-01",
      emptied_on: "2026-05-10",
      rest_at_open: 10 + i * 2,
      days_open: 9,
    }));
    render(RewindDeck, { props: { report: buildRewind(dated, 2026, 200, 2026) } });
    await user.click(await screen.findByRole("switch", { name: "All cards" }));
    expect(screen.getByText("Typical rest at opening")).toBeTruthy();
    expect(screen.getByText("Typical days to finish")).toBeTruthy();
    expect(screen.getByText("Fastest finish")).toBeTruthy();
  });
});

it("puts the flavor bar and its list in family order, however many bags each has", () => {
  const [a, b] = sampleBags();
  const note = (id: number, family: Family) => ({ id, name: `Note ${id}`, family });
  const bags = [
    { ...a, tasting_notes: FAMILIES.map((f, i) => note(i + 1, f)).reverse() },
    { ...b, tasting_notes: [note(FAMILIES.length, "brown"), note(FAMILIES.indexOf("sweet") + 1, "sweet")] },
  ];
  const { container } = render(RewindDeck, { props: { report: buildRewind(bags, 2026, 200, 2026) } });
  const order = (group: Element) =>
    [...group.querySelectorAll("button")].map((el) =>
      FAMILIES.find((f) => el.className.split(" ").includes(`tone-${FAMILY_TONE[f]}`)),
    );
  const groups = [...container.querySelectorAll('.rewind-bar-x, [aria-label="Flavor families"]')]
    .map(order)
    .filter((g) => g.length);
  expect(groups.length).toBeGreaterThanOrEqual(2);
  for (const group of groups) expect(group).toEqual([...FAMILIES]);
});

it("keeps flavor spectrum segment focus rings unclipped with outer-edge rounding", () => {
  const { container } = render(RewindDeck, { props: { report: buildRewind(sampleBags(), 2026, 200, 2026) } });
  const bar = container.querySelector('[role="group"].rewind-bar-x');
  expect(bar).toBeTruthy();
  expect(bar!.classList.contains("overflow-hidden")).toBe(false);
  const segments = [...bar!.querySelectorAll("button")];
  expect(segments.length).toBeGreaterThan(0);
  for (const seg of segments) {
    expect(seg.classList.contains("relative")).toBe(true);
    expect(seg.classList.contains("first:rounded-s")).toBe(true);
    expect(seg.classList.contains("last:rounded-e")).toBe(true);
    expect(seg.classList.contains("focus-visible:z-10")).toBe(true);
  }
});

it("allows the flavor spectrum readout row to wrap without truncating default or active values", async () => {
  const user = userEvent.setup();
  const { container } = render(RewindDeck, { props: { report: buildRewind(sampleBags(), 2026, 200, 2026) } });
  const label = screen.getByText("Flavor spectrum");
  const row = label.parentElement!;

  expect(row.classList.contains("min-h-5")).toBe(true);
  expect(row.classList.contains("flex-wrap")).toBe(true);
  expect(row.classList.contains("gap-y-1")).toBe(true);
  expect(row.classList.contains("h-5")).toBe(false);
  expect(label.classList.contains("shrink-0")).toBe(false);

  const defaultValue = row.querySelector<HTMLSpanElement>(":scope > span.tabular-nums");
  expect(defaultValue).toBeTruthy();
  expect(defaultValue!.textContent).toMatch(/tasting note/);
  expect(defaultValue!.classList.contains("truncate")).toBe(false);

  const familyButton = container.querySelector<HTMLButtonElement>('[aria-label="Flavor families"] button')!;
  await user.click(familyButton);

  const activeGroup = row.querySelector<HTMLSpanElement>(":scope > span.inline-flex");
  expect(activeGroup).toBeTruthy();
  const activeDot = activeGroup!.querySelector<HTMLSpanElement>(":scope > span:first-child");
  const activeValue = activeGroup!.querySelector<HTMLSpanElement>(":scope > span:last-child");
  expect(activeDot?.classList.contains("shrink-0")).toBe(true);
  expect(activeValue).toBeTruthy();
  expect(activeValue!.textContent).toMatch(/,\s*\d+\s+bags?$/);
  expect(activeValue!.classList.contains("truncate")).toBe(false);
});

describe("RewindDeck keyboard", () => {
  it("moves between slides with arrow keys before anything is focused", async () => {
    window.history.replaceState(null, "", "/");
    const user = userEvent.setup();
    render(RewindDeck, { props: { report: buildRewind(sampleBags(), 2026, 200, 2026) } });

    await user.keyboard("{ArrowRight}");
    expect(screen.getByText(/2 \/ 8/)).toBeTruthy();
    await user.keyboard("{Home}");
    expect(screen.getByText(/1 \/ 8/)).toBeTruthy();
  });

  it("lets Space toggle the All cards switch instead of advancing", async () => {
    window.history.replaceState(null, "", "/");
    const user = userEvent.setup();
    render(RewindDeck, { props: { report: buildRewind(sampleBags(), 2026, 200, 2026) } });

    const allCardsSwitch = screen.getByRole("switch", { name: "All cards" });
    allCardsSwitch.focus();
    await user.keyboard(" ");
    expect(allCardsSwitch.getAttribute("aria-checked")).toBe("true");
  });

  it("respects keyboard_shortcuts_enabled for Space while keeping arrow keys", async () => {
    window.history.replaceState(null, "", "/");
    const user = userEvent.setup();
    setKeyboardShortcutsEnabled(false);
    const report = buildRewind(sampleBags(), 2026, 200, 2026);
    const { container } = render(RewindDeck, { props: { report } });

    const nextBtn = screen.getByRole("button", { name: "Next" });
    expect(nextBtn.getAttribute("aria-keyshortcuts")).toBe("ArrowRight");

    // Move focus inside the deck onto the slide heading
    const heading = container.querySelector<HTMLElement>("article h2[tabindex='-1']")!;
    heading.focus();

    // Space does not advance slides when shortcuts are off
    await user.keyboard(" ");
    expect(screen.getByText(/1 \/ 8/)).toBeTruthy();

    // ArrowRight, ArrowLeft, End, and Home still work inside the deck
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText(/2 \/ 8/)).toBeTruthy();

    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText(/1 \/ 8/)).toBeTruthy();

    await user.keyboard("{End}");
    expect(screen.getByText(/8 \/ 8/)).toBeTruthy();

    await user.keyboard("{Home}");
    expect(screen.getByText(/1 \/ 8/)).toBeTruthy();

    // Turning shortcuts back on enables Space on non-interactive deck elements
    setKeyboardShortcutsEnabled(true);
    await user.keyboard(" ");
    expect(screen.getByText(/2 \/ 8/)).toBeTruthy();
  });
});

function sampleSpend(overrides: Partial<SpendView> = {}): SpendView {
  const best = {
    box: false,
    id: 1,
    name: "Benti Nenka",
    roast_date: null,
    amount_g: 250,
    item_cents: 2400,
    order_id: 1,
    roaster_id: 1,
    roaster: "Sey",
    cost_cents: 2400,
    cost_per_100g_cents: 960,
  };
  return {
    year: "2026",
    total: 4800,
    orders: 2,
    pricedBags: 2,
    per100: 960,
    extrasShare: 0,
    months: [],
    sellers: [],
    roasterSpend: [],
    roasters: [],
    box: { orders: 0, spent: 0, bags: 0, per100: 0, extrasShare: 0 },
    oneOff: { orders: 2, spent: 4800, bags: 2, per100: 960, extrasShare: 0 },
    best,
    priciest: null,
    ...overrides,
  };
}

describe("RewindDeck receipt spend and signoff", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("computes Cost per cup from spend.per100, qualifies partial pricing, and hides it when per100 is zero", () => {
    window.history.replaceState(null, "", "/?slide=keepsake");
    const base = sampleBags();
    const tenBags: Bag[] = Array.from({ length: 10 }, (_, i) => ({
      ...base[i % base.length],
      id: i + 1,
      roast_date: `2026-${String((i % 10) + 1).padStart(2, "0")}-10`,
    }));
    const report = buildRewind(tenBags, 2026, 200, 2026);

    // Partial pricing: 2 priced bags out of 10 total bags
    const { unmount } = render(RewindDeck, {
      props: { report, spend: sampleSpend({ total: 4800, pricedBags: 2, per100: 960 }) },
    });
    const costTerm = screen.getByText("Cost per cup");
    const costRow = costTerm.closest("div")!;
    expect([...costRow.children].map((el) => el.textContent)).toEqual(["Cost per cup", "$1.44", "From 2 priced bags"]);
    unmount();

    // Full pricing: all 10 bags priced
    window.history.replaceState(null, "", "/?slide=keepsake");
    const full = render(RewindDeck, {
      props: { report, spend: sampleSpend({ total: 24000, pricedBags: 10, per100: 960 }) },
    });
    const fullCostRow = screen.getByText("Cost per cup").closest("div")!;
    expect([...fullCostRow.children].map((el) => el.textContent)).toEqual([
      "Cost per cup",
      "$1.44",
      "From the prices you logged",
    ]);
    full.unmount();

    // Zero-gram order: per100 is 0 -> Cost per cup row is hidden
    window.history.replaceState(null, "", "/?slide=keepsake");
    render(RewindDeck, {
      props: { report, spend: sampleSpend({ total: 4800, pricedBags: 2, per100: 0 }) },
    });
    expect(screen.queryByText("Cost per cup")).toBeNull();
  });

  it("renders pace summary figures with proportional numerals instead of tabular-nums", () => {
    window.history.replaceState(null, "", "/?slide=keepsake");
    const base = sampleBags();
    const tenBags: Bag[] = Array.from({ length: 10 }, (_, i) => ({
      ...base[i % base.length],
      id: i + 1,
      roast_date: `2026-${String((i % 10) + 1).padStart(2, "0")}-10`,
    }));
    const report = buildRewind(tenBags, 2026, 200, 2026);

    render(RewindDeck, {
      props: { report, spend: sampleSpend({ total: 24000, pricedBags: 10, per100: 960 }) },
    });

    for (const label of ["Cups a day", "Cost per cup"]) {
      const row = screen.getByText(label).closest("div")!;
      const valueEl = row.children[1];
      expect(valueEl.classList.contains("tabular-nums")).toBe(false);
      expect(valueEl.classList.contains("col-start-2")).toBe(true);
      expect(valueEl.classList.contains("whitespace-nowrap")).toBe(true);
      expect(valueEl.classList.contains("text-rewind-figure")).toBe(true);
    }
  });

  it("includes rounded spend in Copy summary and fallback textarea only when spend is present", async () => {
    const user = userEvent.setup();
    const report = buildRewind(sampleBags(), 2026, 200, 2026);
    const spend = sampleSpend({ total: 306_250, pricedBags: 4, per100: 960 });

    const writeText = vi.fn().mockResolvedValue(undefined);
    const originalClipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    try {
      window.history.replaceState(null, "", "/?slide=keepsake");
      const first = render(RewindDeck, { props: { report, spend } });
      await user.click(screen.getByRole("button", { name: "Copy summary" }));
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).toContain("Spent: $3,063");
      first.unmount();

      writeText.mockClear();
      window.history.replaceState(null, "", "/?slide=keepsake");
      const withoutSpend = render(RewindDeck, { props: { report } });
      await user.click(screen.getByRole("button", { name: "Copy summary" }));
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).not.toContain("Spent:");
      withoutSpend.unmount();

      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
        configurable: true,
      });
      window.history.replaceState(null, "", "/?slide=keepsake");
      render(RewindDeck, { props: { report, spend } });
      await user.click(screen.getByRole("button", { name: "Copy summary" }));
      const textarea = screen.getByRole("textbox", { name: "Rewind summary text" }) as HTMLTextAreaElement;
      expect(textarea.value).toContain("Spent: $3,063");
    } finally {
      Object.defineProperty(navigator, "clipboard", {
        value: originalClipboard,
        configurable: true,
      });
    }
  });

  it("renders archival signoff copy for past years and next-year copy for the current year", () => {
    const bags2025 = sampleBags().map((b) => ({
      ...b,
      roast_date: b.roast_date?.replace(/^2026/, "2025") ?? null,
      created_at: b.created_at.replace(/^2026/, "2025"),
      updated_at: b.updated_at.replace(/^2026/, "2025"),
    }));

    window.history.replaceState(null, "", "/?slide=keepsake");
    const pastReport = buildRewind(bags2025, 2025, 200, 2026);
    const past = render(RewindDeck, { props: { report: pastReport } });
    expect(screen.getByText("That was 2025")).toBeTruthy();
    expect(screen.queryByText("See you in 2026")).toBeNull();
    expect(screen.queryByText(/first bag you log in January/)).toBeNull();
    past.unmount();

    window.history.replaceState(null, "", "/?slide=keepsake");
    const currentReport = buildRewind(sampleBags(), 2026, 200, 2026);
    render(RewindDeck, { props: { report: currentReport } });
    expect(screen.getByText("See you in 2027")).toBeTruthy();
    expect(screen.getByText(/first bag you log in January/)).toBeTruthy();
  });

  it("keeps focus on Save receipt during pending work, ignores duplicate clicks, and updates the pre-mounted alert", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/?slide=keepsake");
    const report = buildRewind(sampleBags(), 2026, 200, 2026);

    let resolveFirst!: () => void;
    rewindCardMocks.downloadRewindCardPng.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    render(RewindDeck, { props: { report } });

    const alertNode = screen.getByRole("alert");
    expect(alertNode.textContent).toBe("");
    expect(alertNode.getAttribute("aria-live")).toBe("assertive");
    expect(alertNode.getAttribute("aria-atomic")).toBe("true");
    expect(alertNode.classList.contains("empty:hidden")).toBe(true);

    const saveBtn = screen.getByRole("button", { name: "Save receipt" }) as HTMLButtonElement;
    saveBtn.focus();
    await user.click(saveBtn);

    expect(saveBtn.disabled).toBe(false);
    expect(saveBtn.getAttribute("aria-disabled")).toBe("true");
    expect(saveBtn.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(saveBtn);

    await user.click(saveBtn);
    expect(rewindCardMocks.downloadRewindCardPng).toHaveBeenCalledTimes(1);

    resolveFirst();
    await waitFor(() => {
      expect(saveBtn.getAttribute("aria-disabled")).toBeNull();
      expect(saveBtn.getAttribute("aria-busy")).toBe("false");
    });
    expect(document.activeElement).toBe(saveBtn);
    expect(screen.getByRole("status").textContent).toContain("Saved off-roast-rewind-2026.png.");
    expect(screen.getByRole("alert")).toBe(alertNode);
    expect(alertNode.textContent).toBe("");

    let rejectSecond!: (err: Error) => void;
    rewindCardMocks.downloadRewindCardPng.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          rejectSecond = reject;
        }),
    );

    await user.click(saveBtn);
    expect(saveBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(saveBtn);

    rejectSecond(new Error("canvas failed"));
    await waitFor(() => {
      expect(saveBtn.getAttribute("aria-disabled")).toBeNull();
      expect(alertNode.textContent).toBe("Could not make the receipt image in this browser. Try Copy summary instead.");
    });
    expect(screen.getByRole("alert")).toBe(alertNode);
    expect(document.activeElement).toBe(saveBtn);
  });

  it("keeps focus on Share receipt, restores focus if blurred to body, does not steal focus, and updates the pre-mounted alert", async () => {
    const user = userEvent.setup();
    rewindCardMocks.canShareRewindCard.mockReturnValue(true);
    window.history.replaceState(null, "", "/?slide=keepsake");
    const report = buildRewind(sampleBags(), 2026, 200, 2026);

    let resolveShare!: (shared: boolean) => void;
    rewindCardMocks.shareRewindCardPng.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveShare = resolve;
        }),
    );

    render(RewindDeck, { props: { report } });

    const alertNode = screen.getByRole("alert");
    expect(alertNode.textContent).toBe("");

    const shareBtn = screen.getByRole("button", { name: "Share receipt" }) as HTMLButtonElement;
    const saveBtn = screen.getByRole("button", { name: "Save receipt" }) as HTMLButtonElement;
    const copyBtn = screen.getByRole("button", { name: "Copy summary" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);

    shareBtn.focus();
    await user.click(shareBtn);

    expect(shareBtn.disabled).toBe(false);
    expect(shareBtn.getAttribute("aria-disabled")).toBe("true");
    expect(shareBtn.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(shareBtn);

    await user.click(shareBtn);
    expect(rewindCardMocks.shareRewindCardPng).toHaveBeenCalledTimes(1);

    // Simulate a native share sheet blurring focus back to document.body
    shareBtn.blur();
    expect(document.activeElement).toBe(document.body);

    resolveShare(true);
    await waitFor(() => {
      expect(shareBtn.getAttribute("aria-disabled")).toBeNull();
      expect(document.activeElement).toBe(shareBtn);
    });
    expect(screen.getByRole("status").textContent).toContain("Receipt shared.");

    // Error updates the same pre-mounted alert node and keeps focus
    rewindCardMocks.shareRewindCardPng.mockRejectedValueOnce(new Error("share failed"));
    await user.click(shareBtn);
    await waitFor(() => {
      expect(alertNode.textContent).toBe("Could not open the share sheet. Try Save receipt instead.");
    });
    expect(screen.getByRole("alert")).toBe(alertNode);
    expect(document.activeElement).toBe(shareBtn);

    // If the user moves focus elsewhere while pending, completion must not steal focus
    let resolveThird!: (shared: boolean) => void;
    rewindCardMocks.shareRewindCardPng.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveThird = resolve;
        }),
    );
    await user.click(shareBtn);
    copyBtn.focus();
    expect(document.activeElement).toBe(copyBtn);

    resolveThird(false);
    await waitFor(() => {
      expect(shareBtn.getAttribute("aria-disabled")).toBeNull();
    });
    expect(document.activeElement).toBe(copyBtn);
  });
});

describe("RewindUnavailable", () => {
  it("renders the disabled state with links to Settings, Stats, and Help", () => {
    render(RewindUnavailable, { props: { reason: "disabled" } });

    expect(screen.getByRole("heading", { level: 1, name: "Off Roast Rewind" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Yearly Rewind is turned off" })).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("link", { name: "Open Settings" }).getAttribute("href")).toBe("/settings/app#rewind");
    expect(screen.getByRole("link", { name: "Back to Stats" }).getAttribute("href")).toBe("/stats");
    const helpLink = screen.getByRole("link", { name: "How Rewind works" });
    expect(helpLink.getAttribute("href")).toBe("/help/rewind");
    expect(helpLink.classList.contains("inline-flex")).toBe(true);
    expect(helpLink.classList.contains("items-center")).toBe(true);
    expect(helpLink.classList.contains("pointer-coarse:min-h-11")).toBe(true);
  });

  it("renders the insufficient history state with remaining days and progress bar", () => {
    const { container } = render(RewindUnavailable, { props: { reason: "insufficient_history", daysRemaining: 12 } });

    expect(screen.getByRole("heading", { level: 2, name: "Rewind unlocks after 30 full days of roasts" })).toBeTruthy();
    expect(screen.getByText(/12 days to go based on your oldest logged roast/)).toBeTruthy();
    const progress = screen.getByRole("progressbar", { name: "19 of 31 days" });
    expect(progress.getAttribute("aria-valuenow")).toBe("19");
    expect(progress.getAttribute("aria-valuemax")).toBe("31");
    expect(container.textContent).toContain("19 of 31 days, 12 days to go");
    expect(screen.getByRole("link", { name: "Add a bag" }).getAttribute("href")).toBe("/add");
    expect(screen.getByRole("link", { name: "Back to Stats" }).getAttribute("href")).toBe("/stats");
    const helpLink = screen.getByRole("link", { name: "How Rewind works" });
    expect(helpLink.getAttribute("href")).toBe("/help/rewind");
    expect(helpLink.classList.contains("inline-flex")).toBe(true);
    expect(helpLink.classList.contains("items-center")).toBe(true);
    expect(helpLink.classList.contains("pointer-coarse:min-h-11")).toBe(true);
  });

  it("uses singular day wording when 1 day remains", () => {
    const { container } = render(RewindUnavailable, { props: { reason: "insufficient_history", daysRemaining: 1 } });

    expect(screen.getByText(/1 day to go based on your oldest logged roast/)).toBeTruthy();
    expect(container.textContent).toContain("30 of 31 days, 1 day to go");
  });

  it("explains missing roast dates without a progress bar when daysRemaining is null", () => {
    render(RewindUnavailable, { props: { reason: "insufficient_history", daysRemaining: null } });

    expect(screen.getByText(/Add a bag with a roast date to start the clock/)).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("link", { name: "Add a bag" }).getAttribute("href")).toBe("/add");
  });
});
