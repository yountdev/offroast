import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstFocusable, focusAfterTick, focusElement, focusFirstAfterTick, restoreFocus } from "../../src/lib/focus";
import Passkeys from "../../src/components/Passkeys.svelte";
import BagEditor from "../../src/components/bags/BagEditor.svelte";
import TagManager from "../../src/components/TagManager.svelte";
import OrderPage from "../../src/components/pricing/OrderPage.svelte";
import PricesSettings from "../../src/components/pricing/PricesSettings.svelte";
import BagPhoto from "../../src/components/bags/BagPhoto.svelte";
import RewindDeck from "../../src/components/RewindDeck.svelte";
import AppHeader from "../../src/components/nav/AppHeader.svelte";
import Devices from "../../src/components/account/Devices.svelte";
import DeletedBags from "../../src/components/account/DeletedBags.svelte";
import { initAppNav } from "../../src/scripts/app-nav";
import type { Bag } from "../../src/lib/db/bags";
import type { Options } from "../../src/lib/db/options";
import type { OrderView, SubscriptionView } from "../../src/lib/db/pricing";
import { buildRewind } from "../../src/lib/rewind";
import { actions } from "../helpers/astro-actions";

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: async () => ({ id: "k-new" }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function sampleBag(overrides: Partial<Bag> = {}): Bag {
  return {
    id: 1,
    name: "Kamwangi AA",
    state: "open",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: "https://example.com/coffee",
    image_key: "img-1",
    region: null,
    producer: null,
    farm: null,
    roaster: { id: 1, name: "Sey" },
    origin: { id: 1, name: "Kenya" },
    amount_g: 250,
    roast_date: "2026-11-01",
    processing: [],
    varietals: [],
    tasting_notes: [],
    freezes: [{ id: 7, started_on: "2026-11-03", ended_on: "2026-11-13", state_before: "sealed" }],
    days_frozen: 10,
    days_rested: 12,
    opened_on: "2026-11-20",
    emptied_on: null,
    rest_at_open: 9,
    days_open: 20,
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

describe("src/lib/focus helpers", () => {
  it("focuses connected elements and ignores detached elements", () => {
    const connected = document.createElement("button");
    document.body.appendChild(connected);
    const detached = document.createElement("button");

    expect(focusElement(detached)).toBe(false);
    expect(focusElement(connected)).toBe(true);
    expect(document.activeElement).toBe(connected);

    connected.remove();
  });

  it("finds the first enabled focusable child", () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <input type="hidden" />
      <button disabled>Disabled</button>
      <a href="#skip" aria-hidden="true">Hidden</a>
      <input id="first-input" type="text" />
      <button id="second-btn">Action</button>
    `;
    document.body.appendChild(container);
    expect(firstFocusable(container)?.id).toBe("first-input");
    container.remove();
  });

  it("moves focus after tick and falls back when primary target is detached", async () => {
    const container = document.createElement("div");
    const primary = document.createElement("button");
    const fallback = document.createElement("button");
    container.appendChild(primary);
    container.appendChild(fallback);
    document.body.appendChild(container);

    expect(await focusAfterTick(() => primary)).toBe(true);
    expect(document.activeElement).toBe(primary);

    expect(await focusFirstAfterTick(() => container)).toBe(true);
    expect(document.activeElement).toBe(primary);

    primary.remove();
    expect(
      await restoreFocus(
        () => primary,
        () => fallback,
      ),
    ).toBe(true);
    expect(document.activeElement).toBe(fallback);

    container.remove();
  });
});

describe("Passkeys focus management", () => {
  const keys = [
    { id: "k1+a/b=", name: "Mac", createdAt: "2026-12-20T10:00:00.000Z", lastUsedAt: null },
    { id: "k2", name: "iPhone", createdAt: "2026-12-22T10:00:00.000Z", lastUsedAt: null },
  ];

  beforeEach(() => {
    actions.auth = {
      ...actions.auth,
      renamePasskey: vi.fn().mockResolvedValue({ data: { ok: true } }),
      deletePasskey: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
  });

  it("moves focus on Rename/Cancel/Save and Remove/Keep/Delete", async () => {
    const user = userEvent.setup();
    render(Passkeys, { initial: keys, accountName: "Off Roast 7KQ2" });

    const firstRow = screen.getByText("Mac", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(firstRow).getByRole("button", { name: /^Rename\b/ }));
    expect(document.activeElement).toBe(within(firstRow).getByLabelText("Passkey name"));

    await user.click(within(firstRow).getByRole("button", { name: /^Cancel\b/ }));
    expect(document.activeElement).toBe(within(firstRow).getByRole("button", { name: /^Rename\b/ }));

    await user.click(within(firstRow).getByRole("button", { name: /^Rename\b/ }));
    const input = within(firstRow).getByLabelText("Passkey name");
    await user.clear(input);
    await user.type(input, "Work Mac");
    await user.click(within(firstRow).getByRole("button", { name: "Save" }));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(within(firstRow).getByRole("button", { name: /^Rename\b/ })),
    );

    await user.click(within(firstRow).getByRole("button", { name: /^Remove\b/ }));
    expect(document.activeElement).toBe(within(firstRow).getByRole("button", { name: "Keep" }));

    await user.click(within(firstRow).getByRole("button", { name: "Keep" }));
    expect(document.activeElement).toBe(within(firstRow).getByRole("button", { name: /^Remove\b/ }));

    // Removing the first passkey moves focus to the next row's Rename button
    await user.click(within(firstRow).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(firstRow).getByRole("button", { name: "Yes, remove" }));
    const secondRow = (await screen.findByText("iPhone", { selector: ".settings-row-title" })).closest("li")!;
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(within(secondRow).getByRole("button", { name: /^Rename\b/ })),
    );

    // Removing the last passkey moves focus to Add a passkey
    await user.click(within(secondRow).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(secondRow).getByRole("button", { name: "Yes, remove" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a passkey" })));
  });

  it("keeps the passkey when Remove is followed by a second Enter", async () => {
    const user = userEvent.setup();
    render(Passkeys, { initial: keys, accountName: "Off Roast 7KQ2" });
    const row = screen.getByText("Mac", { selector: ".settings-row-title" }).closest("li")!;
    within(row)
      .getByRole("button", { name: /^Remove\b/ })
      .focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Enter}");
    expect(actions.auth.deletePasskey).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: /^Remove\b/ }));
  });

  it("closes the passkey confirmation on Escape", async () => {
    const user = userEvent.setup();
    render(Passkeys, { initial: keys, accountName: "Off Roast 7KQ2" });
    const row = screen.getByText("Mac", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    await user.keyboard("{Escape}");
    expect(within(row).queryByRole("button", { name: "Yes, remove" })).toBeNull();
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: /^Remove\b/ }));
    expect(actions.auth.deletePasskey).not.toHaveBeenCalled();
  });

  it("sends one delete request when Yes, remove is pressed twice", async () => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => {};
    actions.auth.deletePasskey = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    render(Passkeys, { initial: keys, accountName: "Off Roast 7KQ2" });
    const row = screen.getByText("Mac", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    const confirm = within(row).getByRole("button", { name: "Yes, remove" });
    await user.click(confirm);
    await user.click(confirm);
    await fireEvent.keyDown(confirm, { key: "Escape" });
    expect(actions.auth.deletePasskey).toHaveBeenCalledTimes(1);
    expect(within(row).getByRole("button", { name: "Removing…" })).toBeTruthy();
    finish({ data: { ok: true } });
  });
});

describe("BagEditor focus management", () => {
  it("moves and restores focus for freeze edit, freeze removal, and date edit swaps", async () => {
    const user = userEvent.setup();
    render(BagEditor, { props: { bag: sampleBag(), today: "2026-12-10" } });

    const freezeRow = screen.getByText("Frozen", { selector: "li > span" }).closest("li")!;
    await user.click(within(freezeRow).getByRole("button", { name: /^Edit\b/ }));
    expect(document.activeElement).toBe(within(freezeRow).getByLabelText("Frozen"));

    await user.click(within(freezeRow).getByRole("button", { name: /^Cancel\b/ }));
    expect(document.activeElement).toBe(within(freezeRow).getByRole("button", { name: /^Edit\b/ }));

    await user.click(within(freezeRow).getByRole("button", { name: /^Edit\b/ }));
    await user.click(within(freezeRow).getByRole("button", { name: /^Remove\b/ }));
    expect(document.activeElement).toBe(within(freezeRow).getByRole("button", { name: /^Keep\b/ }));

    await user.click(within(freezeRow).getByRole("button", { name: /^Keep\b/ }));
    expect(document.activeElement).toBe(within(freezeRow).getByRole("button", { name: /^Remove\b/ }));

    const openedRow = screen.getByText("Opened").closest("li")!;
    await user.click(within(openedRow).getByRole("button", { name: /^Edit\b/ }));
    expect(document.activeElement).toBe(within(openedRow).getByLabelText("Opened"));

    await user.click(within(openedRow).getByRole("button", { name: /^Cancel\b/ }));
    expect(document.activeElement).toBe(within(openedRow).getByRole("button", { name: /^Edit\b/ }));
  });

  it("keeps the freeze when Remove is followed by a second Enter", async () => {
    const user = userEvent.setup();
    actions.bags.deleteFreeze = vi.fn().mockResolvedValue({ data: { ok: true } });
    render(BagEditor, { props: { bag: sampleBag(), today: "2026-12-10" } });
    const freezeRow = screen.getByText("Frozen", { selector: "li > span" }).closest("li")!;
    await user.click(within(freezeRow).getByRole("button", { name: /^Edit\b/ }));
    within(freezeRow)
      .getByRole("button", { name: /^Remove\b/ })
      .focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Enter}");
    expect(actions.bags.deleteFreeze).not.toHaveBeenCalled();
  });
});

describe("TagManager focus management", () => {
  const initialOptions: Options = {
    roasters: [
      { id: 1, name: "April", bags: 0, rest_min_days: null },
      { id: 2, name: "Sey", bags: 1, rest_min_days: null },
    ],
    origins: [],
    tags: [],
    producers: [],
    farms: [],
    regions: [],
  };

  it("moves and restores focus for Merge/Back, Delete/Keep, and row deletion", async () => {
    const user = userEvent.setup();
    actions.options = {
      ...actions.options,
      delete: vi.fn().mockResolvedValue({ data: { ok: true } }),
      list: vi.fn().mockResolvedValue({
        data: { ...initialOptions, roasters: [initialOptions.roasters[1]] },
      }),
    };

    render(TagManager, { props: { options: initialOptions, list: "roasters" } });

    await user.click(screen.getByRole("button", { name: /April/ }));

    // Merge confirmation swap
    const mergeSelect = screen.getByRole("combobox", { name: "Merge into" });
    mergeSelect.querySelector("option")!.disabled = true;
    await user.selectOptions(mergeSelect, "Sey");
    await user.click(screen.getByRole("button", { name: "Merge" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Back" }));

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Merge" }));

    // Delete confirmation swap
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));

    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete" }));

    // Confirming delete moves focus to the next row toggle button
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /Sey/ })));
  });

  it("deletes nothing when Delete or Merge is followed by a second Enter", async () => {
    const user = userEvent.setup();
    actions.options = {
      ...actions.options,
      delete: vi.fn().mockResolvedValue({ data: { ok: true } }),
      merge: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
    render(TagManager, { props: { options: initialOptions, list: "roasters" } });
    await user.click(screen.getByRole("button", { name: /April/ }));

    screen.getByRole("button", { name: "Delete" }).focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Enter}");
    expect(actions.options.delete).not.toHaveBeenCalled();

    const mergeSelect = screen.getByRole("combobox", { name: "Merge into" });
    mergeSelect.querySelector("option")!.disabled = true;
    await user.selectOptions(mergeSelect, "Sey");
    screen.getByRole("button", { name: "Merge" }).focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Enter}");
    expect(actions.options.merge).not.toHaveBeenCalled();
  });

  it("moves focus deterministically on Discard when switching rows, collapsing a row, collapsing a family group, or discarding a filtered-out row", async () => {
    const user = userEvent.setup();
    const noteOptions: Options = {
      roasters: [],
      origins: [],
      tags: [
        { id: 10, kind: "tasting_note", name: "Bergamot", bags: 2, family: "yellow" },
        { id: 11, kind: "tasting_note", name: "Yuzu", bags: 1, family: "yellow" },
        { id: 12, kind: "tasting_note", name: "Jasmine", bags: 1, family: "pink" },
      ],
      producers: [],
      farms: [],
      regions: [],
    };

    render(TagManager, { props: { options: noteOptions, list: "tasting_note" } });

    const citrusToggle = screen.getByRole("button", { name: /Citrus/ });
    await user.click(citrusToggle);
    const bergamotToggle = screen.getByRole("button", { name: /Bergamot/ });
    await user.click(bergamotToggle);
    await user.type(screen.getByLabelText("Name"), " Tea");

    // 1. Confirming Discard while switching rows focuses the new row's Name input
    await user.click(screen.getByRole("button", { name: /Yuzu/ }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(document.activeElement).toBe(document.getElementById("name-11"));

    // 2. Confirming Discard while collapsing the active row focuses that row's toggle button
    await user.type(screen.getByLabelText("Name"), " Zest");
    const yuzuToggle = screen.getByRole("button", { name: /Yuzu/ });
    await user.click(yuzuToggle);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(document.activeElement).toBe(yuzuToggle);

    // 3. Confirming Discard while collapsing a family group focuses the family header button
    await user.click(yuzuToggle);
    await user.type(screen.getByLabelText("Name"), " Peel");
    await user.click(citrusToggle);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(document.activeElement).toBe(citrusToggle);

    // 4. Confirming Discard on a filtered-out row whose family still has a match falls back to the family header button
    await user.click(citrusToggle);
    await user.click(screen.getByRole("button", { name: /Bergamot/ }));
    await user.type(screen.getByLabelText("Name"), " Oil");
    const searchInput = screen.getByRole("searchbox");
    await user.type(searchInput, "Yuzu");
    await user.click(screen.getByRole("button", { name: /Bergamot/ }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("button", { name: /Bergamot/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Citrus/ }));

    // 5. Confirming Discard on a filtered-out row whose family also unmounts falls back to the toolbar search input
    await user.clear(searchInput);
    await user.click(screen.getByRole("button", { name: /Bergamot/ }));
    await user.type(screen.getByLabelText("Name"), " Peel");
    await user.type(searchInput, "Jasmine");
    await user.click(screen.getByRole("button", { name: /Bergamot/ }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("button", { name: /Citrus/ })).toBeNull();
    expect(document.activeElement).toBe(searchInput);
  });

  it("keeps Save name focusable with aria-disabled during save, guards blank/duplicate submits, and restores focus to #name on success and error", async () => {
    const user = userEvent.setup();
    let resolveRename!: (value: { data?: { ok: boolean }; error?: { message: string } }) => void;
    const update = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<{ data?: { ok: boolean }; error?: { message: string } }>((resolve) => {
            resolveRename = resolve;
          }),
      )
      .mockResolvedValueOnce({ data: { ok: true } });
    const list = vi.fn().mockResolvedValue({
      data: {
        ...initialOptions,
        roasters: [{ id: 1, name: "April Coffee", bags: 0, rest_min_days: null }, initialOptions.roasters[1]],
      },
    });
    actions.options = { ...actions.options, update, list };

    render(TagManager, { props: { options: initialOptions, list: "roasters" } });
    await user.click(screen.getByRole("button", { name: /April/ }));

    const nameInput = document.getElementById("name-1") as HTMLInputElement;

    // Blank submission is guarded even though Save name uses aria-disabled
    await user.clear(nameInput);
    const blankSaveBtn = screen.getByRole("button", { name: "Save name" });
    expect(blankSaveBtn.hasAttribute("disabled")).toBe(false);
    expect(blankSaveBtn.getAttribute("aria-disabled")).toBe("true");
    await user.click(blankSaveBtn);
    expect(update).not.toHaveBeenCalled();

    // Rename failure keeps focus on Save name while busy and after error
    await user.type(nameInput, "April Coffee");
    const saveBtn = screen.getByRole("button", { name: "Save name" });
    await user.click(saveBtn);
    expect(saveBtn.hasAttribute("disabled")).toBe(false);
    expect(saveBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(saveBtn);

    // Duplicate click while busy is ignored
    await user.click(saveBtn);
    expect(update).toHaveBeenCalledTimes(1);

    resolveRename({ error: { message: "Name already exists." } });
    await vi.waitFor(() => expect(saveBtn.getAttribute("aria-disabled")).toBeNull());
    expect(document.activeElement).toBe(saveBtn);

    // Successful rename unmounts Save name and restores focus to #name-1
    await user.click(saveBtn);
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save name" })).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(nameInput));
  });

  it("keeps #note-family focusable with aria-disabled, blocks duplicate changes, and resets value on error", async () => {
    const user = userEvent.setup();
    const noteOptions: Options = {
      roasters: [],
      origins: [],
      tags: [
        { id: 10, kind: "tasting_note", name: "Bergamot", bags: 2, family: "yellow" },
        { id: 11, kind: "tasting_note", name: "Jasmine", bags: 1, family: "pink" },
      ],
      producers: [],
      farms: [],
      regions: [],
    };
    let resolveFamily!: (value: { error: { message: string } }) => void;
    const update = vi.fn(
      () =>
        new Promise<{ error: { message: string } }>((resolve) => {
          resolveFamily = resolve;
        }),
    );
    actions.options = { ...actions.options, update };

    render(TagManager, { props: { options: noteOptions, list: "tasting_note" } });
    await user.click(screen.getByRole("button", { name: /Citrus/ }));
    await user.click(screen.getByRole("button", { name: /Bergamot/ }));

    const familySelect = screen.getByRole("combobox", { name: "Flavor family" });
    expect(familySelect.id).toBe("note-family-10");
    expect((familySelect as unknown as HTMLSelectElement).value).toBe("yellow");

    await user.selectOptions(familySelect, "pink");
    expect(familySelect.hasAttribute("disabled")).toBe(false);
    expect(familySelect.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(familySelect);

    // Attempting another change while busy is ignored and resets select.value
    await fireEvent.change(familySelect, { target: { value: "red" } });
    expect(update).toHaveBeenCalledTimes(1);
    expect((familySelect as unknown as HTMLSelectElement).value).toBe("yellow");

    resolveFamily({ error: { message: "Could not save family." } });
    await vi.waitFor(() => expect(familySelect.getAttribute("aria-disabled")).toBeNull());
    expect((familySelect as unknown as HTMLSelectElement).value).toBe("yellow");
    expect(document.activeElement).toBe(familySelect);
  });

  it("keeps focus on Yes, merge and Yes, delete with aria-disabled when merge or delete fails", async () => {
    const user = userEvent.setup();
    let resolveMerge!: (value: { error: { message: string } }) => void;
    let resolveDelete!: (value: { error: { message: string } }) => void;
    const merge = vi.fn(
      () =>
        new Promise<{ error: { message: string } }>((resolve) => {
          resolveMerge = resolve;
        }),
    );
    const del = vi.fn(
      () =>
        new Promise<{ error: { message: string } }>((resolve) => {
          resolveDelete = resolve;
        }),
    );
    actions.options = { ...actions.options, merge, delete: del };

    render(TagManager, { props: { options: initialOptions, list: "roasters" } });
    await user.click(screen.getByRole("button", { name: /April/ }));

    // Merge failure
    const mergeSelect = screen.getByRole("combobox", { name: "Merge into" });
    mergeSelect.querySelector("option")!.disabled = true;
    await user.selectOptions(mergeSelect, "Sey");
    await user.click(screen.getByRole("button", { name: "Merge" }));
    const confirmMergeBtn = screen.getByRole("button", { name: "Yes, merge" });
    await user.click(confirmMergeBtn);
    expect(confirmMergeBtn.hasAttribute("disabled")).toBe(false);
    expect(confirmMergeBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(confirmMergeBtn);

    await user.click(confirmMergeBtn);
    expect(merge).toHaveBeenCalledTimes(1);

    resolveMerge({ error: { message: "Merge failed." } });
    await vi.waitFor(() => expect(confirmMergeBtn.getAttribute("aria-disabled")).toBeNull());
    expect(document.activeElement).toBe(confirmMergeBtn);

    // Delete failure
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const confirmDeleteBtn = screen.getByRole("button", { name: "Yes, delete" });
    await user.click(confirmDeleteBtn);
    expect(confirmDeleteBtn.hasAttribute("disabled")).toBe(false);
    expect(confirmDeleteBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(confirmDeleteBtn);

    await user.click(confirmDeleteBtn);
    expect(del).toHaveBeenCalledTimes(1);

    resolveDelete({ error: { message: "Delete failed." } });
    await vi.waitFor(() => expect(confirmDeleteBtn.getAttribute("aria-disabled")).toBeNull());
    expect(document.activeElement).toBe(confirmDeleteBtn);
  });
});

describe("OrderPage focus management", () => {
  const order: OrderView = {
    id: 10,
    title: "Sey",
    seller: "Sey",
    ordered_on: "2026-12-01",
    box: false,
    expected: 1,
    missing: 0,
    missing_cents: 0,
    split: "weight",
    total_cents: 2400,
    items_cents: 2400,
    shipping_cents: 0,
    tax_cents: 0,
    discount_cents: 0,
    note: null,
    bags: [],
    lines: [{ label: "Items", cents: 2400, muted: false }],
  };

  it("moves and restores focus for Edit order/Cancel and Delete order/Keep", async () => {
    const user = userEvent.setup();
    render(OrderPage, { props: { order, sellers: ["Sey", "April"], today: "2026-12-10" } });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    const sellerInput = screen.getByRole("combobox", { name: "Seller" });
    expect(document.activeElement).toBe(sellerInput);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(sellerInput.getAttribute("aria-expanded")).toBe("false");

    await user.click(screen.getByRole("button", { name: "Delete order" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));

    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete order" }));

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit order" }));
  });

  it("opens the Seller listbox on explicit interaction after Edit order focuses it", async () => {
    const user = userEvent.setup();
    render(OrderPage, { props: { order, sellers: ["Sey", "April"], today: "2026-12-10" } });

    await user.click(screen.getByRole("button", { name: "Edit order" }));
    const sellerInput = screen.getByRole("combobox", { name: "Seller" });
    expect(document.activeElement).toBe(sellerInput);
    expect(screen.queryByRole("listbox")).toBeNull();

    await user.click(sellerInput);
    expect(screen.getByRole("listbox", { name: "Seller" })).toBeTruthy();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear Seller" }));
    expect(document.activeElement).toBe(sellerInput);
    expect(screen.getByRole("listbox", { name: "Seller" })).toBeTruthy();
  });

  it("keeps the order when Delete order is followed by a second Enter", async () => {
    const user = userEvent.setup();
    actions.pricing = { ...actions.pricing, deleteOrder: vi.fn().mockResolvedValue({ data: { ok: true } }) };
    render(OrderPage, { props: { order, sellers: ["Sey", "April"], today: "2026-12-10" } });
    await user.click(screen.getByRole("button", { name: "Edit order" }));
    screen.getByRole("button", { name: "Delete order" }).focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Enter}");
    expect(actions.pricing.deleteOrder).not.toHaveBeenCalled();
  });
});

describe("PricesSettings focus management", () => {
  const subscriptions: SubscriptionView[] = [
    {
      id: 4,
      seller: "Sey",
      name: "",
      bags_per_box: 2,
      price_cents: 4200,
      shipping_cents: 0,
      tax_cents: 0,
      box_cents: 4200,
      active: true,
      ended: false,
      boxes: [],
    },
  ];

  it("moves and restores focus for Edit/Cancel, Add subscription/Cancel, and Remove swap", async () => {
    const user = userEvent.setup();
    render(PricesSettings, {
      props: { subscriptions, orders: [], sellers: ["Sey", "April"], tracking: true },
    });

    await user.click(screen.getByRole("button", { name: /^Edit\b/ }));
    expect(document.activeElement?.tagName).toBe("INPUT");

    await user.click(screen.getByRole("button", { name: /^Cancel\b/ }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Edit\b/ }));

    await user.click(screen.getByRole("button", { name: "Add subscription" }));
    expect(document.activeElement?.tagName).toBe("INPUT");

    await user.click(screen.getByRole("button", { name: /^Cancel\b/ }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add subscription" }));

    await user.click(screen.getByRole("button", { name: /^Remove\b/ }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));
  });

  it("keeps the subscription when Remove is followed by a second Enter", async () => {
    const user = userEvent.setup();
    actions.pricing = { ...actions.pricing, deleteSubscription: vi.fn().mockResolvedValue({ data: { ok: true } }) };
    render(PricesSettings, { props: { subscriptions, orders: [], sellers: ["Sey", "April"], tracking: true } });
    screen.getByRole("button", { name: /^Remove\b/ }).focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Enter}");
    expect(actions.pricing.deleteSubscription).not.toHaveBeenCalled();
  });

  it("sends one delete request when Yes, remove is pressed twice", async () => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => {};
    actions.pricing = {
      ...actions.pricing,
      deleteSubscription: vi.fn(() => new Promise((resolve) => (finish = resolve))),
    };
    render(PricesSettings, { props: { subscriptions, orders: [], sellers: ["Sey", "April"], tracking: true } });
    await user.click(screen.getByRole("button", { name: /^Remove\b/ }));
    const confirm = screen.getByRole("button", { name: "Yes, remove" });
    await user.click(confirm);
    await user.click(confirm);
    await fireEvent.keyDown(confirm, { key: "Escape" });
    expect(actions.pricing.deleteSubscription).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Removing…" })).toBeTruthy();
    finish({ data: { ok: true } });
  });
});

describe("BagPhoto focus management", () => {
  it("restores focus to opener button when dismissing image choices or keeping photo", async () => {
    const user = userEvent.setup();
    actions.bags.listImages = vi.fn().mockResolvedValue({
      data: { urls: ["https://example.com/1.jpg", "https://example.com/2.jpg"] },
    });

    render(BagPhoto, { props: { bag: sampleBag() } });

    const pickBtn = screen.getByRole("button", { name: "Change image" });
    await user.click(pickBtn);
    const dismissBtn = await screen.findByRole("button", { name: "Dismiss" });
    await user.click(dismissBtn);
    expect(document.activeElement).toBe(pickBtn);

    await user.click(screen.getByRole("button", { name: "Remove image" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));

    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove image" }));
  });

  it("pads the photo chooser scroll container on all four sides so focus outlines are not clipped", async () => {
    const user = userEvent.setup();
    actions.bags.listImages = vi.fn().mockResolvedValue({
      data: { urls: ["https://example.com/1.jpg", "https://example.com/2.jpg"] },
    });

    render(BagPhoto, { props: { bag: sampleBag() } });

    await user.click(screen.getByRole("button", { name: "Change image" }));
    const firstPhoto = await screen.findByRole("button", { name: "Use photo 1" });
    const scrollContainer = firstPhoto.parentElement;
    expect(scrollContainer).not.toBeNull();
    if (!scrollContainer) return;

    const classes = Array.from(scrollContainer.classList);
    const hasNonZeroPadding = (prefixes: string[]) =>
      classes.some((cls) =>
        prefixes.some((prefix) => cls.startsWith(prefix) && !/^0(?:px)?$/.test(cls.slice(prefix.length))),
      );

    expect(classes).toContain("overflow-x-auto");
    expect(hasNonZeroPadding(["p-", "py-", "pt-"])).toBe(true);
    expect(hasNonZeroPadding(["p-", "px-", "pr-"])).toBe(true);
    expect(hasNonZeroPadding(["p-", "py-", "pb-"])).toBe(true);
    expect(hasNonZeroPadding(["p-", "px-", "pl-"])).toBe(true);
  });
});

describe("RewindDeck focus management", () => {
  it("restores focus when closing month panel and dismissing copy fallback", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    const report = buildRewind(
      [sampleBag({ roast_date: "2026-01-12", created_at: "2026-01-14 09:00:00" })],
      2026,
      200,
      2026,
    );
    render(RewindDeck, { props: { report } });

    // Switch to All cards so both rhythm and keepsake slides are rendered
    await user.click(screen.getByRole("switch", { name: "All cards" }));

    const janBtn = screen.getByRole("button", { name: "January: 1 bag" });
    await user.click(janBtn);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(janBtn);

    // Force clipboard failure to reveal copy fallback
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
      configurable: true,
    });
    const copyBtn = screen.getByRole("button", { name: "Copy summary" });
    await user.click(copyBtn);
    const dismissBtn = await screen.findByRole("button", { name: "Dismiss" });
    await user.click(dismissBtn);
    expect(document.activeElement).toBe(copyBtn);
  });
});

describe("AppHeader Rewind dismissal focus management", () => {
  let teardown: (() => void) | undefined;

  beforeEach(() => {
    actions.settings = {
      ...actions.settings,
      update: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
    teardown = initAppNav();
  });

  afterEach(() => {
    teardown?.();
    teardown = undefined;
  });

  it("moves focus to the last visible main nav link when dismissing Rewind via keyboard", async () => {
    const user = userEvent.setup();
    render(AppHeader, { props: { path: "/", rewindYear: 2026 } });

    const dismissBtn = screen.getByRole("button", { name: "Hide 2026 Rewind from the menu" });
    dismissBtn.focus();
    await user.keyboard("{Enter}");

    const rewindNav = dismissBtn.closest<HTMLElement>("[data-rewind-nav]")!;
    expect(rewindNav.style.display).toBe("none");

    const mainNav = screen.getByRole("navigation", { name: "Main" });
    const visibleMainLinks = Array.from(mainNav.querySelectorAll<HTMLAnchorElement>("a[href]")).filter(
      (link) => !link.closest("[data-rewind-nav]"),
    );
    expect(visibleMainLinks.length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(visibleMainLinks.at(-1));
  });

  it("falls back to the settings link and home link when main nav links are hidden", async () => {
    const user = userEvent.setup();
    render(AppHeader, { props: { path: "/", rewindYear: 2026 } });

    const mainNav = screen.getByRole("navigation", { name: "Main" });
    for (const link of mainNav.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      if (!link.closest("[data-rewind-nav]")) link.style.display = "none";
    }

    const dismissBtn = screen.getByRole("button", { name: "Hide 2026 Rewind from the menu" });
    dismissBtn.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(document.querySelector("[data-settings-link]"));

    // Reset Rewind visibility and also hide settings link to test home link fallback
    const rewindNav = dismissBtn.closest<HTMLElement>("[data-rewind-nav]")!;
    rewindNav.style.display = "";
    const settingsLink = document.querySelector<HTMLElement>("[data-settings-link]")!;
    settingsLink.style.display = "none";

    dismissBtn.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Off Roast home" }));
  });

  it("does not steal focus when clicking dismiss while focus is outside [data-rewind-nav]", async () => {
    render(AppHeader, { props: { path: "/", rewindYear: 2026 } });

    const addBagLink = screen.getByRole("link", { name: "Add bag" });
    addBagLink.focus();
    expect(document.activeElement).toBe(addBagLink);

    const dismissBtn = screen.getByRole("button", { name: "Hide 2026 Rewind from the menu" });
    await fireEvent.click(dismissBtn);

    const rewindNav = dismissBtn.closest<HTMLElement>("[data-rewind-nav]")!;
    expect(rewindNav.style.display).toBe("none");
    expect(document.activeElement).toBe(addBagLink);
  });
});

describe("Devices focus management", () => {
  const initialDevices = [
    { id: "dev-current", label: "MacBook Pro", current: true, active: "just now" },
    { id: "dev-1+a/b=", label: "iPhone", current: false, active: "today" },
    { id: "dev-2", label: "iPad", current: false, active: "yesterday" },
    { id: "dev-3", label: "Work Laptop", current: false, active: "3 days ago" },
  ];

  beforeEach(() => {
    actions.account = {
      ...actions.account,
      endSession: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
  });

  it("moves focus to the next, previous, and container targets as devices are signed out", async () => {
    const user = userEvent.setup();
    const { container } = render(Devices, { props: { initial: initialDevices } });
    const list = container.querySelector("ul")!;
    expect(list.getAttribute("tabindex")).toBe("-1");

    // Sign out middle non-current device (iPad) -> focuses next remaining Sign out button (Work Laptop)
    await user.click(screen.getByRole("button", { name: "Sign out iPad" }));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sign out Work Laptop" })),
    );

    // Sign out last non-current device (Work Laptop) -> focuses previous remaining Sign out button (iPhone)
    await user.click(screen.getByRole("button", { name: "Sign out Work Laptop" }));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sign out iPhone" })),
    );

    // Sign out the only remaining non-current device (iPhone) -> focuses list container
    await user.click(screen.getByRole("button", { name: "Sign out iPhone" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(list));
  });

  it("keeps the row and focus and shows an alert when endSession fails", async () => {
    const user = userEvent.setup();
    actions.account = {
      ...actions.account,
      endSession: vi
        .fn()
        .mockResolvedValue({ error: { code: "INTERNAL_SERVER_ERROR", message: "Could not sign out." } }),
    };
    render(Devices, { props: { initial: initialDevices } });

    const btn = screen.getByRole("button", { name: "Sign out iPhone" });
    await user.click(btn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Could not sign out.");
    expect(screen.getByRole("button", { name: "Sign out iPhone" })).toBeTruthy();
    await vi.waitFor(() => expect(document.activeElement).toBe(btn));
  });
});

describe("DeletedBags focus management", () => {
  const initialRows = [
    { id: 101, title: "Kamwangi AA", detail: "Deleted today" },
    { id: 102, title: "Finca Takesi", detail: "Deleted yesterday" },
    { id: 103, title: "El Paraiso", detail: "Deleted 2 days ago" },
  ];

  beforeEach(() => {
    actions.bags = {
      ...actions.bags,
      restore: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
  });

  it("moves focus to the next, previous, and container targets as deleted bags are restored", async () => {
    const user = userEvent.setup();
    const { container } = render(DeletedBags, { props: { initial: initialRows } });
    const list = container.querySelector("ul")!;
    expect(list.getAttribute("tabindex")).toBe("-1");

    // Restore middle row (Finca Takesi) -> focuses next remaining Restore button (El Paraiso)
    await user.click(screen.getByRole("button", { name: "Restore Finca Takesi" }));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Restore El Paraiso" })),
    );

    // Restore last row (El Paraiso) -> focuses previous remaining Restore button (Kamwangi AA)
    await user.click(screen.getByRole("button", { name: "Restore El Paraiso" }));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Restore Kamwangi AA" })),
    );

    // Restore only remaining row (Kamwangi AA) -> empty state renders and list container receives focus
    await user.click(screen.getByRole("button", { name: "Restore Kamwangi AA" }));
    await vi.waitFor(() => {
      expect(screen.getByText("Bags you delete can be restored here for 30 days.")).toBeTruthy();
      expect(document.activeElement).toBe(list);
    });
  });

  it("keeps the row and focus and shows an alert when restore fails", async () => {
    const user = userEvent.setup();
    actions.bags = {
      ...actions.bags,
      restore: vi.fn().mockResolvedValue({ error: { message: "Could not restore bag." } }),
    };
    render(DeletedBags, { props: { initial: initialRows } });

    const btn = screen.getByRole("button", { name: "Restore Kamwangi AA" });
    await user.click(btn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Could not restore bag.");
    expect(screen.getByRole("button", { name: "Restore Kamwangi AA" })).toBeTruthy();
    await vi.waitFor(() => expect(document.activeElement).toBe(btn));
  });
});
