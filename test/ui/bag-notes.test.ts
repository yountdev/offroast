import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BagNotes from "../../src/components/bags/BagNotes.svelte";
import { actions } from "../helpers/astro-actions";

vi.mock("../../src/lib/toast", () => ({ reloadWithToast: vi.fn() }));

const KEY = "offroast:note-draft:4:2026-12-01 09:00:00";
const bag = { id: 4, created_at: "2026-12-01 09:00:00" };
const note = { id: 9, bag_id: 4, body: "15g in\n<b>250g</b> out", created_at: "2026-12-02T02:05:00.000Z" };
const setup = (notes = [note]) => render(BagNotes, { props: { bag, notes, timeZone: "America/New_York" } });
const box = () => screen.getByLabelText<HTMLTextAreaElement>("New note");
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });

beforeEach(() => {
  localStorage.clear();
  actions.notes = { add: vi.fn(async () => ({})), update: vi.fn(async () => ({})), delete: vi.fn(async () => ({})) };
});
afterEach(cleanup);

it("shows notes as plain text with the account's time", () => {
  const { container } = setup();
  expect(container.querySelector("li p")!.textContent).toBe(note.body);
  expect(container.querySelector("li b")).toBeNull();
  expect(container.querySelector("time")!.textContent).toBe("Dec 1, 2026, 9:05\u00a0PM");
});

it("saves a note and forgets the draft", async () => {
  setup([]);
  expect(button("Save note").disabled).toBe(true);
  await fireEvent.input(box(), { target: { value: "Juicy" } });
  expect(localStorage.getItem(KEY)).toBe("Juicy");
  await fireEvent.click(button("Save note"));
  await waitFor(() => expect(box().value).toBe(""));
  expect(actions.notes.add).toHaveBeenCalledWith({ bag_id: 4, body: "Juicy" });
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("brings a half-written note back, and keeps it when saving fails", async () => {
  localStorage.setItem(KEY, "Half");
  actions.notes.add = vi.fn(async () => ({ error: { message: "You've reached the limit of 100 notes on a bag." } }));
  setup();
  await waitFor(() => expect(box().value).toBe("Half"));
  await fireEvent.click(button("Save note"));
  expect((await screen.findByRole("alert")).textContent).toContain("limit of 100 notes");
  expect(box().value).toBe("Half");
  expect(localStorage.getItem(KEY)).toBe("Half");
});

it("refuses a note that's too long before sending it", async () => {
  setup();
  await fireEvent.input(box(), { target: { value: "x".repeat(5001) } });
  await fireEvent.click(button("Save note"));
  expect(screen.getByRole("alert").textContent).toBe("A note can be at most 5,000 characters. This one has 5,001.");
  expect(actions.notes.add).not.toHaveBeenCalled();
});

it("edits a note in place, and Cancel puts it back", async () => {
  setup();
  await fireEvent.click(button(/^Edit note/));
  const edit = () => screen.getByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" });
  await waitFor(() => expect(document.activeElement).toBe(edit()));
  await fireEvent.input(edit(), { target: { value: "Changed" } });
  expect(localStorage.getItem(`${KEY}:edits`)).toContain("Changed");
  await fireEvent.click(button("Cancel"));
  await waitFor(() => expect(document.activeElement).toBe(button(/^Edit note/)));
  expect(localStorage.getItem(`${KEY}:edits`)).toBeNull();
  await fireEvent.click(button(/^Edit note/));
  expect(edit().value).toBe(note.body);
  await fireEvent.input(edit(), { target: { value: "Changed" } });
  await fireEvent.click(button("Save"));
  expect(actions.notes.update).toHaveBeenCalledWith({ id: 9, body: "Changed" });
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
  const notes = [1, 2, 3].map((id) => ({ ...note, id, body: `Note ${id}`, created_at: `2026-12-0${id}T09:00:00.000Z` }));
  const edits = () => screen.queryAllByLabelText<HTMLTextAreaElement>(/^Edit note/, { selector: "textarea" }).map((el) => el.value);
  setup(notes);
  await fireEvent.click(screen.getByRole("button", { name: /^Edit note from Dec 1/ }));
  await fireEvent.input(screen.getByLabelText(/^Edit note from Dec 1/, { selector: "textarea" }), { target: { value: "Changed" } });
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
