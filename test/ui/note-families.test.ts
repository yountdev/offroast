import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TagManager from "../../src/components/TagManager.svelte";
import type { Options } from "../../src/lib/db/options";
import { FAMILY_LABEL } from "../../src/lib/ui";
import { FAMILIES, type Family } from "../../src/shared/enums";
import { actions } from "../helpers/astro-actions";

const [first, second] = FAMILIES;
interface Note {
  id: number;
  kind: "tasting_note";
  name: string;
  family: Family | null;
  bags: number;
}
let notes: Note[];
const options = () => ({ roasters: [], origins: [], tags: notes.map((n) => ({ ...n })) }) as unknown as Options;

beforeEach(() => {
  localStorage.clear();
  notes = [
    { id: 1, kind: "tasting_note", name: "Alpha", family: first, bags: 1 },
    { id: 2, kind: "tasting_note", name: "Apricot", family: second, bags: 1 },
    { id: 3, kind: "tasting_note", name: "Mystery", family: null, bags: 1 },
  ];
  actions.options = {
    list: vi.fn(async () => ({ data: options() })),
    update: vi.fn(async ({ id, ...change }: { id: number; name?: string; family?: Family | null }) => {
      const { name, family } = change;
      notes = notes.map((n) => (n.id === id ? { ...n, ...(name !== undefined && { name }), ...(family !== undefined && { family }) } : n));
      return { data: {} };
    }),
    merge: vi.fn(async ({ id }: { id: number }) => {
      notes = notes.filter((n) => n.id !== id);
      return { data: { undo: {} } };
    }),
  };
});
afterEach(() => {
  cleanup();
  delete actions.options;
});

function setup() {
  render(TagManager, { options: options(), list: "tasting_note" });
  return userEvent.setup();
}
const family = (f: Family | null) => within(screen.getByRole("heading", { name: new RegExp(`^${f ? FAMILY_LABEL[f] : "No family"}`) })).getByRole("button");
const isOpen = (f: Family | null) => family(f).getAttribute("aria-expanded") === "true";
const note = (name: string) => screen.queryByRole("button", { name: new RegExp(`^${name}`) });

it("starts with every family closed except No family", () => {
  setup();
  expect([isOpen(first), isOpen(second), isOpen(null)]).toEqual([false, false, true]);
  expect(note("Alpha")).toBeNull();
  expect(note("Mystery")).toBeTruthy();
});

it("opens several families at once, by keyboard too", async () => {
  const user = setup();
  await user.click(family(first));
  family(second).focus();
  await user.keyboard("{Enter}");
  expect(note("Alpha")).toBeTruthy();
  expect(note("Apricot")).toBeTruthy();
  await user.click(family(first));
  expect(note("Alpha")).toBeNull();
  expect(note("Apricot")).toBeTruthy();
});

it("opens matching families for a search and closes them when it's cleared", async () => {
  const user = setup();
  const search = screen.getByRole("searchbox");
  await user.type(search, "a");
  expect(note("Alpha")).toBeTruthy();
  expect(note("Apricot")).toBeTruthy();
  await user.click(family(first));
  expect(note("Alpha")).toBeNull();
  await user.type(search, "l");
  expect(note("Alpha")).toBeTruthy();
  await user.click(note("Alpha")!);
  await user.click(note("Alpha")!);
  await user.clear(search);
  expect([isOpen(first), isOpen(second), isOpen(null)]).toEqual([false, false, true]);
});

it("keeps the note being edited in view when a search is cleared", async () => {
  const user = setup();
  const search = screen.getByRole("searchbox");
  await user.type(search, "alpha");
  await user.click(note("Alpha")!);
  await user.clear(search);
  expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  await user.click(note("Alpha")!);
  expect(note("Alpha")).toBeTruthy();
});

it("follows a note into its new family", async () => {
  const user = setup();
  await user.click(note("Mystery")!);
  await user.selectOptions(screen.getByRole("combobox", { name: "Flavor family" }), first);
  await waitFor(() => expect(isOpen(first)).toBe(true));
  const select = screen.getByRole("combobox", { name: "Flavor family" });
  await waitFor(() => expect(document.activeElement).toBe(select));
  await user.click(note("Mystery")!);
  expect(note("Mystery")).toBeTruthy();
});

it("keeps a renamed note in view", async () => {
  const user = setup();
  await user.click(family(first));
  await user.click(note("Alpha")!);
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Beta{Enter}");
  await waitFor(() => expect(note("Beta")).toBeTruthy());
  expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
});

it("shows the note that another was merged into", async () => {
  const user = setup();
  await user.click(note("Mystery")!);
  const target = screen.getByRole("combobox", { name: "Merge into" });
  // happy-dom doesn't match :checked on options, so Svelte reads the first enabled one.
  target.querySelector("option")!.disabled = true;
  await user.selectOptions(target, "Alpha");
  await user.click(screen.getByRole("button", { name: "Merge" }));
  await user.click(screen.getByRole("button", { name: "Yes, merge" }));
  await waitFor(() => expect(note("Mystery")).toBeNull());
  expect(note("Alpha")).toBeTruthy();
});

it("closes the editor along with its family", async () => {
  const user = setup();
  await user.click(family(first));
  await user.click(note("Alpha")!);
  await user.click(family(first));
  expect(isOpen(first)).toBe(false);
  await user.click(family(first));
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
});

it("lists every note when grouping is off", async () => {
  const user = setup();
  await user.click(screen.getByRole("switch", { name: "Group by family" }));
  expect(screen.queryAllByRole("heading")).toHaveLength(0);
  for (const name of ["Alpha", "Apricot", "Mystery"]) expect(note(name)).toBeTruthy();
});
