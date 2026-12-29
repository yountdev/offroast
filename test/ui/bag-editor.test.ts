import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BagEditor from "../../src/components/bags/BagEditor.svelte";
import type { Bag } from "../../src/lib/db/bags";
import { actions } from "../helpers/astro-actions";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 10, 12));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function bag(overrides: Partial<Bag>): Bag {
  return {
    id: 1,
    name: "Kamwangi AA",
    state: "sealed",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: null,
    image_key: null,
    region: null,
    producer: null,
    farm: null,
    roaster: null,
    origin: null,
    amount_g: 250,
    roast_date: "2026-11-01",
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [],
    days_frozen: 0,
    days_rested: null,
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    roast_level: null,
    agtron: null,
    rest_days: null,
    roaster_rest_days: null,
    rest: null,
    order_id: null,
    item_cents: null,
    created_at: "2026-11-01 09:00:00",
    updated_at: "2026-11-01 09:00:00",
    ...overrides,
  };
}

const frozenFrom = (state_before: "sealed" | "open", overrides: Partial<Bag> = {}) =>
  bag({
    state: "frozen",
    freezes: [{ id: 1, started_on: "2026-12-01", ended_on: null, state_before }],
    ...overrides,
  });

const setup = (b: Bag) => render(BagEditor, { props: { bag: b, today: "2026-12-10" } });
const section = () => screen.queryByRole("heading", { name: "History" });
const rowLabels = () =>
  [...(section()?.parentElement?.querySelectorAll("li > .chip") ?? [])].map((el) => el.textContent);

function dispatchToggle(popover: HTMLElement, newState: "open" | "closed") {
  const event = new Event("toggle") as Event & { newState: string; oldState: string };
  event.newState = newState;
  event.oldState = newState === "open" ? "closed" : "open";
  popover.dispatchEvent(event);
}

