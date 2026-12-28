import { cleanup, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TagManager from "../../src/components/TagManager.svelte";
import type { Options } from "../../src/lib/db/options";
import { dismissToasts, initToastHost } from "../../src/lib/toast";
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
let toastHost: HTMLDivElement | undefined;
let disposeToastHost: (() => void) | undefined;
const options = () => ({ roasters: [], origins: [], tags: notes.map((n) => ({ ...n })) }) as unknown as Options;

beforeEach(() => {
  localStorage.clear();
  toastHost = document.createElement("div");
  toastHost.setAttribute("data-toast-host", "");
  document.body.appendChild(toastHost);
  disposeToastHost = initToastHost();
  notes = [
    { id: 1, kind: "tasting_note", name: "Alpha", family: first, bags: 1 },
    { id: 2, kind: "tasting_note", name: "Apricot", family: second, bags: 1 },
    { id: 3, kind: "tasting_note", name: "Mystery", family: null, bags: 1 },
  ];
  actions.options = {
    list: vi.fn(async () => ({ data: options() })),
    update: vi.fn(async ({ id, ...change }: { id: number; name?: string; family?: Family | null }) => {
      const { name, family } = change;
      notes = notes.map((n) =>
        n.id === id ? { ...n, ...(name !== undefined && { name }), ...(family !== undefined && { family }) } : n,
      );
      return { data: {} };
    }),
    merge: vi.fn(async ({ id }: { id: number }) => {
      notes = notes.filter((n) => n.id !== id);
      return { data: { undo: {} } };
    }),
  };
});
afterEach(() => {
  dismissToasts();
  disposeToastHost?.();
  disposeToastHost = undefined;
  toastHost?.remove();
  toastHost = undefined;
  cleanup();
  delete actions.options;
});

function setup() {
  render(TagManager, { options: options(), list: "tasting_note" });
  return userEvent.setup();
}
const family = (f: Family | null) =>
  within(screen.getByRole("heading", { name: new RegExp(`^${f ? FAMILY_LABEL[f] : "No family"}`) })).getByRole(
    "button",
  );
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

it("anchors focus in No family, keeps the destination family collapsed, and supports toast undo", async () => {
  notes = [
    { id: 1, kind: "tasting_note", name: "Alpha", family: first, bags: 1 },
    { id: 2, kind: "tasting_note", name: "Apricot", family: second, bags: 1 },
    { id: 3, kind: "tasting_note", name: "Mystery", family: null, bags: 1 },
    { id: 4, kind: "tasting_note", name: "Zesty", family: null, bags: 1 },
  ];
  const user = setup();
  await user.click(note("Mystery")!);
  await user.selectOptions(screen.getByRole("combobox", { name: "Flavor family" }), first);

  await waitFor(() => expect(note("Mystery")).toBeNull());
  expect(isOpen(first)).toBe(false);
  expect(isOpen(null)).toBe(true);
  expect(family(first).textContent).toContain("2 tasting notes");
  expect(screen.queryByRole("combobox", { name: "Flavor family" })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(note("Zesty")));

  expect(document.body.textContent).toContain(`Family: ${FAMILY_LABEL[first]}`);
  const undoBtn = screen.getByRole("button", { name: "Undo" });
  await user.click(undoBtn);

  await waitFor(() => expect(note("Mystery")).toBeTruthy());
  expect(isOpen(first)).toBe(false);
  expect(family(first).textContent).toContain("1 tasting note");
});

it("keeps destination families collapsed across repeated assignments and falls back cleanly when No family empties", async () => {
  notes = [
    { id: 1, kind: "tasting_note", name: "Alpha", family: first, bags: 1 },
    { id: 2, kind: "tasting_note", name: "Apricot", family: second, bags: 1 },
    { id: 3, kind: "tasting_note", name: "Mystery", family: null, bags: 1 },
    { id: 4, kind: "tasting_note", name: "Zesty", family: null, bags: 1 },
  ];
  const user = setup();

  await user.click(note("Mystery")!);
  await user.selectOptions(screen.getByRole("combobox", { name: "Flavor family" }), first);
  await waitFor(() => expect(note("Mystery")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(note("Zesty")));
  expect([isOpen(first), isOpen(second), isOpen(null)]).toEqual([false, false, true]);

  await user.click(note("Zesty")!);
  await user.selectOptions(screen.getByRole("combobox", { name: "Flavor family" }), second);
  await waitFor(() => expect(note("Zesty")).toBeNull());
  expect(screen.queryByRole("heading", { name: /^No family/ })).toBeNull();
  expect([isOpen(first), isOpen(second)]).toEqual([false, false]);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("searchbox")));
  expect(document.activeElement).not.toBe(document.body);
});

it("keeps an already-open destination family open while collapsing the moved note and anchoring focus in No family", async () => {
  notes = [
    { id: 1, kind: "tasting_note", name: "Alpha", family: first, bags: 1 },
    { id: 2, kind: "tasting_note", name: "Mystery", family: null, bags: 1 },
    { id: 3, kind: "tasting_note", name: "Zesty", family: null, bags: 1 },
  ];
  const user = setup();

  await user.click(family(first));
  expect(isOpen(first)).toBe(true);

  await user.click(note("Mystery")!);
  await user.selectOptions(screen.getByRole("combobox", { name: "Flavor family" }), first);

  await waitFor(() => expect(screen.queryByRole("combobox", { name: "Flavor family" })).toBeNull());
  expect(isOpen(first)).toBe(true);
  expect(note("Mystery")).toBeTruthy();
  expect(note("Mystery")?.getAttribute("aria-expanded")).toBe("false");
  await waitFor(() => expect(document.activeElement).toBe(note("Zesty")));
});

