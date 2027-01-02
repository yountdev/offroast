import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { flushSync } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dropSpot } from "../../src/components/bags/reorder";
import { withFakeTimers } from "../helpers/timing";
import Harness from "./PickerHarness.svelte";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const notes = [
  { name: "Blackcurrant", tone: "purple" },
  { name: "Black tea", tone: "blue" },
  { name: "Plum", tone: "purple" },
  { name: "Jasmine", tone: "pink" },
];

const setup = (props: Record<string, unknown>) => {
  const user = userEvent.setup();
  const result = render(Harness, { props: { options: notes, value: null, ...props } });
  const input = screen.getByRole("combobox");
  const value = () => JSON.parse(screen.getByTestId("value").textContent ?? "null");
  return { user, input, value, ...result };
};

describe("Picker, many values", () => {
  it("filters as you type and adds with Enter, keeping the stored spelling", async () => {
    const { user, input, value } = setup({ multiple: true, value: [] });
    await user.type(input, "bla");
    const options = screen.getAllByRole("option").map((o) => o.textContent?.trim());
    expect(options).toEqual(["Blackcurrant", "Black tea", "Add “bla”"]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(value()).toEqual(["Black tea"]);
    await user.type(input, "plum{Enter}");
    expect(value()).toEqual(["Black tea", "Plum"]);
  });

  it("colors a new value by its name, but never one that's in the list", async () => {
    const { user, input } = setup({
      multiple: true,
      options: [...notes, { name: "Mango", tone: null }],
      value: ["Mango"],
      toneForNew: (name: string) => (name === "Petrichor" ? null : "green"),
    });
    await user.type(input, "Papaya{Enter}Petrichor{Enter}");
    const chip = (name: string) => screen.getByText(name).closest(".chip")!.className;
    expect(chip("Papaya")).toContain("tone-green");
    expect(chip("Mango")).toContain("chip-plain");
    expect(chip("Petrichor")).toContain("chip-plain");
  });

  it("creates a new value and never adds one twice", async () => {
    const { user, input, value } = setup({ multiple: true, value: ["Plum"] });
    await user.type(input, "Yuzu{Enter}");
    await user.type(input, "PLUM{Enter}");
    expect(value()).toEqual(["Plum", "Yuzu"]);
    expect(screen.queryByText("Add “PLUM”")).toBeNull();
  });

  it("adds on comma and on leaving the field, and removes with Backspace or the x", async () => {
    const { user, input, value } = setup({ multiple: true, value: [] });
    await user.type(input, "Jasmine,Lychee");
    await user.tab();
    expect(value()).toEqual(["Jasmine", "Lychee"]);
    await user.click(input);
    await user.keyboard("{Backspace}");
    expect(value()).toEqual(["Jasmine"]);
    await user.click(screen.getByRole("button", { name: "Remove Jasmine" }));
    expect(value()).toEqual([]);
  });

  it("hides chosen values from the list and notes duplicates or truncation", async () => {
    const { user, input } = setup({ multiple: true, value: ["Plum"] });
    await user.click(input);
    const initialListbox = screen.getByRole("listbox");
    expect(Array.from(initialListbox.children).every((child) => child.getAttribute("role") === "option")).toBe(true);
    expect(initialListbox.querySelectorAll('[role="presentation"]')).toHaveLength(0);
    expect(screen.getAllByRole("option").map((o) => o.textContent?.trim())).not.toContain("Plum");

    await user.type(input, "plum");
    const duplicateNotice = screen.getByText("Already added").closest('[role="status"]')!;
    expect(duplicateNotice).not.toBeNull();
    expect(duplicateNotice.getAttribute("aria-live")).toBe("polite");
    expect(duplicateNotice.closest('[role="listbox"]')).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.getAttribute("aria-controls")).toBeNull();
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    expect(input.getAttribute("aria-describedby")?.split(/\s+/)).toContain(duplicateNotice.id);

    cleanup();
    const many = Array.from({ length: 45 }, (_, i) => ({ name: `Note ${i + 1}`, tone: null }));
    const big = setup({ multiple: true, value: [], options: many });
    await big.user.click(big.input);
    const truncatedListbox = screen.getByRole("listbox");
    expect(Array.from(truncatedListbox.children)).toHaveLength(40);
    expect(Array.from(truncatedListbox.children).every((child) => child.getAttribute("role") === "option")).toBe(true);
    expect(truncatedListbox.querySelectorAll('[role="presentation"]')).toHaveLength(0);
    expect(big.input.getAttribute("aria-expanded")).toBe("true");
    expect(big.input.getAttribute("aria-controls")).toBe(truncatedListbox.id);
    const truncatedNotice = screen.getByText("Showing 40 of 45 — type to filter").closest('[role="status"]')!;
    expect(truncatedNotice).not.toBeNull();
    expect(truncatedNotice.closest('[role="listbox"]')).toBeNull();
    expect(truncatedListbox.parentElement).toBe(truncatedNotice.parentElement);
    expect(big.input.getAttribute("aria-describedby")?.split(/\s+/)).toContain(truncatedNotice.id);
  });

  it("renders Already added as a sibling status notice when other matching options exist", async () => {
    const { user, input } = setup({
      multiple: true,
      value: ["Plum"],
      options: [
        { name: "Plum", tone: "purple" },
        { name: "Plumage", tone: null },
        { name: "Sugar plum", tone: null },
      ],
    });
    await user.type(input, "plum");
    const listbox = screen.getByRole("listbox");
    expect(Array.from(listbox.children).every((child) => child.getAttribute("role") === "option")).toBe(true);
    expect(listbox.querySelectorAll('[role="presentation"]')).toHaveLength(0);
    expect(screen.getAllByRole("option").map((o) => o.textContent?.trim())).toEqual(["Plumage", "Sugar plum"]);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(input.getAttribute("aria-controls")).toBe(listbox.id);

    const notice = screen.getByText("Already added").closest('[role="status"]')!;
    expect(notice).not.toBeNull();
    expect(notice.closest('[role="listbox"]')).toBeNull();
    expect(notice.parentElement).toBe(listbox.parentElement);
    expect(input.getAttribute("aria-describedby")?.split(/\s+/)).toContain(notice.id);
  });

  it("cancels typed text on Escape without inserting items on closed Enter or blur", async () => {
    const { user, input, value } = setup({ multiple: true, value: [] });
    await user.type(input, "typo");
    await user.keyboard("{Escape}{Enter}");
    expect(value()).toEqual([]);
    await user.tab();
    expect(value()).toEqual([]);
  });

  it("skips option search normalization on mount while closed and avoids re-normalizing options per keystroke", async () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      name: `NoteOption${i}`,
      tone: null,
      suggested: i >= 50,
    }));
    const spy = vi.spyOn(String.prototype, "toLocaleLowerCase");
    try {
      const { user, input } = setup({ multiple: true, value: [], options: many });
      expect(spy.mock.contexts.some((c) => String(c).startsWith("NoteOption"))).toBe(false);

      await user.click(input);
      const afterOpen = spy.mock.calls.length;
      expect(afterOpen).toBeGreaterThan(0);

      spy.mockClear();
      await user.type(input, "noteoption1");
      expect(spy.mock.contexts.some((c) => String(c).startsWith("NoteOption"))).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it("opens and selects against real results on ArrowDown from a closed input", async () => {
    const { user, input, value } = setup({ multiple: true, value: [] });
    await user.click(input);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{Enter}");
    expect(value()).toEqual(["Black tea"]);
  });

  it("ranks exact, own prefix, own substring, suggested prefix, and suggested substring in order", async () => {
    const { user, input } = setup({
      multiple: true,
      value: [],
      options: [
        { name: "Dark plum", tone: null },
        { name: "Plumaria", tone: null, suggested: true },
        { name: "Sugar plum", tone: null, suggested: true },
        { name: "Plumage", tone: null },
        { name: "Plum", tone: "purple" },
      ],
    });
    await user.type(input, "plum");
    const rendered = screen.getAllByRole("option").map((o) => o.textContent?.trim());
    expect(rendered).toEqual(["Plum", "Plumage", "Dark plum", "Plumaria", "Sugar plum"]);
  });

  it("hides suggested spelling aliases that are already chosen and matches spelling aliases on search", async () => {
    const { user, input } = setup({
      multiple: true,
      value: ["Geisha"],
      options: [
        { name: "Gesha", tone: null, suggested: true },
        { name: "SL-28", tone: null, suggested: true },
      ],
    });
    await user.click(input);
    expect(screen.getAllByRole("option").map((o) => o.textContent?.trim())).toEqual(["SL-28"]);

    await user.type(input, "sl28");
    expect(screen.getAllByRole("option").map((o) => o.textContent?.trim())).toEqual(["SL-28", "Add “sl28”"]);
  });

  it("keeps first-match semantics for toneOf and canonical when options contain case-variant duplicates", async () => {
    const dupOptions = [
      { name: "Plum", tone: "purple" },
      { name: "plum", tone: "blue" },
    ];
    setup({ multiple: true, value: ["plum"], options: dupOptions });
    expect(screen.getByText("plum").closest(".chip")!.className).toContain("tone-purple");

    cleanup();
    const single = setup({ value: null, options: dupOptions });
    await single.user.type(single.input, "PLUM");
    await single.user.tab();
    expect(single.value()).toBe("Plum");
  });

  it("shows casingHints only for unknown values and applies the suggestion", async () => {
    const { user, input } = setup({
      multiple: true,
      value: [],
      casing: "title",
      options: [{ name: "blackcurrant", tone: "purple" }],
    });
    await user.type(input, "blackcurrant");
    expect(screen.queryByRole("button", { name: /Use “/ })).toBeNull();

    await user.clear(input);
    await user.type(input, "red berry");
    const useBtn = screen.getByRole("button", { name: "Use “Red Berry”" });
    await user.click(useBtn);
    expect((input as HTMLInputElement).value).toBe("Red Berry");
  });
});

