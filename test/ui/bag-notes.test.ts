import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BagNotes from "../../src/components/bags/BagNotes.svelte";
import * as NoteBoxModule from "../../src/components/bags/NoteBox.svelte";
import { actions } from "../helpers/astro-actions";

const { resetHiddenPaddingCache } = NoteBoxModule as unknown as { resetHiddenPaddingCache: () => void };

vi.mock("../../src/lib/toast", () => ({ reloadWithToast: vi.fn() }));

const KEY = "offroast:note-draft:4:2026-12-01 09:00:00";
const bag = { id: 4, created_at: "2026-12-01 09:00:00" };
const note = { id: 9, bag_id: 4, body: "15g in\n<b>250g</b> out", created_at: "2026-12-02T02:05:00.000Z" };
const setup = (notes = [note]) => render(BagNotes, { props: { bag, notes, timeZone: "America/New_York" } });
const box = () => screen.getByLabelText<HTMLTextAreaElement>("New note");
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });

beforeEach(() => {
  resetHiddenPaddingCache();
  localStorage.clear();
  actions.notes = { add: vi.fn(async () => ({})), update: vi.fn(async () => ({})), delete: vi.fn(async () => ({})) };
});
afterEach(() => {
  cleanup();
  resetHiddenPaddingCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows notes as plain text with the account's time", () => {
  const { container } = setup();
  expect(container.querySelector("[data-note-text]")!.textContent).toBe(note.body);
  expect(container.querySelector("li b")).toBeNull();
  expect(container.querySelector("time")!.textContent).toBe("Dec 1, 2026, 9:05\u00a0PM");
});

it("saves a note and forgets the draft", async () => {
  setup([]);
  expect(screen.queryByRole("button", { name: "Save note" })).toBeNull();
  await fireEvent.input(box(), { target: { value: "   \n  " } });
  expect(screen.queryByRole("button", { name: "Save note" })).toBeNull();
  await fireEvent.input(box(), { target: { value: "Juicy" } });
  expect(button("Save note").disabled).toBe(false);
  expect(localStorage.getItem(KEY)).toBe("Juicy");
  await fireEvent.input(box(), { target: { value: "" } });
  expect(screen.queryByRole("button", { name: "Save note" })).toBeNull();
  await fireEvent.input(box(), { target: { value: "Juicy" } });
  await fireEvent.click(button("Save note"));
  await waitFor(() => expect(box().value).toBe(""));
  expect(screen.queryByRole("button", { name: "Save note" })).toBeNull();
  expect(actions.notes.add).toHaveBeenCalledWith({ bag_id: 4, body: "Juicy" });
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("brings a half-written note back, and keeps it when saving fails", async () => {
  localStorage.setItem(KEY, "Half");
  actions.notes.add = vi.fn(async () => ({ error: { message: "You've reached the limit of 100 notes on a bag." } }));
  setup();
  await waitFor(() => expect(box().value).toBe("Half"));
  await fireEvent.click(button("Save note"));
  await waitFor(() => expect(document.getElementById("new-note-error")?.textContent).toContain("limit of 100 notes"));
  expect(box().value).toBe("Half");
  expect(localStorage.getItem(KEY)).toBe("Half");
});

it("refuses a note that's too long before sending it", async () => {
  setup();
  await fireEvent.input(box(), { target: { value: "x".repeat(5001) } });
  await fireEvent.click(button("Save note"));
  expect(document.getElementById("new-note-error")?.textContent).toBe(
    "A note can be at most 5,000 characters. This one has 5,001.",
  );
  expect(actions.notes.add).not.toHaveBeenCalled();
});

it("edits a note in place, and asks before discarding changes on Cancel", async () => {
  setup();
  await fireEvent.click(button(/^Edit note/));
  const edit = () => screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  await waitFor(() => expect(document.activeElement).toBe(edit()));
  await fireEvent.input(edit(), { target: { value: "Changed" } });
  expect(localStorage.getItem(`${KEY}:edits`)).toContain("Changed");
  await fireEvent.click(button("Cancel"));
  expect(screen.getByText("Discard unsaved changes?")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(button("Keep editing")));
  expect(localStorage.getItem(`${KEY}:edits`)).toContain("Changed");
  expect(edit().value).toBe("Changed");
  await fireEvent.click(button("Discard"));
  await waitFor(() => expect(document.activeElement).toBe(button(/^Edit note/)));
  expect(localStorage.getItem(`${KEY}:edits`)).toBeNull();
  await fireEvent.click(button(/^Edit note/));
  expect(edit().value).toBe(note.body);
  await fireEvent.input(edit(), { target: { value: "Changed" } });
  await fireEvent.click(button("Save"));
  expect(actions.notes.update).toHaveBeenCalledWith({ id: 9, body: "Changed" });
});

it("closes an unchanged note edit on Cancel without prompting", async () => {
  setup();
  await fireEvent.click(button(/^Edit note/));
  const edit = () => screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  await waitFor(() => expect(document.activeElement).toBe(edit()));
  await fireEvent.click(button("Cancel"));
  expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(button(/^Edit note/)));
  expect(screen.queryByLabelText(/^Edit note/, { selector: "textarea" })).toBeNull();
});

it("dismisses the discard prompt via Keep editing or Escape and restores focus to Cancel", async () => {
  setup();
  await fireEvent.click(button(/^Edit note/));
  const edit = () => screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  await fireEvent.input(edit(), { target: { value: "Changed" } });

  await fireEvent.click(button("Cancel"));
  await waitFor(() => expect(document.activeElement).toBe(button("Keep editing")));
  await fireEvent.click(button("Keep editing"));
  expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(button("Cancel")));
  expect(edit().value).toBe("Changed");
  expect(localStorage.getItem(`${KEY}:edits`)).toContain("Changed");

  await fireEvent.click(button("Cancel"));
  await waitFor(() => expect(document.activeElement).toBe(button("Keep editing")));
  await fireEvent.keyDown(button("Keep editing"), { key: "Escape" });
  expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(button("Cancel")));
  expect(edit().value).toBe("Changed");
});

