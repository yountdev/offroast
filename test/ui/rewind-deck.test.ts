import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import RewindDeck from "../../src/components/RewindDeck.svelte";
import type { Bag } from "../../src/lib/db/bags";
import { buildRewind } from "../../src/lib/rewind";
import { FAMILY_TONE } from "../../src/lib/ui";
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
    expect(screen.getByText("Your 2026 in coffee")).toBeTruthy();
    expect(screen.getByText(/single bag/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save receipt" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "All cards" }).getAttribute("aria-checked")).toBe("true");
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
  const bags = [{ ...a, tasting_notes: FAMILIES.map((f, i) => note(i + 1, f)).reverse() }, { ...b, tasting_notes: [note(FAMILIES.length, "brown"), note(FAMILIES.indexOf("sweet") + 1, "sweet")] }];
  const { container } = render(RewindDeck, { props: { report: buildRewind(bags, 2026, 200, 2026) } });
  const order = (group: Element) => [...group.querySelectorAll("button")].map((el) => FAMILIES.find((f) => el.className.split(" ").includes(`tone-${FAMILY_TONE[f]}`)));
  const groups = [...container.querySelectorAll('.rewind-bar-x, [aria-label="Flavor families"]')].map(order).filter((g) => g.length);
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