describe("Picker, one value", () => {
  it("restores the prior value on Escape so blur does not commit canceled text", async () => {
    const { user, input, value } = setup({ value: "Jasmine" });
    await user.clear(input);
    await user.type(input, "Wrong");
    await user.keyboard("{Escape}");
    await user.tab();
    expect(value()).toBe("Jasmine");
  });

  it("picks from the list, takes typed text on blur, and clears", async () => {
    const { user, input, value } = setup({ value: null });
    await user.type(input, "jas");
    await user.click(screen.getByRole("option", { name: "Jasmine" }));
    expect(value()).toBe("Jasmine");

    await user.clear(input);
    await user.type(input, "black TEA");
    await user.tab();
    expect(value()).toBe("Black tea");

    await user.clear(input);
    await user.type(input, "New Roaster");
    await user.tab();
    expect(value()).toBe("New Roaster");

    await user.click(screen.getByRole("button", { name: "Clear Test" }));
    flushSync();
    expect(value()).toBeNull();
  });

  it("keeps the listbox closed on programmatic focus when openOnFocus is false, and opens on click, typing, ArrowDown, or clear", async () => {
    const { user, input, value } = setup({ value: "Jasmine", openOnFocus: false });

    input.focus();
    flushSync();
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");

    // Clicking the focused input opens the listbox; Escape closes it and clicking again reopens it.
    await user.click(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(input.getAttribute("aria-expanded")).toBe("true");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();

    await user.click(input);
    expect(screen.getByRole("listbox")).toBeTruthy();

    // Clicking the field wrapper also reopens a closed listbox.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.click(input.closest<HTMLElement>(".field")!);
    expect(screen.getByRole("listbox")).toBeTruthy();

    // Clear button clears the value, keeps focus, and opens the listbox.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear Test" }));
    flushSync();
    expect(value()).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole("listbox")).toBeTruthy();

    // Typing opens the listbox after programmatic focus.
    input.blur();
    flushSync();
    input.focus();
    flushSync();
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.type(input, "pl");
    expect(screen.getByRole("listbox")).toBeTruthy();

    // ArrowDown opens the listbox after programmatic focus.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeTruthy();
  });
});