it("clears the discard prompt when typing new input into the note", async () => {
  setup();
  await fireEvent.click(button(/^Edit note/));
  const edit = () => screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  await fireEvent.input(edit(), { target: { value: "Changed" } });
  await fireEvent.click(button("Cancel"));
  expect(screen.getByText("Discard unsaved changes?")).toBeTruthy();

  await fireEvent.input(edit(), { target: { value: "Changed again" } });
  expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  expect(button("Save")).toBeTruthy();
  expect(button("Cancel")).toBeTruthy();
  expect(localStorage.getItem(`${KEY}:edits`)).toContain("Changed again");
});

it("moves the discard prompt to a second modified note without discarding the first", async () => {
  const notes = [1, 2].map((id) => ({
    ...note,
    id,
    body: `Note ${id}`,
    created_at: `2026-12-0${id}T09:00:00.000Z`,
  }));
  const { container } = setup(notes);
  await fireEvent.click(screen.getByRole("button", { name: /^Edit note from Dec 1/ }));
  await fireEvent.input(screen.getByLabelText(/^Edit note from Dec 1/, { selector: "textarea" }), {
    target: { value: "Changed 1" },
  });
  await fireEvent.click(screen.getByRole("button", { name: /^Edit note from Dec 2/ }));
  await fireEvent.input(screen.getByLabelText(/^Edit note from Dec 2/, { selector: "textarea" }), {
    target: { value: "Changed 2" },
  });

  const cancelIn = (id: number) => container.querySelector<HTMLButtonElement>(`[data-note="${id}"] [data-cancel]`)!;
  await fireEvent.click(cancelIn(1));
  expect(container.querySelector('[data-note="1"] [role="group"]')).toBeTruthy();

  await fireEvent.click(cancelIn(2));
  expect(container.querySelector('[data-note="1"] [role="group"]')).toBeNull();
  expect(container.querySelector('[data-note="2"] [role="group"]')).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(button("Keep editing")));
  expect(screen.getByLabelText<HTMLTextAreaElement>(/^Edit note from Dec 1/, { selector: "textarea" }).value).toBe(
    "Changed 1",
  );
  expect(localStorage.getItem(`${KEY}:edits`)).toContain("Changed 1");
  expect(localStorage.getItem(`${KEY}:edits`)).toContain("Changed 2");
});

it("disables DiscardConfirm while a save is in progress", async () => {
  const { call, finish } = slow();
  actions.notes.add = call;
  setup();
  await fireEvent.click(button(/^Edit note/));
  const edit = () => screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  await fireEvent.input(edit(), { target: { value: "Changed" } });
  await fireEvent.click(button("Cancel"));
  expect(screen.getByText("Discard unsaved changes?")).toBeTruthy();

  await fireEvent.input(box(), { target: { value: "New note" } });
  await fireEvent.keyDown(box(), { key: "Enter", metaKey: true });

  expect(button("Discard").getAttribute("aria-disabled")).toBe("true");
  expect(button("Keep editing").getAttribute("aria-disabled")).toBe("true");
  await fireEvent.click(button("Discard"));
  expect(edit().value).toBe("Changed");

  finish();
  await waitFor(() => expect(screen.queryByText("Discard unsaved changes?")).toBeNull());
});

