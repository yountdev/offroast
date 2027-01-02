import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BagEditor from "../../src/components/bags/BagEditor.svelte";
import BagForm from "../../src/components/bags/BagForm.svelte";
import BagNotes from "../../src/components/bags/BagNotes.svelte";
import DeleteBag from "../../src/components/bags/DeleteBag.svelte";
import DosesBand from "../../src/components/bags/DosesBand.svelte";
import { NEW_BAG, type PickerLists } from "../../src/components/bags/types";
import type { Bag } from "../../src/lib/db/bags";
import { actions } from "../helpers/astro-actions";

const lists: PickerLists = {
  roasters: [],
  origins: [],
  regions: [],
  producers: [],
  farms: [],
  processing: [],
  varietals: [],
  tasting_notes: [],
};

function makeBag(overrides: Partial<Bag> = {}): Bag {
  return {
    id: 42,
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
    days_rested: 20,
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

function assertPersistentAlert(el: Element | null): asserts el is HTMLElement {
  expect(el).not.toBeNull();
  expect(el?.getAttribute("role")).toBe("alert");
  expect(el?.getAttribute("aria-live")).toBe("assertive");
  expect(el?.getAttribute("aria-atomic")).toBe("true");
  expect(el?.classList.contains("block")).toBe(true);
  expect(el?.classList.contains("empty:hidden")).toBe(true);
  expect(el?.textContent).toBe("");
}

function dispatchToggle(popover: HTMLElement, newState: "open" | "closed") {
  const event = new Event("toggle") as Event & { newState: string; oldState: string };
  event.newState = newState;
  event.oldState = newState === "open" ? "closed" : "open";
  popover.dispatchEvent(event);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("BagForm focus preservation and persistent LiveStatus alert", () => {
  it("keeps focus on submit button and input during submission, guards duplicates, and updates the pre-mounted alert on error", async () => {
    const user = userEvent.setup();
    const first = Promise.withResolvers<string | null>();
    const second = Promise.withResolvers<string | null>();
    const submit = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const { container } = render(BagForm, {
      props: {
        initial: { ...NEW_BAG, name: "Kamwangi AA", roast_date: "2026-12-01" },
        lists,
        today: "2026-12-10",
        submitLabel: "Save changes",
        cancelHref: "/all",
        submit,
      },
    });

    const actionsBar = container.querySelector<HTMLElement>("[data-form-actions]")!;
    const alert = actionsBar.querySelector('[role="alert"]');
    assertPersistentAlert(alert);

    const fieldset = container.querySelector("fieldset")!;
    const submitBtn = screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
    const cancelBtn = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;

    submitBtn.focus();
    await user.click(submitBtn);

    expect(submitBtn.getAttribute("aria-disabled")).toBe("true");
    expect(submitBtn.disabled).toBe(false);
    expect(cancelBtn.getAttribute("aria-disabled")).toBe("true");
    expect(cancelBtn.disabled).toBe(false);
    expect(fieldset.disabled).toBe(false);
    expect(fieldset.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(submitBtn);

    // Duplicate click while busy is ignored.
    await user.click(submitBtn);
    expect(submit).toHaveBeenCalledTimes(1);

    first.resolve("Server error while saving.");
    await waitFor(() => {
      expect(alert.textContent).toBe("Server error while saving.");
    });
    expect(actionsBar.querySelector('[role="alert"]')).toBe(alert);
    expect(submitBtn.getAttribute("aria-disabled")).toBeNull();
    expect(fieldset.getAttribute("aria-busy")).toBeNull();
    expect(document.activeElement).toBe(submitBtn);

    // Enter-key submission from an input keeps focus on that input and blocks duplicate Enter submission.
    const nameInput = screen.getByLabelText("Name") as HTMLInputElement;
    nameInput.focus();
    await fireEvent.submit(container.querySelector("form")!);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(nameInput);

    await fireEvent.submit(container.querySelector("form")!);
    expect(submit).toHaveBeenCalledTimes(2);

    second.reject(new Error("Connection lost."));
    await waitFor(() => {
      expect(alert.textContent).toBe("Connection lost.");
    });
    expect(document.activeElement).toBe(nameInput);
  });

  it("restores focus to primary submit button when Save anyway unmounts and submission fails", async () => {
    const user = userEvent.setup();
    const req = Promise.withResolvers<string | null>();
    const submit = vi.fn().mockReturnValue(req.promise);

    render(BagForm, {
      props: {
        initial: { ...NEW_BAG, name: "Kamwangi AA" },
        lists,
        today: "2026-12-10",
        adding: true,
        submitLabel: "Add bag",
        submit,
      },
    });

    const submitBtn = screen.getByRole("button", { name: "Add bag" });
    await user.click(submitBtn);
    const saveAnyway = screen.getByRole("button", { name: "Save anyway" });
    saveAnyway.focus();
    await user.click(saveAnyway);

    // Save anyway unmounted; simulate focus falling to body before failure resolves.
    document.body.focus();
    req.resolve("Could not create bag.");

    await waitFor(() => {
      expect(document.activeElement).toBe(submitBtn);
    });
  });
});

describe("BagEditor focus preservation and persistent LiveStatus alerts", () => {
  it("preserves focus on primary action, blocks duplicates, and updates pre-mounted top-level alert on error", async () => {
    const user = userEvent.setup();
    const req = Promise.withResolvers<{ error?: { message: string } }>();
    actions.bags.update = vi.fn().mockReturnValue(req.promise);

    const { container } = render(BagEditor, {
      props: { bag: makeBag({ state: "sealed" }), today: "2026-12-10" },
    });

    const topAlert = container.querySelector('.note-error[role="alert"]');
    assertPersistentAlert(topAlert);

    const openBtn = screen.getByRole("button", { name: "Open bag" }) as HTMLButtonElement;
    const menuBtn = screen.getByRole("button", { name: "Actions for Kamwangi AA" }) as HTMLButtonElement;

    openBtn.focus();
    await user.click(openBtn);
    expect(openBtn.getAttribute("aria-disabled")).toBe("true");
    expect(openBtn.disabled).toBe(false);
    expect(menuBtn.getAttribute("aria-disabled")).toBe("true");
    expect(menuBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(openBtn);

    // Duplicate click while busy is ignored.
    await user.click(openBtn);
    expect(actions.bags.update).toHaveBeenCalledTimes(1);

    req.resolve({ error: { message: "Could not open bag." } });
    await waitFor(() => {
      expect(topAlert.textContent).toBe("Could not open bag.");
    });
    expect(container.querySelector('.note-error[role="alert"]')).toBe(topAlert);
    expect(openBtn.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(openBtn);
  });

  it("restores focus to menuButtonEl when a popover menu lifecycle action fails", async () => {
    const req = Promise.withResolvers<{ error?: { message: string } }>();
    actions.bags.freeze = vi.fn().mockReturnValue(req.promise);

    const { container } = render(BagEditor, {
      props: { bag: makeBag({ state: "open" }), today: "2026-12-10" },
    });

    const topAlert = container.querySelector('.note-error[role="alert"]');
    assertPersistentAlert(topAlert);

    const trigger = screen.getByRole("button", { name: "Actions for Kamwangi AA" });
    const menu = screen.getByRole("menu", { name: "Kamwangi AA" });
    dispatchToggle(menu, "open");
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));

    const freezeItem = within(menu).getByRole("menuitem", { name: "Freeze bag" });
    await fireEvent.click(freezeItem);
    expect(freezeItem.getAttribute("aria-disabled")).toBe("true");

    // Duplicate click on menu item while busy is ignored.
    await fireEvent.click(freezeItem);
    expect(actions.bags.freeze).toHaveBeenCalledTimes(1);

    req.resolve({ error: { message: "Freeze failed." } });
    await waitFor(() => {
      expect(topAlert.textContent).toBe("Freeze failed.");
      expect(document.activeElement).toBe(trigger);
    });
  });

  it("preserves focus and updates persistent row alerts for freeze edit and date edit failures", async () => {
    const user = userEvent.setup();
    const freezeReq = Promise.withResolvers<{ error?: { message: string } }>();
    const dateReq = Promise.withResolvers<{ error?: { message: string } }>();
    actions.bags.editFreeze = vi.fn().mockReturnValue(freezeReq.promise);
    actions.bags.update = vi.fn().mockReturnValue(dateReq.promise);

    render(BagEditor, {
      props: {
        bag: makeBag({
          state: "open",
          opened_on: "2026-11-20",
          freezes: [{ id: 7, started_on: "2026-11-03", ended_on: "2026-11-13", state_before: "sealed" }],
        }),
        today: "2026-12-10",
      },
    });

    // Freeze row edit: persistent alert exists before error.
    const freezeRow = screen.getByText("Frozen", { selector: "li > span" }).closest("li")!;
    assertPersistentAlert(freezeRow.querySelector('[role="alert"]'));

    await user.click(within(freezeRow).getByRole("button", { name: "Edit freeze Nov 3, 2026 to Nov 13, 2026" }));
    const freezeAlert = document.getElementById("freeze-7-error");
    assertPersistentAlert(freezeAlert);

    const freezeSave = within(freezeRow).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    freezeSave.focus();
    await user.click(freezeSave);
    expect(freezeSave.getAttribute("aria-disabled")).toBe("true");
    expect(freezeSave.disabled).toBe(false);
    expect(document.activeElement).toBe(freezeSave);

    await user.click(freezeSave);
    expect(actions.bags.editFreeze).toHaveBeenCalledTimes(1);

    freezeReq.resolve({ error: { message: "Invalid freeze range." } });
    await waitFor(() => {
      expect(freezeAlert.textContent).toBe("Invalid freeze range.");
    });
    expect(document.getElementById("freeze-7-error")).toBe(freezeAlert);
    expect(document.activeElement).toBe(freezeSave);

    // Date row edit: persistent alert exists before error.
    await user.click(screen.getByRole("button", { name: "Edit Opened date" }));
    const dateAlert = document.getElementById("opened-error");
    assertPersistentAlert(dateAlert);

    const openedRow = dateAlert.closest("li")!;
    const dateSave = within(openedRow).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    dateSave.focus();
    await user.click(dateSave);
    expect(dateSave.getAttribute("aria-disabled")).toBe("true");
    expect(dateSave.disabled).toBe(false);
    expect(document.activeElement).toBe(dateSave);

    await user.click(dateSave);
    expect(actions.bags.update).toHaveBeenCalledTimes(1);

    dateReq.resolve({ error: { message: "Invalid opened date." } });
    await waitFor(() => {
      expect(dateAlert.textContent).toBe("Invalid opened date.");
    });
    expect(document.getElementById("opened-error")).toBe(dateAlert);
    expect(document.activeElement).toBe(dateSave);
  });
});

describe("BagNotes focus preservation and persistent LiveStatus alerts", () => {
  const bag = { id: 4, created_at: "2026-12-01 09:00:00" };
  const note = { id: 9, bag_id: 4, body: "Juicy", created_at: "2026-12-02T02:05:00.000Z" };

  it("keeps focus on Save note, edit Save, and Confirm delete across errors with persistent live alerts", async () => {
    const user = userEvent.setup();
    const addReq = Promise.withResolvers<{ error?: { message: string } }>();
    const updateReq = Promise.withResolvers<{ error?: { message: string } }>();
    const deleteReq = Promise.withResolvers<{ error?: { message: string } }>();
    actions.notes = {
      add: vi.fn().mockReturnValue(addReq.promise),
      update: vi.fn().mockReturnValue(updateReq.promise),
      delete: vi.fn().mockReturnValue(deleteReq.promise),
    };

    const { container } = render(BagNotes, {
      props: { bag, notes: [note], timeZone: "America/New_York" },
    });

    const newAlert = document.getElementById("new-note-error");
    assertPersistentAlert(newAlert);

    const noteRow = container.querySelector<HTMLElement>('[data-note="9"]')!;
    const rowAlert = noteRow.querySelector('[role="alert"]');
    assertPersistentAlert(rowAlert);

    // 1. Add note error
    await user.type(screen.getByLabelText("New note"), "Sweet finish");
    const saveNoteBtn = screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement;
    saveNoteBtn.focus();
    await user.click(saveNoteBtn);
    expect(saveNoteBtn.getAttribute("aria-disabled")).toBe("true");
    expect(saveNoteBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(saveNoteBtn);

    await user.click(saveNoteBtn);
    expect(actions.notes.add).toHaveBeenCalledTimes(1);

    addReq.resolve({ error: { message: "Could not add note." } });
    await waitFor(() => {
      expect(newAlert.textContent).toBe("Could not add note.");
    });
    expect(document.getElementById("new-note-error")).toBe(newAlert);
    expect(document.activeElement).toBe(saveNoteBtn);

    // 2. Delete note error
    await user.click(within(noteRow).getByRole("button", { name: /^Delete note/ }));
    const confirmDeleteBtn = within(noteRow).getByRole("button", { name: "Confirm delete" }) as HTMLButtonElement;
    confirmDeleteBtn.focus();
    await user.click(confirmDeleteBtn);
    expect(confirmDeleteBtn.getAttribute("aria-disabled")).toBe("true");
    expect(confirmDeleteBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(confirmDeleteBtn);

    await user.click(confirmDeleteBtn);
    expect(actions.notes.delete).toHaveBeenCalledTimes(1);

    deleteReq.resolve({ error: { message: "Could not delete note." } });
    await waitFor(() => {
      expect(rowAlert.textContent).toBe("Could not delete note.");
    });
    expect(noteRow.querySelector('[role="alert"]')).toBe(rowAlert);
    expect(document.activeElement).toBe(confirmDeleteBtn);

    // 3. Edit note error
    await user.click(within(noteRow).getByRole("button", { name: "Cancel" }));
    await user.click(within(noteRow).getByRole("button", { name: /^Edit note/ }));
    const editAlert = document.getElementById("note-9-error");
    assertPersistentAlert(editAlert);

    const editTextarea = within(noteRow).getByLabelText(/^Edit note/, { selector: "textarea" });
    await user.type(editTextarea, " floral");
    const editSaveBtn = within(noteRow).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    editSaveBtn.focus();
    await user.click(editSaveBtn);
    expect(editSaveBtn.getAttribute("aria-disabled")).toBe("true");
    expect(editSaveBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(editSaveBtn);

    await user.click(editSaveBtn);
    expect(actions.notes.update).toHaveBeenCalledTimes(1);

    updateReq.resolve({ error: { message: "Could not update note." } });
    await waitFor(() => {
      expect(editAlert.textContent).toBe("Could not update note.");
    });
    expect(document.getElementById("note-9-error")).toBe(editAlert);
    expect(document.activeElement).toBe(editSaveBtn);
  });
});

describe("DosesBand focus preservation and persistent LiveStatus alert", () => {
  it("preserves focus on Thaw doses across request and error, blocks duplicates, and updates pre-mounted alert", async () => {
    const user = userEvent.setup();
    const req = Promise.withResolvers<{ error?: { message: string } }>();
    actions.bags.thaw = vi.fn().mockReturnValue(req.promise);

    const { container } = render(DosesBand, {
      props: { id: 10, name: "Red Fruits", since: "2026-11-16", today: "2026-12-13" },
    });

    const alert = container.querySelector('[role="alert"]');
    assertPersistentAlert(alert);

    const thawBtn = screen.getByRole("button", { name: "Thaw doses" }) as HTMLButtonElement;
    thawBtn.focus();
    await user.click(thawBtn);
    expect(thawBtn.getAttribute("aria-disabled")).toBe("true");
    expect(thawBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(thawBtn);

    await user.click(thawBtn);
    expect(actions.bags.thaw).toHaveBeenCalledTimes(1);

    req.resolve({ error: { message: "Could not thaw doses." } });
    await waitFor(() => {
      expect(alert.textContent).toBe("Could not thaw doses.");
    });
    expect(container.querySelector('[role="alert"]')).toBe(alert);
    expect(thawBtn.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(thawBtn);
  });
});

describe("DeleteBag focus preservation and persistent LiveStatus alert", () => {
  it("preserves focus on Yes, delete across request and error, blocks duplicates, and updates pre-mounted alert", async () => {
    const user = userEvent.setup();
    const req = Promise.withResolvers<{ error?: { message: string } }>();
    actions.bags.delete = vi.fn().mockReturnValue(req.promise);

    const { container } = render(DeleteBag, {
      props: { id: 12, title: "Colombia Pink Bourbon" },
    });

    const alert = container.querySelector('[role="alert"]');
    assertPersistentAlert(alert);

    await user.click(screen.getByRole("button", { name: "Delete bag" }));
    const confirmBtn = screen.getByRole("button", { name: "Yes, delete" }) as HTMLButtonElement;
    confirmBtn.focus();
    await user.click(confirmBtn);
    expect(confirmBtn.getAttribute("aria-disabled")).toBe("true");
    expect(confirmBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(confirmBtn);

    await user.click(confirmBtn);
    expect(actions.bags.delete).toHaveBeenCalledTimes(1);

    req.resolve({ error: { message: "Could not delete bag." } });
    await waitFor(() => {
      expect(alert.textContent).toBe("Could not delete bag.");
    });
    expect(container.querySelector('[role="alert"]')).toBe(alert);
    expect(confirmBtn.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(confirmBtn);
  });

  it("restores focus to Delete bag trigger if confirmation closes before an error resolves", async () => {
    const user = userEvent.setup();
    const req = Promise.withResolvers<{ error?: { message: string } }>();
    actions.bags.delete = vi.fn().mockReturnValue(req.promise);

    render(DeleteBag, {
      props: { id: 12, title: "Colombia Pink Bourbon" },
    });

    await user.click(screen.getByRole("button", { name: "Delete bag" }));
    const confirmBtn = screen.getByRole("button", { name: "Yes, delete" });
    confirmBtn.focus();
    await user.click(confirmBtn);

    // Close confirmation while request is in flight so confirmBtn unmounts, then blur to body.
    await user.click(screen.getByRole("button", { name: "Keep" }));
    document.body.focus();

    req.resolve({ error: { message: "Delete failed." } });
    const trigger = screen.getByRole("button", { name: "Delete bag" });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });
  });
});

describe("bag-menu-item aria-disabled styling", () => {
  it("styles both disabled and aria-disabled states on .bag-menu-item", () => {
    const appCss = readFileSync(resolve(import.meta.dirname, "../../src/styles/app.css"), "utf8");
    const menuItemBlock = appCss.slice(appCss.indexOf(".bag-menu-item {"), appCss.indexOf(".chip-plain {"));

    expect(menuItemBlock).toContain("disabled:cursor-progress disabled:opacity-60");
    expect(menuItemBlock).toContain("aria-disabled:cursor-progress aria-disabled:opacity-60");
  });
});