describe("Picker, ordered values", () => {
  const three = { multiple: true, ordered: true, value: ["Plum", "Jasmine", "Black tea"] };
  const chip = (name: string) => screen.getByRole("button", { name });

  it("moves a selected note with the arrow keys and keeps focus on it", async () => {
    const { user, value } = setup(three);
    chip("Plum").focus();
    await user.keyboard("{ArrowRight}");
    expect(value()).toEqual(["Plum", "Jasmine", "Black tea"]);
    await user.keyboard("{Enter}{ArrowRight}");
    expect(value()).toEqual(["Jasmine", "Plum", "Black tea"]);
    expect(document.activeElement).toBe(chip("Plum"));
    expect(document.querySelector("p[role=status]")!.textContent).toBe("Plum, 2 of 3");
    await user.keyboard("{End}{ArrowRight}");
    expect(value()).toEqual(["Jasmine", "Black tea", "Plum"]);
    await user.keyboard("{Escape}{Home}");
    expect(value()).toEqual(["Jasmine", "Black tea", "Plum"]);
    expect(chip("Plum").getAttribute("aria-pressed")).toBe("false");
  });

  it("moves a note with the buttons, which stop at the ends", async () => {
    const { user, value } = setup(three);
    await user.click(chip("Black tea"));
    await user.click(chip("Later"));
    await user.click(chip("Earlier"));
    await user.click(chip("Earlier"));
    expect(value()).toEqual(["Black tea", "Plum", "Jasmine"]);
    expect(chip("Earlier").getAttribute("aria-disabled")).toBe("true");
    await user.click(chip("Earlier"));
    expect(value()).toEqual(["Black tea", "Plum", "Jasmine"]);
    await user.click(chip("Remove Black tea"));
    expect(screen.queryByRole("group", { name: /Move/ })).toBeNull();
  });

  it("drags a note to a new place, and Escape cancels", async () => {
    await withFakeTimers(async () => {
      const { value } = setup(three);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      ["Plum", "Jasmine", "Black tea"].forEach((name, i) => {
        chip(name).parentElement!.getBoundingClientRect = () => new DOMRect(i * 100, 0, 90, 20);
      });
      const grab = (x: number) => [
        { keys: "[MouseLeft>]", target: chip("Plum"), coords: { clientX: 10, clientY: 10 } },
        { coords: { clientX: x, clientY: 10 } },
      ];
      await user.pointer(grab(260));
      await user.keyboard("{Escape}");
      await user.pointer("[/MouseLeft]");
      expect(value()).toEqual(["Plum", "Jasmine", "Black tea"]);
      await vi.advanceTimersByTimeAsync(0);
      await user.keyboard("{Enter}");
      expect(chip("Plum").getAttribute("aria-pressed")).toBe("true");
      await user.pointer([...grab(180), "[/MouseLeft]"]);
      expect(value()).toEqual(["Jasmine", "Plum", "Black tea"]);
      expect(chip("Plum").getAttribute("aria-pressed")).toBe("false");
    });
  });

  // Safari doesn't focus a button when it's clicked.
  it("takes the arrow keys after a click that didn't focus the note", async () => {
    const { user, value } = setup(three);
    await fireEvent.click(chip("Plum"));
    await user.keyboard("{ArrowRight}");
    expect(value()).toEqual(["Jasmine", "Plum", "Black tea"]);
  });

  const point = (type: string, target: Element | Window, init: PointerEventInit) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: init.pointerType ?? "mouse" } });
    return fireEvent(target, event);
  };

  it.each([
    ["with a click after it", true],
    ["without one", false],
  ])("selects a note on a slow tap, %s", async (_, click) => {
    await withFakeTimers(async () => {
      setup(three);
      const tap = async () => {
        await point("pointerdown", chip("Plum"), { pointerType: "touch", clientX: 10, clientY: 10 });
        await vi.advanceTimersByTimeAsync(260);
        await point("pointermove", window, { pointerType: "touch", clientX: 12, clientY: 11 });
        await point("pointerup", window, { pointerType: "touch", clientX: 12, clientY: 11 });
        await vi.advanceTimersByTimeAsync(20);
        if (click) await fireEvent.click(chip("Plum"), { detail: 1 });
      };
      await tap();
      expect(chip("Plum").getAttribute("aria-pressed")).toBe("true");
      await tap();
      expect(chip("Plum").getAttribute("aria-pressed")).toBe("false");
    });
  });

  const layOut = (top = 0) => {
    const at = (el: HTMLElement, x: number, width: number) =>
      (el.getBoundingClientRect = () => new DOMRect(x, top, width, 20));
    at(chip("Plum").closest<HTMLElement>(".field")!, 0, 400);
    ["Plum", "Jasmine", "Black tea"].forEach((name, i) => {
      at(chip(name).parentElement!, i * 100, 90);
    });
  };

  it("keeps a dragged note under the pointer when the page scrolls", async () => {
    setup(three);
    layOut();
    await point("pointerdown", chip("Plum"), { buttons: 1, clientX: 10, clientY: 10 });
    await point("pointermove", window, { buttons: 1, clientX: 40, clientY: 10 });
    layOut(-60);
    await fireEvent.scroll(window);
    expect(chip("Plum").parentElement!.style.transform).toBe("translate(30px, 60px)");
    await point("pointerup", window, { clientX: 40, clientY: 10 });
  });

  it("doesn't drag after a right-click or a release it never saw", async () => {
    const { value } = setup(three);
    layOut();
    await point("pointerdown", chip("Plum"), { buttons: 1, ctrlKey: true, clientX: 10, clientY: 10 });
    await point("pointermove", window, { buttons: 1, clientX: 180, clientY: 10 });
    expect(chip("Plum").parentElement!.style.transform).toBe("");
    await point("pointerdown", chip("Plum"), { buttons: 1, clientX: 10, clientY: 10 });
    await point("pointermove", window, { buttons: 0, clientX: 180, clientY: 10 });
    await point("pointerup", window, { clientX: 180, clientY: 10 });
    expect(value()).toEqual(["Plum", "Jasmine", "Black tea"]);
  });

  it("offers no moving for a single note or for lists without an order", () => {
    setup({ ...three, value: ["Plum"] });
    expect(screen.queryByRole("button", { name: "Plum" })).toBeNull();
    cleanup();
    setup({ ...three, ordered: false });
    expect(screen.queryByRole("button", { name: "Plum" })).toBeNull();
  });

  it("prevents touchmove and contextmenu only while dragging and cleans up on unmount", async () => {
    const { unmount } = setup(three);
    layOut();
    const field = chip("Plum").closest<HTMLElement>(".field")!;
    const removeSpy = vi.spyOn(field, "removeEventListener");

    const dispatch = (type: "touchmove" | "contextmenu") => {
      const event =
        type === "contextmenu"
          ? new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
          : new Event("touchmove", { bubbles: true, cancelable: true });
      field.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(dispatch("touchmove")).toBe(false);
    expect(dispatch("contextmenu")).toBe(false);

    await point("pointerdown", chip("Plum"), { buttons: 1, clientX: 10, clientY: 10 });
    await point("pointermove", window, { buttons: 1, clientX: 40, clientY: 10 });
    expect(dispatch("touchmove")).toBe(true);
    expect(dispatch("contextmenu")).toBe(true);

    await point("pointerup", window, { clientX: 40, clientY: 10 });
    expect(dispatch("touchmove")).toBe(false);
    expect(dispatch("contextmenu")).toBe(false);

    // Attachment should not tear down and re-attach when drag state toggles.
    expect(removeSpy).not.toHaveBeenCalledWith("touchmove", expect.any(Function));
    expect(removeSpy).not.toHaveBeenCalledWith("contextmenu", expect.any(Function));

    // Pending touch-hold timer and DOM listeners should be cleaned up on unmount.
    await point("pointerdown", chip("Plum"), { pointerType: "touch", clientX: 10, clientY: 10 });
    unmount();

    expect(removeSpy).toHaveBeenCalledWith("touchmove", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("contextmenu", expect.any(Function));
    expect(dispatch("touchmove")).toBe(false);
    expect(dispatch("contextmenu")).toBe(false);
  });
});