it("asks before deleting", async () => {
  setup();
  await fireEvent.click(button(/^Delete note/));
  expect(actions.notes.delete).not.toHaveBeenCalled();
  await fireEvent.click(button("Confirm delete"));
  expect(actions.notes.delete).toHaveBeenCalledWith({ id: 9 });
});

/** A save that finishes when told to. */
function slow() {
  let finish!: () => void;
  const call = vi.fn(() => new Promise<object>((resolve) => (finish = () => resolve({}))));
  return { call, finish: () => finish() };
}

it("keeps what's typed while a note saves", async () => {
  const { call, finish } = slow();
  actions.notes.add = call;
  setup([]);
  await fireEvent.input(box(), { target: { value: "offline note" } });
  await fireEvent.click(button("Save note"));
  await fireEvent.input(box(), { target: { value: "offline note PLUS MORE" } });
  finish();
  await waitFor(() => expect(box().value).toBe("PLUS MORE"));
  expect(localStorage.getItem(KEY)).toBe("PLUS MORE");
});

it("keeps what's typed while an edit saves", async () => {
  const { call, finish } = slow();
  actions.notes.update = call;
  setup();
  await fireEvent.click(button(/^Edit note/));
  const edit = () => screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  await fireEvent.input(edit(), { target: { value: "One" } });
  await fireEvent.click(button("Save"));
  await fireEvent.input(edit(), { target: { value: "One two" } });
  finish();
  await waitFor(() => expect(button("Save").disabled).toBe(false));
  expect(edit().value).toBe("One two");
  expect(localStorage.getItem(`${KEY}:edits`)).toContain("One two");
});

it("keeps unsaved edits when another note is edited, saved or deleted, and after the page reloads", async () => {
  const notes = [1, 2, 3].map((id) => ({
    ...note,
    id,
    body: `Note ${id}`,
    created_at: `2026-12-0${id}T09:00:00.000Z`,
  }));
  const edits = () =>
    screen.queryAllByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" }).map((el) => el.value);
  setup(notes);
  await fireEvent.click(screen.getByRole("button", { name: /^Edit note from Dec 1/ }));
  await fireEvent.input(screen.getByLabelText(/^Edit note from Dec 1/, { selector: "textarea" }), {
    target: { value: "Changed" },
  });
  await fireEvent.click(screen.getByRole("button", { name: /^Edit note from Dec 2/ }));
  expect(edits()).toEqual(["Changed", "Note 2"]);
  await fireEvent.input(box(), { target: { value: "New" } });
  await fireEvent.click(button("Save note"));
  await waitFor(() => expect(box().value).toBe(""));
  await fireEvent.click(screen.getByRole("button", { name: /^Delete note from Dec 3/ }));
  await fireEvent.click(button("Confirm delete"));
  await waitFor(() => expect(actions.notes.delete).toHaveBeenCalled());
  expect(edits()).toEqual(["Changed", "Note 2"]);
  cleanup();
  setup(notes);
  await waitFor(() => expect(edits()).toEqual(["Changed"]));
});

it("doesn't put an old edit on a new note that got the same id", async () => {
  localStorage.setItem(`${KEY}:edits`, JSON.stringify({ "9:2026-11-01T00:00:00.000Z": "Old" }));
  setup();
  await waitFor(() => expect(button(/^Edit note/)).toBeTruthy());
  expect(screen.queryByLabelText(/^Edit note/, { selector: "textarea" })).toBeNull();
});

const shown = (body: string) => setup([{ ...note, body }]).container.querySelector<HTMLElement>("[data-note-text]")!;