describe("header actions and overflow menu", () => {
  it("shows at most one primary button, at most four controls, and shared menu items without duplicates", () => {
    const cases: Array<{
      bag: Bag;
      primary: string | null;
      menuLabels: string[];
      controlCount: number;
    }> = [
      { bag: bag({ state: "sealed" }), primary: "Open bag", menuLabels: ["Freeze", "Mark empty"], controlCount: 4 },
      {
        bag: bag({ state: "open" }),
        primary: null,
        menuLabels: ["Mark sealed", "Freeze bag", "Freeze doses", "Mark empty"],
        controlCount: 3,
      },
      {
        bag: bag({
          state: "open",
          freezes: [{ id: 1, mode: "doses", started_on: "2026-12-01", ended_on: null, state_before: "open" }],
        }),
        primary: null,
        menuLabels: ["Thaw doses", "Mark empty"],
        controlCount: 3,
      },
      {
        bag: bag({ state: "empty" }),
        primary: null,
        menuLabels: ["Reopen", "Mark sealed"],
        controlCount: 3,
      },
    ];

    for (const c of cases) {
      const { container } = setup(c.bag);
      const trigger = screen.getByRole("button", { name: "Actions for Kamwangi AA" });
      const controlsRow = trigger.parentElement!;
      expect(controlsRow.children).toHaveLength(c.controlCount);

      const primaryButtons = [...controlsRow.querySelectorAll("button.btn:not(.btn-quiet)")];
      expect(primaryButtons.map((b) => b.textContent?.trim())).toEqual(c.primary ? [c.primary] : []);

      expect(screen.getByRole("button", { name: "Add note" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Edit" })).toBeTruthy();

      const menu = screen.getByRole("menu", { name: "Kamwangi AA" });
      const titleId = menu.getAttribute("aria-labelledby");
      expect(titleId).toBe(`bag-detail-menu-${c.bag.id}-title`);
      const titleEl = document.getElementById(titleId!);
      expect(titleEl).not.toBeNull();
      expect(titleEl!.tagName).toBe("P");
      expect(titleEl!.classList.contains("bag-menu-title")).toBe(true);
      expect(titleEl!.getAttribute("role")).toBe("presentation");
      expect(titleEl!.getAttribute("aria-hidden")).toBeNull();
      expect(titleEl!.textContent?.trim()).toBe("Kamwangi AA");
      for (const child of Array.from(menu.children)) {
        if (child === titleEl) {
          expect(child.getAttribute("role")).toBe("presentation");
        } else {
          expect(child.getAttribute("role")).toBe("menuitem");
        }
      }
      const items = within(menu).getAllByRole("menuitem");
      expect(items.map((el) => el.textContent?.trim())).toEqual(c.menuLabels);
      if (c.primary) {
        expect(items.map((el) => el.textContent?.trim())).not.toContain(c.primary);
      }

      if (c.bag.freezes.some((f) => f.mode === "doses")) {
        expect(rowLabels()).toContain("Frozen doses");
      }
      expect(container.querySelectorAll('[role="menu"]')).toHaveLength(1);
      cleanup();
    }
  });

  it("offers only Thaw for a frozen bag, with no empty menu", () => {
    const { container } = setup(frozenFrom("sealed"));
    const row = screen.getByRole("button", { name: "Thaw" }).parentElement!;
    expect([...row.children].map((el) => el.textContent?.trim())).toEqual(["Thaw", "Add note", "Edit"]);
    expect(container.querySelector('[role="menu"]')).toBeNull();
  });

  it("supports keyboard navigation and restores focus on Escape and close", async () => {
    setup(bag({ state: "open" }));
    const trigger = screen.getByRole("button", { name: "Actions for Kamwangi AA" });
    const menu = screen.getByRole("menu", { name: "Kamwangi AA" });
    const items = within(menu).getAllByRole("menuitem");

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    dispatchToggle(menu, "open");
    await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
    expect(document.activeElement).toBe(items[0]);

    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(items[1]);

    items[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(items[items.length - 1]);

    items[items.length - 1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(items[0]);

    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(items[items.length - 1]);

    items[items.length - 1].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(document.activeElement).toBe(items[0]);

    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
    expect(document.activeElement).toBe(trigger);

    dispatchToggle(menu, "open");
    await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
    expect(document.activeElement).toBe(items[0]);
    dispatchToggle(menu, "closed");
    await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
    expect(document.activeElement).toBe(trigger);
  });
});

describe("lifecycle transitions, tones, and undo", () => {
  const queued = () => JSON.parse(sessionStorage.getItem("offroast-toast") ?? "null");

  it.each([
    ["Freeze", bag({ state: "sealed" }), "frozen", { type: "thaw", id: 1 }],
    ["Freeze bag", bag({ state: "open" }), "frozen", { type: "thaw", id: 1 }],
    ["Freeze doses", bag({ state: "open" }), "frozen", { type: "thaw", id: 1 }],
  ] as const)("offers Undo and frozen tone after %s", async (label, b, tone, undo) => {
    sessionStorage.clear();
    vi.spyOn(location, "reload").mockImplementation(() => {});
    actions.bags.freeze = vi.fn().mockResolvedValue({ data: {} });
    setup(b);
    await fireEvent.click(screen.getByRole("menuitem", { name: label }));
    await vi.waitFor(() => expect(queued()).toMatchObject({ tone, undo }));
  });

  it.each([
    ["sealed", {}, "sealed"],
    ["open", { opened_on: "2026-11-20" }, "open"],
  ] as const)("thaws a bag frozen from %s back to that state without opening it", async (state, dates, tone) => {
    sessionStorage.clear();
    vi.spyOn(location, "reload").mockImplementation(() => {});
    actions.bags.thaw = vi.fn().mockResolvedValue({ data: { state } });
    actions.bags.update = vi.fn().mockResolvedValue({ data: {} });
    setup(frozenFrom(state, dates));

    await fireEvent.click(screen.getByRole("button", { name: "Thaw" }));
    await vi.waitFor(() =>
      expect(queued()).toEqual({ message: "Kamwangi AA thawed.", tone, undo: { type: "freeze", id: 1 } }),
    );
    expect(actions.bags.thaw).toHaveBeenCalledExactlyOnceWith({ id: 1, today: "2026-12-10" });
    expect(actions.bags.update).not.toHaveBeenCalled();
  });

  it.each([
    ["open", bag({ state: "open", opened_on: "2026-11-20" })],
    ["empty", bag({ state: "empty", opened_on: "2026-11-20", emptied_on: "2026-12-01" })],
  ] as const)("marks an %s bag sealed with blue sealed tone and state undo", async (prevState, b) => {
    sessionStorage.clear();
    vi.spyOn(location, "reload").mockImplementation(() => {});
    actions.bags.update = vi.fn().mockResolvedValue({
      data: { previous: { doses: false, opened_on: b.opened_on, emptied_on: b.emptied_on } },
    });
    setup(b);

    await fireEvent.click(screen.getByRole("menuitem", { name: "Mark sealed" }));
    await vi.waitFor(() =>
      expect(queued()).toEqual({
        message: "Kamwangi AA marked sealed.",
        tone: "sealed",
        undo: {
          type: "state",
          id: 1,
          state: prevState,
          doses: false,
          opened_on: b.opened_on,
          emptied_on: b.emptied_on,
        },
      }),
    );
    expect(actions.bags.update).toHaveBeenCalledWith({ id: 1, state: "sealed", today: "2026-12-10" });
  });
});

describe("failed menu action", () => {
  it("returns focus to the menu button", async () => {
    actions.bags.freeze = vi.fn().mockResolvedValue({ error: { message: "Nope." } });
    setup(bag({ state: "open" }));
    const trigger = screen.getByRole("button", { name: "Actions for Kamwangi AA" });
    dispatchToggle(screen.getByRole("menu", { name: "Kamwangi AA" }), "open");
    await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
    await fireEvent.click(screen.getByRole("menuitem", { name: "Freeze bag" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.getByRole("alert").textContent).toBe("Nope.");
  });
});

describe("history section", () => {
  it("shows only Opened for an open bag, with Add date when unrecorded", () => {
    setup(bag({ state: "open" }));
    expect(section()).toBeTruthy();
    const list = within(section()!.parentElement!);
    expect(list.getByText("Opened")).toBeTruthy();
    expect(list.queryByText("Emptied")).toBeNull();
    expect(list.getByText("Not recorded")).toBeTruthy();
    expect(list.getByRole("button", { name: "Add date for Opened" })).toBeTruthy();
  });

  it("shows both rows for an empty bag, with dates and Edit", () => {
    setup(bag({ state: "empty", opened_on: "2026-11-20", emptied_on: "2026-12-01", days_open: 11 }));
    const list = within(section()!.parentElement!);
    expect(list.getByText("Opened")).toBeTruthy();
    expect(list.getByText("Emptied")).toBeTruthy();
    expect(list.getByText("Nov 20, 2026")).toBeTruthy();
    expect(list.getByText("Dec 1, 2026")).toBeTruthy();
    expect(list.getByRole("button", { name: "Edit Opened date" })).toBeTruthy();
    expect(list.getByRole("button", { name: "Edit Emptied date" })).toBeTruthy();
    expect(list.queryByText("Not recorded")).toBeNull();
  });

  it("exposes unique accessible names for freeze history row actions", async () => {
    setup(
      bag({
        state: "empty",
        opened_on: "2026-11-10",
        emptied_on: "2026-12-05",
        freezes: [
          { id: 1, started_on: "2026-11-02", ended_on: "2026-11-08", state_before: "sealed" },
          { id: 2, mode: "doses", started_on: "2026-11-20", ended_on: "2026-11-25", state_before: "open" },
        ],
      }),
    );
    const list = within(section()!.parentElement!);
    expect(list.getByRole("button", { name: "Edit freeze Nov 2, 2026 to Nov 8, 2026" })).toBeTruthy();
    expect(list.getByRole("button", { name: "Edit frozen doses Nov 20, 2026 to Nov 25, 2026" })).toBeTruthy();

    await fireEvent.click(list.getByRole("button", { name: "Edit freeze Nov 2, 2026 to Nov 8, 2026" }));
    await fireEvent.click(list.getByRole("button", { name: "Remove freeze Nov 2, 2026 to Nov 8, 2026" }));
    expect(list.getByRole("button", { name: "Confirm remove freeze Nov 2, 2026 to Nov 8, 2026" })).toBeTruthy();
    expect(list.getByRole("button", { name: "Keep freeze Nov 2, 2026 to Nov 8, 2026" })).toBeTruthy();
  });

  it("hides for a sealed bag without opened_on", () => {
    setup(bag({ state: "sealed" }));
    expect(section()).toBeNull();
  });

  it("shows Opened for a bag frozen from open but not for one frozen from sealed", () => {
    setup(frozenFrom("open", { opened_on: "2026-11-20" }));
    expect(rowLabels()).toEqual(["Roasted", "Opened", "Frozen"]);
    cleanup();
    setup(frozenFrom("sealed"));
    expect(rowLabels()).toEqual(["Roasted", "Frozen"]);
  });

  it("lists opened, freezes and emptied in date order", () => {
    setup(
      bag({
        state: "empty",
        opened_on: "2026-11-10",
        emptied_on: "2026-12-05",
        days_open: 20,
        freezes: [
          { id: 2, started_on: "2026-11-20", ended_on: "2026-11-25", state_before: "open" },
          { id: 1, started_on: "2026-11-02", ended_on: "2026-11-08", state_before: "sealed" },
        ],
      }),
    );
    expect(rowLabels()).toEqual(["Roasted", "Frozen", "Opened", "Frozen", "Emptied"]);
  });

  it("puts an unrecorded opened date first and an unrecorded emptied date last", () => {
    setup(
      bag({
        state: "empty",
        freezes: [{ id: 1, started_on: "2026-11-02", ended_on: "2026-11-08", state_before: "open" }],
      }),
    );
    expect(rowLabels()).toEqual(["Roasted", "Opened", "Frozen", "Emptied"]);
  });
});

describe("history errors", () => {
  it("shows a failed freeze edit on its row, not at the top of the page", async () => {
    actions.bags.editFreeze = vi
      .fn()
      .mockResolvedValue({ error: { message: "The end date is before the start date." } });
    setup(
      bag({
        state: "open",
        freezes: [{ id: 7, started_on: "2026-11-03", ended_on: "2026-11-13", state_before: "sealed" }],
      }),
    );
    const row = screen.getByText("Frozen", { selector: "li > span" }).closest("li")!;
    await fireEvent.click(within(row).getByRole("button", { name: "Edit freeze Nov 3, 2026 to Nov 13, 2026" }));
    await fireEvent.click(within(row).getByRole("button", { name: "Save" }));

    const message = await within(row).findByText("The end date is before the start date.");
    expect(message.id).toBe("freeze-7-error");
    expect(within(row).getByLabelText("Frozen").getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector(".note-error")).toBeNull();
  });

  it("limits freeze dates to the roast date, the thaw date and today", async () => {
    setup(
      bag({
        state: "open",
        freezes: [{ id: 7, started_on: "2026-11-03", ended_on: "2026-11-13", state_before: "sealed" }],
      }),
    );
    const row = screen.getByText("Frozen", { selector: "li > span" }).closest("li")!;
    await fireEvent.click(within(row).getByRole("button", { name: "Edit freeze Nov 3, 2026 to Nov 13, 2026" }));
    const started = within(row).getByLabelText("Frozen") as HTMLInputElement;
    const ended = within(row).getByLabelText("Thawed") as HTMLInputElement;
    expect([started.min, started.max]).toEqual(["2026-11-01", "2026-11-13"]);
    expect([ended.min, ended.max]).toEqual(["2026-11-03", "2026-12-10"]);
  });
});

describe("today", () => {
  it("uses the device's date once live, not the server's", async () => {
    vi.setSystemTime(new Date(2026, 11, 11, 0, 30));
    setup(
      bag({
        state: "open",
        freezes: [{ id: 7, started_on: "2026-11-03", ended_on: "2026-11-13", state_before: "sealed" }],
      }),
    );
    const row = screen.getByText("Frozen", { selector: "li > span" }).closest("li")!;
    await fireEvent.click(within(row).getByRole("button", { name: "Edit freeze Nov 3, 2026 to Nov 13, 2026" }));
    expect((within(row).getByLabelText("Thawed") as HTMLInputElement).max).toBe("2026-12-11");
  });
});

describe("history summary and roast date", () => {
  it("writes the days between rows on their dividers", () => {
    setup(bag({ state: "open", roast_date: "2026-11-01", opened_on: "2026-11-20", days_open: 1 }));
    expect(screen.getByText("19 days rested")).toBeTruthy();
    expect(screen.getByText("1 day open")).toBeTruthy();
  });

  it("omits the trailing days open divider for a bag frozen after opening", () => {
    setup(
      bag({
        state: "frozen",
        roast_date: "2026-09-10",
        opened_on: "2026-10-28",
        days_open: 12,
        freezes: [{ id: 1, mode: "bag", started_on: "2026-11-09", ended_on: null, state_before: "open" }],
      }),
    );
    expect(screen.getByText("48 days rested")).toBeTruthy();
    const openLabels = screen.getAllByText("12 days open");
    expect(openLabels).toHaveLength(1);
    expect(openLabels[0].closest("li")).not.toBeNull();
  });

  it("shows the trailing days open divider for an actively open bag", () => {
    setup(bag({ state: "open", roast_date: "2026-11-01", opened_on: "2026-11-20", days_open: 20 }));
    expect(screen.getByText("19 days rested")).toBeTruthy();
    const trailing = screen.getByText("20 days open");
    expect(trailing.closest("li")).toBeNull();
  });

  it("keeps the trailing days open divider for an open bag with frozen doses", () => {
    setup(
      bag({
        state: "open",
        roast_date: "2026-11-01",
        opened_on: "2026-11-20",
        days_open: 20,
        freezes: [{ id: 2, mode: "doses", started_on: "2026-11-25", ended_on: null, state_before: "open" }],
      }),
    );
    expect(screen.getByText("19 days rested")).toBeTruthy();
    expect(screen.getByText("5 days open").closest("li")).not.toBeNull();
    expect(screen.getByText("20 days open").closest("li")).toBeNull();
  });

  it("edits the roast date in place, no later than the opened date", async () => {
    setup(bag({ state: "open", roast_date: "2026-11-01", opened_on: "2026-11-20" }));
    await fireEvent.click(screen.getByRole("button", { name: "Edit Roasted date" }));
    expect((screen.getByLabelText("Roasted") as HTMLInputElement).max).toBe("2026-11-20");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
});

describe("edit link", () => {
  it("links to the bag's edit page", () => {
    setup(bag({}));
    expect(screen.getByRole("link", { name: "Edit" }).getAttribute("href")).toBe("/bags/1/edit");
  });
});