describe("Picker, casing hints", () => {
  it("does not mount a casing status region when casing is omitted", () => {
    const { container } = setup({ multiple: true, value: [] });
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("keeps hints and Use buttons outside live regions while debouncing announcements and clearing on apply", async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { container } = render(Harness, {
      props: { options: notes, multiple: true, casing: "title", value: [] },
    });

    const status = container.querySelector('span[role="status"]');
    expect(status).not.toBeNull();
    expect(status!.getAttribute("aria-live")).toBe("polite");
    expect(status!.getAttribute("aria-atomic")).toBe("true");
    expect(status!.classList.contains("sr-only")).toBe(true);
    expect(status!.textContent).toBe("");

    const input = screen.getByRole("combobox");
    await user.type(input, "washed");
    expect(status!.textContent).toBe("");

    await vi.advanceTimersByTimeAsync(150);
    await user.type(input, " process");
    await vi.advanceTimersByTimeAsync(150);
    expect(status!.textContent).toBe("");

    const useButton = screen.getByRole("button", { name: "Use “Washed Process”" });
    expect(useButton.closest('[role="status"]')).toBeNull();
    expect(useButton.closest("[aria-live]")).toBeNull();
    expect(status!.contains(useButton)).toBe(false);

    await vi.advanceTimersByTimeAsync(100);
    expect(status!.textContent).toBe("Usually Title Case: Washed Process");
    expect(container.querySelector('span[role="status"]')).toBe(status);

    await user.click(useButton);
    expect(status!.textContent).toBe("");
    expect(container.querySelector('span[role="status"]')).toBe(status);
  });

  it("announces the count when multiple casing hints are present and clears when input is cleared", async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { container } = render(Harness, {
      props: { options: notes, multiple: true, casing: "sentence", value: ["Blood Orange"] },
    });

    const status = container.querySelector('span[role="status"]')!;
    expect(status.textContent).toBe("Usually Sentence case: Blood orange");

    const input = screen.getByRole("combobox");
    await user.type(input, "Dark Chocolate");
    await vi.advanceTimersByTimeAsync(250);
    expect(status.textContent).toBe("2 casing suggestions");

    await user.click(screen.getByRole("button", { name: "Use “Blood orange”" }));
    await vi.advanceTimersByTimeAsync(250);
    expect(status.textContent).toBe("Usually Sentence case: Dark chocolate");

    await user.clear(input);
    expect(status.textContent).toBe("");
  });

  it("keeps reorder and casing status regions separate when both ordered and casing are set", async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { container } = render(Harness, {
      props: { options: notes, multiple: true, ordered: true, casing: "sentence", value: ["Plum", "Jasmine"] },
    });

    const reorderStatus = container.querySelector('p[role="status"]');
    const casingStatus = container.querySelector('span[role="status"]');
    expect(reorderStatus).not.toBeNull();
    expect(casingStatus).not.toBeNull();
    expect(reorderStatus).not.toBe(casingStatus);

    const input = screen.getByRole("combobox");
    await user.type(input, "Blood Orange");
    await vi.advanceTimersByTimeAsync(250);
    expect(casingStatus!.textContent).toBe("Usually Sentence case: Blood orange");
    expect(reorderStatus!.textContent).toBe("");

    const plumChip = screen.getByRole("button", { name: "Plum" });
    plumChip.focus();
    await user.keyboard("{Enter}{ArrowRight}");
    expect(reorderStatus!.textContent).toBe("Plum, 2 of 3");
    expect(casingStatus!.textContent).toBe("Usually Sentence case: Blood orange");
  });
});