it("formats lists, bold, italic, headings and links", () => {
  const el = shown("## Pours\n3. *Third* pour\n   - **slow**\n\nFrom [the shop](https://x.test/?a=1&b=2)");
  expect(el.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
  const paragraphs = [...el.querySelectorAll("p")];
  expect(paragraphs[0]!.textContent).toBe("Pours");
  expect(paragraphs[0]!.classList.contains("font-semibold")).toBe(true);
  expect(paragraphs.at(-1)!.textContent).toBe("From the shop");
  expect(paragraphs.at(-1)!.classList.contains("font-semibold")).toBe(false);
  expect(el.querySelector("ol > li > span")!.textContent).toBe("3.");
  expect(el.querySelector("ol ul strong")!.textContent).toBe("slow");
  expect(el.querySelector("ol em")!.textContent).toBe("Third");
  const link = el.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("https://x.test/?a=1&b=2");
  expect(link.target).toBe("_blank");
  expect(link.rel).toBe("noopener noreferrer nofollow");
});

it("never turns a note into HTML", () => {
  for (const body of [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    "[x](javascript:alert(1))",
    "[x](data:text/html,<b>x</b>)",
    "&lt;img src=x&gt;",
    '**<img src=x onerror="alert(1)">**',
    '- <svg onload="alert(1)">',
  ]) {
    const el = shown(body);
    expect(el.querySelector("script, img, svg, a, b"), body).toBeNull();
    expect(el.textContent!.replace(/^•\s*/, ""), body).toBe(body.replace(/^- |^\*\*|\*\*$/g, ""));
    cleanup();
  }
});

it("keeps quotes in an address inside the address", () => {
  const el = shown(`[x](https://x.test/"onmouseover="alert(1)) https://x.test/'onclick='alert(1)`);
  for (const link of el.querySelectorAll("a"))
    expect(link.getAttributeNames().filter((n) => n.startsWith("on"))).toEqual([]);
  expect(el.querySelector("a")!.getAttribute("href")).toBe('https://x.test/"onmouseover="alert(1)');
});

it("continues a list on Enter and keeps the draft, but not while composing or selecting", async () => {
  setup([]);
  await fireEvent.input(box(), { target: { value: "- a" } });
  box().setSelectionRange(3, 3);
  await fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
  await fireEvent.keyDown(box(), { key: "Enter", keyCode: 229 });
  await fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
  box().setSelectionRange(2, 3);
  await fireEvent.keyDown(box(), { key: "Enter" });
  expect(box().value).toBe("- a");
  box().setSelectionRange(3, 3);
  await fireEvent.keyDown(box(), { key: "Enter" });
  expect(box().value).toBe("- a\n- ");
  expect(localStorage.getItem(KEY)).toBe("- a\n- ");
  await fireEvent.keyDown(box(), { key: "Enter" });
  expect(box().value).toBe("- a\n");
  await fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
  expect(actions.notes.add).toHaveBeenCalled();
});

it("continues a list in an edit too, through the command that keeps undo working", async () => {
  const command = vi.fn((_name: string, _ui: boolean, text: string) => {
    const el = document.activeElement as HTMLTextAreaElement;
    el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
    el.dispatchEvent(new InputEvent("input", { bubbles: true }));
    return true;
  });
  document.execCommand = command as unknown as typeof document.execCommand;
  try {
    setup([{ ...note, body: "1. a" }]);
    await fireEvent.click(button(/^Edit note/));
    const edit = screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
    await waitFor(() => expect(document.activeElement).toBe(edit));
    edit.setSelectionRange(4, 4);
    await fireEvent.keyDown(edit, { key: "Enter" });
    expect(command).toHaveBeenLastCalledWith("insertText", false, "\n2. ");
    expect(edit.value).toBe("1. a\n2. ");
    expect(localStorage.getItem(`${KEY}:edits`)).toContain("2. ");
    await fireEvent.keyDown(edit, { key: "Enter" });
    expect(command).toHaveBeenLastCalledWith("delete", false, "");
    expect(edit.value).toBe("1. a\n");
  } finally {
    Reflect.deleteProperty(document, "execCommand");
  }
});

it("shows the formatting in both boxes as text, hidden from screen readers", async () => {
  const typed = '**a** _b_ <img src=x onerror="alert(1)">\n';
  setup([{ ...note, body: "# c" }]);
  await fireEvent.input(box(), { target: { value: typed } });
  const copy = box().nextElementSibling!;
  expect(copy.getAttribute("aria-hidden")).toBe("true");
  expect(copy.textContent).toBe(`${typed}\n`);
  expect(copy.querySelector("img")).toBeNull();
  expect([...copy.querySelectorAll(".note-mark")].map((el) => el.textContent)).toEqual(["**", "**", "_", "_"]);
  expect(copy.querySelector(".note-strong")!.textContent).toBe("a");
  expect(copy.querySelector(".note-em")!.textContent).toBe("b");
  const plainSpan = [...copy.querySelectorAll("span")].find((el) => el.textContent === " ");
  expect(plainSpan?.getAttribute("class") ?? "").toBe("");
  await fireEvent.click(button(/^Edit note/));
  const edit = screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  expect(edit.nextElementSibling!.querySelector(".note-mark")!.textContent).toBe("# ");
});

it("switches to the formatted copy once the page is ready", async () => {
  setup([]);
  await waitFor(() => expect(box().closest(".note-box")!.hasAttribute("data-ready")).toBe(true));
});

it("skips hidden-padding probe insertion on non-WebKit browsers", async () => {
  const supports = vi.fn(() => false);
  vi.stubGlobal("CSS", { supports });
  const afterSpy = vi.spyOn(HTMLTextAreaElement.prototype, "after");

  setup();
  await waitFor(() => expect(box().closest(".note-box")!.hasAttribute("data-ready")).toBe(true));
  await fireEvent.click(button(/^Edit note/));
  const edit = screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });

  expect(supports).toHaveBeenCalledWith("-webkit-touch-callout", "none");
  expect(afterSpy).not.toHaveBeenCalled();
  expect(box().parentElement!.style.getPropertyValue("--hidden-padding")).toBe("");
  expect(edit.parentElement!.style.getPropertyValue("--hidden-padding")).toBe("");
});

