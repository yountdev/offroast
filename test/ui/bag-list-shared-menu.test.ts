import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import BagList from "../../src/components/bags/BagList.svelte";
import type { Bag } from "../../src/lib/db/bags";
import { bagFullTitle } from "../../src/shared/bag-title";
import { actions as rawActions } from "../helpers/astro-actions";
import { flushMicrotasks } from "../helpers/timing";

beforeAll(async () => {
  await import("../../src/scripts/bag-actions");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const makeBag = (over: Partial<Bag> = {}): Bag => ({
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
  varietals: [{ id: 2, name: "SL28", family: null }],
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

function dispatchToggle(popover: HTMLElement, newState: "open" | "closed", source?: HTMLElement | null) {
  const event = new Event("toggle") as Event & { newState: string; oldState: string; source?: Element | null };
  event.newState = newState;
  event.oldState = newState === "open" ? "closed" : "open";
  if (source !== undefined) event.source = source;
  popover.dispatchEvent(event);
}

describe("BagList responsive views and shared popover menu", () => {
  it("renders mobile cards, desktop rows, and a single shared [data-bag-menu] popover", () => {
    const bags = [
      makeBag({ id: 1, name: "Sealed Lot", state: "sealed" }),
      makeBag({ id: 2, name: "Open Lot", state: "open" }),
      makeBag({ id: 3, name: "Frozen Lot", state: "frozen" }),
      makeBag({ id: 4, name: "Empty Lot", state: "empty", days_rested: null }),
    ];
    const { container } = render(BagList, { props: { bags, menu: true } });

    expect(container.querySelectorAll("tr[data-bag-row]")).toHaveLength(4);
    expect(container.querySelectorAll("li[data-bag-card]")).toHaveLength(4);
    const menus = container.querySelectorAll("[data-bag-menu]");
    expect(menus).toHaveLength(1);
    expect(menus[0]?.id).toBe("bag-menu");
    expect(menus[0]?.getAttribute("role")).toBe("menu");
    expect(menus[0]?.children).toHaveLength(0);

    for (const selector of [
      "[data-bag-cards] [data-bag-menu-button]",
      "table[data-bag-table] [data-bag-menu-button]",
    ]) {
      const buttons = [...container.querySelectorAll<HTMLButtonElement>(selector)];
      expect(buttons).toHaveLength(4);
      for (const [i, btn] of buttons.entries()) {
        expect(btn.getAttribute("popovertarget")).toBe("bag-menu");
        expect(btn.getAttribute("aria-expanded")).toBe("false");
        expect(btn.dataset.bagId).toBe(String(bags[i].id));
        expect(btn.dataset.bagState).toBe(bags[i].state);
        expect(btn.dataset.bagName).toBe(bagFullTitle(bags[i]));
        expect(btn.dataset.hasFrozenDoses).toBe("false");
      }
    }
  });

  it("populates menuitem actions across all bag states and toggles aria-expanded on open, switch, and close", () => {
    const bags = [
      makeBag({ id: 1, name: "Sealed Bag", state: "sealed" }),
      makeBag({ id: 2, name: "Open Bag", state: "open" }),
      makeBag({
        id: 3,
        name: "Dosed Open Bag",
        state: "open",
        freezes: [{ id: 1, mode: "doses", state_before: "open", started_on: "2026-12-01", ended_on: null }],
      }),
      makeBag({ id: 4, name: "Frozen Bag", state: "frozen" }),
      makeBag({ id: 5, name: "Empty Bag", state: "empty", days_rested: null }),
    ];
    const { container } = render(BagList, { props: { bags, menu: true } });
    const popover = container.querySelector<HTMLElement>("#bag-menu")!;
    const desktopTriggers = [
      ...container.querySelectorAll<HTMLButtonElement>("table[data-bag-table] [data-bag-menu-button]"),
    ];
    const mobileTriggers = [
      ...container.querySelectorAll<HTMLButtonElement>("[data-bag-cards] [data-bag-menu-button]"),
    ];
    const allTriggers = [...mobileTriggers, ...desktopTriggers];

    const expected: Record<number, { actions: string[]; labels: string[] }> = {
      0: { actions: ["open", "freeze", "empty"], labels: ["Open", "Freeze", "Mark empty"] },
      1: {
        actions: ["seal", "freeze", "freeze-doses", "empty"],
        labels: ["Mark sealed", "Freeze bag", "Freeze doses", "Mark empty"],
      },
      2: { actions: ["thaw-doses", "empty"], labels: ["Thaw doses", "Mark empty"] },
      3: {
        actions: ["thaw"],
        labels: ["Thaw"],
      },
      4: { actions: ["open", "seal"], labels: ["Reopen", "Mark sealed"] },
    };

    for (const triggers of [mobileTriggers, desktopTriggers]) {
      for (let i = 0; i < bags.length; i++) {
        triggers[i].click();
        dispatchToggle(popover, "open");

        // Only the active trigger has aria-expanded="true"
        for (const trigger of allTriggers) {
          expect(trigger.getAttribute("aria-expanded")).toBe(String(trigger === triggers[i]));
        }

        const fullName = bagFullTitle(bags[i]);
        const titleEl = popover.querySelector(".bag-menu-title");
        expect(titleEl).not.toBeNull();
        expect(titleEl?.tagName).toBe("P");
        expect(titleEl?.getAttribute("role")).toBe("presentation");
        expect(titleEl?.getAttribute("aria-hidden")).toBeNull();
        expect(titleEl?.textContent).toBe(fullName);
        expect(screen.getByRole("menu", { name: fullName })).toBe(popover);
        expect(popover.getAttribute("aria-labelledby")).toBe(titleEl?.id);
        for (const child of Array.from(popover.children)) {
          if (child === titleEl) {
            expect(child.getAttribute("role")).toBe("presentation");
          } else {
            expect(child.getAttribute("role")).toBe("menuitem");
          }
        }
        const items = [...popover.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
        expect(items.map((el) => el.dataset.bagAction)).toEqual(expected[i].actions);
        expect(items.map((el) => el.textContent?.trim())).toEqual(expected[i].labels);
        for (const item of items) {
          expect(item.dataset.id).toBe(String(bags[i].id));
          expect(item.dataset.prevState).toBe(bags[i].state);
          expect(item.dataset.bagName).toBe(fullName);
        }
        expect(document.activeElement).toBe(items[0]);
      }
    }

    // Keyboard navigation works on the populated shared menu
    const activeItems = [...popover.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    activeItems[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(activeItems[1]);
    activeItems[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(document.activeElement).toBe(activeItems[0]);
    activeItems[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(activeItems[activeItems.length - 1]);
    activeItems[activeItems.length - 1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(activeItems[0]);

    // Closing resets aria-expanded on the active trigger
    dispatchToggle(popover, "closed");
    for (const trigger of allTriggers) {
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
    }
  });

  it("hides the shared popover and resets aria-expanded on non-board routes when an action succeeds", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.update = vi.fn().mockResolvedValue({ data: { id: 1, state: "open" } });

    const { container } = render(BagList, {
      props: { bags: [makeBag({ id: 1, name: "Finca La Soledad Bourbon", state: "sealed" })], menu: true },
    });
    expect(document.querySelector("[data-board]")).toBeNull();

    const popover = container.querySelector<HTMLElement>("#bag-menu")!;
    const trigger = container.querySelector<HTMLButtonElement>("[data-bag-cards] [data-bag-menu-button]")!;
    const hidePopover = vi.fn(() => {
      dispatchToggle(popover, "closed");
    });
    popover.hidePopover = hidePopover;

    trigger.click();
    dispatchToggle(popover, "open");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    const openItem = popover.querySelector<HTMLButtonElement>('button[data-bag-action="open"]')!;
    openItem.click();

    await vi.waitFor(() => expect(rawActions.bags.update).toHaveBeenCalledOnce());
    await flushMicrotasks();

    expect(hidePopover).toHaveBeenCalledOnce();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps the menu shut until the list redraws, so a change can't be sent twice", async () => {
    vi.spyOn(location, "reload").mockImplementation(() => {});
    rawActions.bags.update = vi.fn().mockResolvedValue({ data: { id: 1, state: "open" } });
    const { container } = render(BagList, { props: { bags: [makeBag()], menu: true } });
    const popover = container.querySelector<HTMLElement>("#bag-menu")!;
    const trigger = container.querySelector<HTMLButtonElement>("[data-bag-cards] [data-bag-menu-button]")!;
    popover.hidePopover = () => dispatchToggle(popover, "closed");

    trigger.click();
    dispatchToggle(popover, "open");
    popover.querySelector<HTMLButtonElement>('button[data-bag-action="open"]')!.click();
    await vi.waitFor(() => expect(trigger.getAttribute("aria-disabled")).toBe("true"));

    const again = new MouseEvent("click", { bubbles: true, cancelable: true });
    trigger.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(true);
  });
});