describe("Picker, dropdown placement", () => {
  const origInnerHeight = window.innerHeight;
  const origVisualViewport = window.visualViewport;

  const setViewportHeight = (height: number) => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  };

  const setVisualViewport = (
    vv:
      | (Partial<VisualViewport> & {
          addEventListener?: EventTarget["addEventListener"];
          removeEventListener?: EventTarget["removeEventListener"];
        })
      | null
      | undefined,
  ) => {
    Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
  };

  const mockFieldRect = (input: HTMLElement, top: number, bottom: number) => {
    const anchor = input.closest<HTMLElement>(".field")!.parentElement!;
    anchor.getBoundingClientRect = () => new DOMRect(16, top, 358, bottom - top);
    return anchor;
  };

  const addBottomChrome = (attr: "data-tabbar" | "data-form-actions", top: number, display = "block") => {
    const el = document.createElement("div");
    el.setAttribute(attr, "");
    el.style.display = display;
    el.getBoundingClientRect = () => new DOMRect(0, top, 390, 64);
    document.body.appendChild(el);
    return el;
  };

  afterEach(() => {
    setViewportHeight(origInnerHeight);
    setVisualViewport(origVisualViewport);
    for (const el of document.querySelectorAll("[data-tabbar], [data-form-actions]")) el.remove();
  });

  it("opens downward with 256px max-height when enough space exists below", async () => {
    setViewportHeight(844);
    setVisualViewport(undefined);
    const { user, input } = setup({ value: null });
    mockFieldRect(input, 120, 164);

    await user.click(input);
    const listbox = screen.getByRole("listbox");
    const wrapper = listbox.parentElement!;

    expect(wrapper.getAttribute("data-placement")).toBe("bottom");
    expect(wrapper.className).toContain("top-full");
    expect(wrapper.className).toContain("mt-1");
    expect(listbox.style.maxHeight).toBe("256px");
  });

  it("flips upward above the field when a visible [data-tabbar] leaves too little room below", async () => {
    setViewportHeight(844);
    setVisualViewport(undefined);
    addBottomChrome("data-tabbar", 787, "block");
    const { user, input } = setup({ value: null });
    mockFieldRect(input, 654, 698);

    await user.click(input);
    const listbox = screen.getByRole("listbox");
    const wrapper = listbox.parentElement!;

    expect(wrapper.getAttribute("data-placement")).toBe("top");
    expect(wrapper.className).toContain("bottom-full");
    expect(wrapper.className).toContain("mb-1");
    expect(listbox.style.maxHeight).toBe("256px");
  });

  it("ignores a hidden [data-tabbar] so desktop forms keep downward placement", async () => {
    setViewportHeight(900);
    setVisualViewport(undefined);
    addBottomChrome("data-tabbar", 600, "none");
    const { user, input } = setup({ value: null });
    mockFieldRect(input, 500, 544);

    await user.click(input);
    const listbox = screen.getByRole("listbox");
    const wrapper = listbox.parentElement!;

    expect(wrapper.getAttribute("data-placement")).toBe("bottom");
    expect(wrapper.className).toContain("top-full");
    expect(listbox.style.maxHeight).toBe("256px");
  });

  it("clamps downward max-height above a visible [data-form-actions] bar", async () => {
    setViewportHeight(844);
    setVisualViewport(undefined);
    addBottomChrome("data-form-actions", 718, "grid");
    const { user, input } = setup({ value: null });
    // spaceBelow = 718 - 8 - (470 + 4) = 236; spaceAbove = 426 - 4 - 8 = 414 -> flips above.
    // Use a higher field where spaceBelow (236) > spaceAbove (150) so it stays downward and clamps.
    // field top = 162, bottom = 206; actions top = 454 -> spaceBelow = 454 - 8 - 210 = 236, spaceAbove = 162 - 4 - 8 = 150.
    document.querySelector("[data-form-actions]")!.getBoundingClientRect = () => new DOMRect(0, 454, 390, 69);
    mockFieldRect(input, 162, 206);

    await user.click(input);
    const listbox = screen.getByRole("listbox");
    const wrapper = listbox.parentElement!;

    expect(wrapper.getAttribute("data-placement")).toBe("bottom");
    expect(listbox.style.maxHeight).toBe("224px");
  });

  it("keeps at least an 88px listbox when window.visualViewport shrinks for a mobile keyboard", async () => {
    setViewportHeight(844);
    const vvTarget = new EventTarget();
    const vv = {
      offsetTop: 0,
      height: 220,
      addEventListener: vvTarget.addEventListener.bind(vvTarget),
      removeEventListener: vvTarget.removeEventListener.bind(vvTarget),
    };
    setVisualViewport(vv);
    const { user, input } = setup({ value: null });
    mockFieldRect(input, 80, 124);

    await user.click(input);
    const listbox = screen.getByRole("listbox");
    // spaceBelow = 220 - 8 - 128 = 84; spaceAbove = 80 - 4 - 8 = 68; 84 - 12 = 72 -> clamped to 88px minimum.
    expect(listbox.style.maxHeight).toBe("88px");

    // Expanding visualViewport recomputes max-height on visualViewport resize.
    vv.height = 600;
    vvTarget.dispatchEvent(new Event("resize"));
    flushSync();
    expect(listbox.style.maxHeight).toBe("256px");
  });

  it("subtracts status notice height from listbox max-height and updates on scroll and resize", async () => {
    setViewportHeight(844);
    setVisualViewport(undefined);
    const many = Array.from({ length: 45 }, (_, i) => ({ name: `Note ${i + 1}`, tone: null }));
    const { user, input } = setup({ multiple: true, value: [], options: many });
    mockFieldRect(input, 160, 204);
    addBottomChrome("data-form-actions", 450, "grid");

    await user.click(input);
    const listbox = screen.getByRole("listbox");
    const notice = screen.getByText("Showing 40 of 45 — type to filter").closest<HTMLElement>('[role="status"]')!;
    notice.getBoundingClientRect = () => new DOMRect(16, 400, 358, 30);

    // Trigger resize to recompute with the mocked notice height:
    // spaceBelow = 450 - 8 - 208 = 234; chrome = 12 + 30 + 4 = 46; 234 - 46 = 188px.
    await fireEvent(window, new Event("resize"));
    expect(listbox.parentElement!.getAttribute("data-placement")).toBe("bottom");
    expect(listbox.style.maxHeight).toBe("188px");

    // Scrolling the field down near the actions bar flips the dropdown upward.
    mockFieldRect(input, 380, 424);
    await fireEvent.scroll(window);
    expect(listbox.parentElement!.getAttribute("data-placement")).toBe("top");
    // spaceAbove = 380 - 4 - 8 = 368; 368 - 46 = 322 -> capped at 256px.
    expect(listbox.style.maxHeight).toBe("256px");
  });
});

describe("dropSpot", () => {
  const box = (left: number, top: number) => ({ left, right: left + 50, top, bottom: top + 20 });
  const boxes = [box(0, 0), box(60, 0), box(0, 30)];
  it.each([
    [5, 10, { index: 0, beside: 0, side: "before" }],
    [200, 10, { index: 2, beside: 1, side: "after" }],
    [5, 40, { index: 2, beside: 2, side: "before" }],
    [200, 90, { index: 3, beside: 2, side: "after" }],
  ])("at %i, %i", (x, y, spot) => expect(dropSpot(boxes, x, y)).toEqual(spot));
});
