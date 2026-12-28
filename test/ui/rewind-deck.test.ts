import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import RewindDeck from "../../src/components/RewindDeck.svelte";
import type { Bag } from "../../src/lib/db/bags";
import { buildRewind } from "../../src/lib/rewind";
import { FAMILY_LABEL, FAMILY_TONE } from "../../src/lib/ui";
import { setKeyboardShortcutsEnabled } from "../../src/lib/shortcuts";
import { FAMILIES, type Family } from "../../src/shared/enums";

afterEach(() => {
  cleanup();
  setKeyboardShortcutsEnabled(true);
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
      expect(value.classList.contains("tabular-nums")).toBe(true);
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