it("keeps the editor open and focused on the Flavor family select when grouping is off", async () => {
  const user = setup();
  await user.click(screen.getByRole("switch", { name: "Group by family" }));
  await user.click(note("Mystery")!);
  const select = screen.getByRole("combobox", { name: "Flavor family" });
  await user.selectOptions(select, first);

  await waitFor(() => expect(actions.options?.update).toHaveBeenCalledWith({ table: "tags", id: 3, family: first }));
  const currentSelect = screen.getByRole("combobox", { name: "Flavor family" });
  expect(currentSelect).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(currentSelect));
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

it("orders non-empty families canonically with null and undefined notes last", () => {
  const [pink, , yellow] = FAMILIES;
  const sweet = FAMILIES[FAMILIES.length - 1];
  notes = [
    { id: 1, kind: "tasting_note", name: "Caramel", family: sweet, bags: 1 },
    { id: 2, kind: "tasting_note", name: "Loose", family: null, bags: 0 },
    { id: 3, kind: "tasting_note", name: "Lemon", family: yellow, bags: 2 },
    { id: 4, kind: "tasting_note", name: "Missing", family: undefined as unknown as Family | null, bags: 1 },
    { id: 5, kind: "tasting_note", name: "Rose", family: pink, bags: 1 },
  ];
  setup();
  const headings = screen.getAllByRole("heading").map((h) => h.textContent?.trim() ?? "");
  expect(headings).toEqual([
    `${FAMILY_LABEL[pink]} 1 tasting note`,
    `${FAMILY_LABEL[yellow]} 1 tasting note`,
    `${FAMILY_LABEL[sweet]} 1 tasting note`,
    "No family 2 tasting notes",
  ]);
  expect(note("Loose")).toBeTruthy();
  expect(note("Missing")).toBeTruthy();
});

it("filters notes across families in canonical order and omits empty matches", async () => {
  notes = [
    { id: 1, kind: "tasting_note", name: "Blackberry", family: "purple", bags: 2 },
    { id: 2, kind: "tasting_note", name: "Chocolate", family: "brown", bags: 3 },
    { id: 3, kind: "tasting_note", name: "Wild berry", family: null, bags: 1 },
    { id: 4, kind: "tasting_note", name: "Strawberry", family: "red", bags: 1 },
    { id: 5, kind: "tasting_note", name: "Lemon", family: "yellow", bags: 1 },
  ];
  const user = setup();
  const search = screen.getByRole("searchbox");
  await user.type(search, "berry");

  const headings = screen.getAllByRole("heading").map((h) => h.textContent?.trim() ?? "");
  expect(headings).toEqual([
    `${FAMILY_LABEL.red} 1 tasting note`,
    `${FAMILY_LABEL.purple} 1 tasting note`,
    "No family 1 tasting note",
  ]);
  expect(note("Strawberry")).toBeTruthy();
  expect(note("Blackberry")).toBeTruthy();
  expect(note("Wild berry")).toBeTruthy();
  expect(note("Chocolate")).toBeNull();
  expect(note("Lemon")).toBeNull();

  await user.clear(search);
  await user.type(search, "zzzz");
  expect(screen.queryAllByRole("heading")).toHaveLength(0);
  expect(screen.getByText("Nothing matches “zzzz”.")).toBeTruthy();
});

it("updates merge confirmation copy across targets and notes", async () => {
  notes = [
    { id: 1, kind: "tasting_note", name: "Alpha", family: first, bags: 3 },
    { id: 2, kind: "tasting_note", name: "Apricot", family: second, bags: 1 },
    { id: 3, kind: "tasting_note", name: "Mystery", family: null, bags: 2 },
    { id: 4, kind: "tasting_note", name: "Unused", family: null, bags: 0 },
  ];
  const user = setup();
  const pickTarget = async (label: string) => {
    const select = screen.getByRole("combobox", { name: "Merge into" });
    // happy-dom doesn't match :checked on options, so Svelte reads the first enabled one.
    for (const opt of select.querySelectorAll("option")) opt.disabled = opt.textContent !== label;
    await user.selectOptions(select, label);
  };

  await user.click(note("Mystery")!);
  await pickTarget("Alpha");
  await user.click(screen.getByRole("button", { name: "Merge" }));
  expect(screen.getByText(/Moves 2 bags to Alpha and removes Mystery\./)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Back" }));
  await pickTarget("Apricot");
  await user.click(screen.getByRole("button", { name: "Merge" }));
  expect(screen.getByText(/Moves 2 bags to Apricot and removes Mystery\./)).toBeTruthy();

  await user.click(note("Unused")!);
  expect(screen.queryByRole("button", { name: "Yes, merge" })).toBeNull();
  await pickTarget("Alpha");
  await user.click(screen.getByRole("button", { name: "Merge" }));
  expect(screen.getByText(/Folds Unused into Alpha and removes Unused\./)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Yes, merge" }));
  await waitFor(() => expect(note("Unused")).toBeNull());
  expect(actions.options?.merge).toHaveBeenCalledWith({ table: "tags", id: 4, into: 1 });
  expect(note("Alpha")).toBeTruthy();
});

it("leaves focus where the user moved it while the family was saving", async () => {
  const user = setup();
  const pending = Promise.withResolvers<void>();
  actions.options!.update = vi.fn(async () => {
    await pending.promise;
    notes[2]!.family = first;
    return { data: {} };
  });
  await user.click(note("Mystery")!);
  await user.selectOptions(screen.getByRole("combobox", { name: "Flavor family" }), first);
  const toggle = screen.getByRole("switch", { name: "Group by family" });
  toggle.focus();
  pending.resolve();
  await waitFor(() => expect(note("Mystery")).toBeNull());
  expect(document.activeElement).toBe(toggle);
});
