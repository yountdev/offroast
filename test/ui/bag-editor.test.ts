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

describe("frozen doses", () => {
  it("offers both freeze modes on open bags", () => {
    setup(bag({ state: "open" }));
    expect(screen.getByRole("button", { name: "Freeze bag" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Freeze doses" })).toBeTruthy();
  });

  it("can finish directly while doses are frozen, leaving thaw to the storage band", () => {
    setup(
      bag({
        state: "open",
        freezes: [{ id: 1, mode: "doses", started_on: "2026-12-01", ended_on: null, state_before: "open" }],
      }),
    );
    expect(screen.getByRole("button", { name: "Mark empty" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Thaw/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Freeze bag" })).toBeNull();
    expect(rowLabels()).toContain("Froze doses");
  });
});

describe("freeze and thaw undo", () => {
  const queued = () => JSON.parse(sessionStorage.getItem("offroast-toast") ?? "null");

  it.each([
    ["Freeze", bag({ state: "sealed" }), "freeze", { type: "thaw", id: 1 }],
    ["Freeze bag", bag({ state: "open" }), "freeze", { type: "thaw", id: 1 }],
    ["Freeze doses", bag({ state: "open" }), "freeze", { type: "thaw", id: 1 }],
    ["Thaw", frozenFrom("open"), "thaw", { type: "freeze", id: 1 }],
  ] as const)("offers Undo after %s", async (label, b, action, undo) => {
    sessionStorage.clear();
    vi.spyOn(location, "reload").mockImplementation(() => {});
    actions.bags[action] = vi.fn().mockResolvedValue({ data: {} });
    setup(b);
    await fireEvent.click(screen.getByRole("button", { name: label }));
    await vi.waitFor(() => expect(queued()?.undo).toEqual(undo));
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
    expect(list.getByRole("button", { name: "Remove freeze Nov 2, 2026 to Nov 8, 2026" })).toBeTruthy();
    expect(list.getByRole("button", { name: "Edit frozen doses Nov 20, 2026 to Nov 25, 2026" })).toBeTruthy();

    await fireEvent.click(list.getByRole("button", { name: "Remove freeze Nov 2, 2026 to Nov 8, 2026" }));
    expect(list.getByRole("button", { name: "Confirm remove freeze Nov 2, 2026 to Nov 8, 2026" })).toBeTruthy();
    expect(list.getByRole("button", { name: "Cancel freeze Nov 2, 2026 to Nov 8, 2026" })).toBeTruthy();
  });

  it("hides for a sealed bag without opened_on", () => {
    setup(bag({ state: "sealed" }));
    expect(section()).toBeNull();
  });

  it("shows Opened for a bag frozen from open but not for one frozen from sealed", () => {
    setup(frozenFrom("open", { opened_on: "2026-11-20" }));
    expect(rowLabels()).toEqual(["Opened", "Froze"]);
    cleanup();
    setup(frozenFrom("sealed"));
    expect(rowLabels()).toEqual(["Froze"]);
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
    expect(rowLabels()).toEqual(["Froze", "Opened", "Froze", "Emptied"]);
  });

  it("puts an unrecorded opened date first and an unrecorded emptied date last", () => {
    setup(
      bag({
        state: "empty",
        freezes: [{ id: 1, started_on: "2026-11-02", ended_on: "2026-11-08", state_before: "open" }],
      }),
    );
    expect(rowLabels()).toEqual(["Opened", "Froze", "Emptied"]);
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
    const row = screen.getByText("Froze").closest("li")!;
    await fireEvent.click(within(row).getByRole("button", { name: "Edit freeze Nov 3, 2026 to Nov 13, 2026" }));
    await fireEvent.click(within(row).getByRole("button", { name: "Save" }));

    const message = await within(row).findByText("The end date is before the start date.");
    expect(message.id).toBe("freeze-7-error");
    expect(within(row).getByLabelText("Froze").getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector(".note-error")).toBeNull();
  });

  it("limits freeze dates to the roast date, the thaw date and today", async () => {
    setup(
      bag({
        state: "open",
        freezes: [{ id: 7, started_on: "2026-11-03", ended_on: "2026-11-13", state_before: "sealed" }],
      }),
    );
    const row = screen.getByText("Froze").closest("li")!;
    await fireEvent.click(within(row).getByRole("button", { name: "Edit freeze Nov 3, 2026 to Nov 13, 2026" }));
    const started = within(row).getByLabelText("Froze") as HTMLInputElement;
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
    const row = screen.getByText("Froze").closest("li")!;
    await fireEvent.click(within(row).getByRole("button", { name: "Edit freeze Nov 3, 2026 to Nov 13, 2026" }));
    expect((within(row).getByLabelText("Thawed") as HTMLInputElement).max).toBe("2026-12-11");
  });
});

describe("edit link", () => {
  it("links to the bag's edit page", () => {
    setup(bag({}));
    expect(screen.getByRole("link", { name: "Edit" }).getAttribute("href")).toBe("/bags/1/edit");
  });
});
