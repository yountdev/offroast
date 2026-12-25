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
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  await fireEvent.click(button("Cancel"));
  await waitFor(() => expect(document.activeElement).toBe(button(/^Edit note/)));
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