it("probes hidden padding once per computed font on WebKit browsers and caches the result", async () => {
  vi.stubGlobal("CSS", {
    supports: vi.fn((prop: string, value?: string) => prop === "-webkit-touch-callout" && value === "none"),
  });
  let font = "16px sans-serif";
  const origGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
    const style = origGetComputedStyle(el);
    return new Proxy(style, {
      get(target, prop) {
        if (prop === "font") return font;
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  });

  const afterSpy = vi.spyOn(HTMLTextAreaElement.prototype, "after").mockImplementation(((
    span: HTMLSpanElement,
    probe: HTMLTextAreaElement,
  ) => {
    span.getBoundingClientRect = () => ({ width: 100, height: 20 }) as DOMRect;
    Object.defineProperty(probe, "scrollHeight", {
      configurable: true,
      get: () => (Number.parseFloat(probe.style.width) >= 106.1 ? 20 : 40),
    });
  }) as unknown as typeof HTMLTextAreaElement.prototype.after);

  setup();
  await waitFor(() => expect(box().parentElement!.style.getPropertyValue("--hidden-padding")).toBe("3px"));
  expect(afterSpy).toHaveBeenCalledTimes(1);

  await fireEvent.click(button(/^Edit note/));
  const edit = screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  expect(edit.parentElement!.style.getPropertyValue("--hidden-padding")).toBe("3px");
  expect(afterSpy).toHaveBeenCalledTimes(1);

  cleanup();
  font = "18px serif";
  setup([]);
  await waitFor(() => expect(box().parentElement!.style.getPropertyValue("--hidden-padding")).toBe("3px"));
  expect(afterSpy).toHaveBeenCalledTimes(2);
});

it("falls back to the cached probe when CSS.supports is unavailable", async () => {
  vi.stubGlobal("CSS", undefined);
  const afterSpy = vi.spyOn(HTMLTextAreaElement.prototype, "after");

  setup();
  await waitFor(() => expect(box().closest(".note-box")!.hasAttribute("data-ready")).toBe(true));
  await fireEvent.click(button(/^Edit note/));
  expect(afterSpy).toHaveBeenCalledTimes(1);
});

it("reads copy.offsetHeight once per input update and scrolls when growing", async () => {
  vi.stubGlobal("CSS", { supports: vi.fn(() => false) });
  setup([]);
  const textarea = box();
  const copy = textarea.nextElementSibling as HTMLDivElement;
  const noteBox = textarea.closest(".note-box") as HTMLDivElement;
  const scrollIntoView = vi.fn();
  noteBox.scrollIntoView = scrollIntoView;

  let currentHeight = 80;
  const offsetHeightSpy = vi.fn(() => currentHeight);
  Object.defineProperty(copy, "offsetHeight", { configurable: true, get: offsetHeightSpy });

  textarea.focus();
  await fireEvent.input(textarea, { target: { value: "First line\nSecond line" } });
  expect(offsetHeightSpy).toHaveBeenCalledTimes(1);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });

  currentHeight = 80;
  offsetHeightSpy.mockClear();
  scrollIntoView.mockClear();
  await fireEvent.input(textarea, { target: { value: "First line\nSecond line!" } });
  expect(offsetHeightSpy).toHaveBeenCalledTimes(1);
  expect(scrollIntoView).not.toHaveBeenCalled();
});
