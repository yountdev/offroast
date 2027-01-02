import { cleanup, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Options } from "../../src/lib/db/options";
import type { OrderView, SubscriptionView } from "../../src/lib/db/pricing";
import { canLeaveDemo, hasUnsavedChanges } from "../../src/lib/unsaved";
import { actions } from "../helpers/astro-actions";

const toastMocks = vi.hoisted(() => ({
  reloadWithToast: vi.fn(),
  queueToast: vi.fn(),
  showToast: vi.fn(),
}));

const clientNavMocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("../../src/lib/toast", () => toastMocks);
vi.mock("../../src/lib/client", async () => {
  const { actions: testActions } = await import("../helpers/astro-actions");
  return {
    actions: testActions,
    demo: false,
    route: (path: string) => path,
    navigate: clientNavMocks.navigate,
    onNavFailed: () => () => {},
    refresh: clientNavMocks.refresh,
  };
});
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: async () => ({ id: "k-new" }),
}));

import Profile from "../../src/components/account/Profile.svelte";
import DiscardConfirm from "../../src/components/DiscardConfirm.svelte";
import Passkeys from "../../src/components/Passkeys.svelte";
import OrderPage from "../../src/components/pricing/OrderPage.svelte";
import PricesSettings from "../../src/components/pricing/PricesSettings.svelte";
import TagManager from "../../src/components/TagManager.svelte";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function expectDemoBlocked(oldPath: string, newPath: string) {
  const original = location.href;
  const confirmSpy = vi.fn(() => false);
  vi.stubGlobal("confirm", confirmSpy);
  try {
    const oldURL = new URL(oldPath, original).href;
    history.replaceState(null, "", newPath);
    expect(canLeaveDemo(new HashChangeEvent("hashchange", { oldURL }))).toBe(false);
    expect(location.href).toBe(oldURL);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
    history.replaceState(null, "", original);
  }
}

describe("OrderPage unsaved-change guard and inline confirmation", () => {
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

  beforeEach(() => {
    actions.pricing = {
      ...actions.pricing,
      updateOrder: vi.fn().mockResolvedValue({ data: { ok: true } }),
      deleteOrder: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
  });

  it("tracks dirty state across edits, blocks demo leave, confirms cancel, and clears on revert", async () => {
    const user = userEvent.setup();
    render(OrderPage, { props: { order, sellers: ["Sey", "April"], today: "2026-12-10" } });

    expect(hasUnsavedChanges()).toBe(false);
    await user.click(screen.getByRole("button", { name: "Edit order" }));
    expect(hasUnsavedChanges()).toBe(false);

    const noteInput = screen.getByLabelText("Note");
    await user.type(noteInput, "Holiday box");
    expect(hasUnsavedChanges()).toBe(true);
    expectDemoBlocked("/demo#/orders/10", "/demo#/settings/prices");

    // Cancel while dirty prompts inline and focuses Keep editing
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const keepBtn = screen.getByRole("button", { name: "Keep editing" });
    const discardBtn = screen.getByRole("button", { name: "Discard" });
    expect(document.activeElement).toBe(keepBtn);
    expect(discardBtn.classList.contains("btn-small")).toBe(true);
    expect(discardBtn.classList.contains("btn-danger")).toBe(true);
    expect(keepBtn.classList.contains("btn-small")).toBe(true);
    expect(keepBtn.classList.contains("btn-quiet")).toBe(true);

    // Escape dismisses confirmation and restores focus to Cancel
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
    expect((screen.getByLabelText("Note") as HTMLInputElement).value).toBe("Holiday box");

    // Reverting to initial value clears dirty state
    await user.clear(noteInput);
    expect(hasUnsavedChanges()).toBe(false);

    // Editing again and confirming Discard closes edit and restores focus to Edit order
    await user.type(noteInput, "Temporary");
    expect(hasUnsavedChanges()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(hasUnsavedChanges()).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit order" }));
  });

  it("clears unload guard before reloadWithToast on save and before navigate on delete", async () => {
    const user = userEvent.setup();
    let unsavedDuringReload: boolean | undefined;
    toastMocks.reloadWithToast.mockImplementation(() => {
      unsavedDuringReload = hasUnsavedChanges();
    });
    let unsavedDuringNavigate: boolean | undefined;
    clientNavMocks.navigate.mockImplementation(() => {
      unsavedDuringNavigate = hasUnsavedChanges();
    });

    render(OrderPage, { props: { order, sellers: ["Sey", "April"], today: "2026-12-10" } });
    await user.click(screen.getByRole("button", { name: "Edit order" }));
    await user.type(screen.getByLabelText("Note"), "Updated note");
    expect(hasUnsavedChanges()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Save order" }));
    await vi.waitFor(() => expect(toastMocks.reloadWithToast).toHaveBeenCalledWith({ message: "Order saved." }));
    expect(unsavedDuringReload).toBe(false);
    expect(hasUnsavedChanges()).toBe(false);

    // Re-open edit, dirty the draft, then delete
    cleanup();
    render(OrderPage, { props: { order, sellers: ["Sey", "April"], today: "2026-12-10" } });
    await user.click(screen.getByRole("button", { name: "Edit order" }));
    await user.type(screen.getByLabelText("Note"), "Will delete");
    expect(hasUnsavedChanges()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Delete order" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(clientNavMocks.navigate).toHaveBeenCalledWith("/settings/prices"));
    expect(unsavedDuringNavigate).toBe(false);
    expect(hasUnsavedChanges()).toBe(false);
  });
});

describe("PricesSettings unsaved-change guard and inline confirmation", () => {
  const makeSub = (overrides: Partial<SubscriptionView> & { id: number; seller: string }): SubscriptionView => ({
    name: null,
    bags_per_box: 2,
    price_cents: 3600,
    shipping_cents: 0,
    tax_cents: 0,
    active: true,
    ended: false,
    box_cents: 3600,
    boxes: [],
    ...overrides,
  });

  const subscriptions: SubscriptionView[] = [
    makeSub({ id: 1, seller: "Shoebox", name: "Decaf" }),
    makeSub({ id: 2, seller: "Airworks" }),
    makeSub({ id: 3, seller: "SEY", active: false, ended: true }),
  ];

  beforeEach(() => {
    actions.pricing = {
      ...actions.pricing,
      createSubscription: vi.fn().mockResolvedValue({ data: { id: 99 } }),
      updateSubscription: vi.fn().mockResolvedValue({ data: { ok: true } }),
      deleteSubscription: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
  });

  it("guards dirty subscription drafts on row switch, hide ended, cancel, and demo leave", async () => {
    const user = userEvent.setup();
    render(PricesSettings, {
      props: { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true },
    });

    const shoeboxRow = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    const airworksRow = screen.getByText("Airworks", { selector: ".settings-row-title" }).closest("li")!;

    await user.click(within(shoeboxRow).getByRole("button", { name: /^Edit\b/ }));
    expect(hasUnsavedChanges()).toBe(false);

    const nameInput = screen.getByLabelText("Name") as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Filter");
    expect(hasUnsavedChanges()).toBe(true);
    expectDemoBlocked("/demo#/settings/prices", "/demo#/settings/rest");

    // Clicking Edit on another row shows inline confirmation and preserves draft
    const airworksEditBtn = within(airworksRow).getByRole("button", { name: /^Edit\b/ });
    await user.click(airworksEditBtn);
    const keepBtn = screen.getByRole("button", { name: "Keep editing" });
    expect(document.activeElement).toBe(keepBtn);
    expect(nameInput.value).toBe("Filter");

    // Escape dismisses confirmation and restores focus to the triggering Edit button
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
    expect(document.activeElement).toBe(airworksEditBtn);
    expect(nameInput.value).toBe("Filter");

    // Confirming Discard switches to Airworks
    await user.click(airworksEditBtn);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(hasUnsavedChanges()).toBe(false);
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");

    // Show ended, edit ended sub, dirty it, and click Hide ended
    await user.click(screen.getByRole("button", { name: "Show ended (1)" }));
    const seyRow = screen.getByText("SEY", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(seyRow).getByRole("button", { name: /^Edit\b/ }));
    await user.type(screen.getByLabelText("Name"), "Old box");
    expect(hasUnsavedChanges()).toBe(true);

    const hideEndedBtn = screen.getByRole("button", { name: "Hide ended" });
    await user.click(hideEndedBtn);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(hasUnsavedChanges()).toBe(false);
    expect(screen.getByRole("button", { name: "Show ended (1)" })).toBeTruthy();
  });

  it("clears unload guard before reloadWithToast when saving a subscription", async () => {
    const user = userEvent.setup();
    let unsavedDuringReload: boolean | undefined;
    toastMocks.reloadWithToast.mockImplementation(() => {
      unsavedDuringReload = hasUnsavedChanges();
    });

    render(PricesSettings, {
      props: { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true },
    });

    const shoeboxRow = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(shoeboxRow).getByRole("button", { name: /^Edit\b/ }));
    await user.type(screen.getByLabelText("Shipping ($)"), "5");
    expect(hasUnsavedChanges()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() =>
      expect(toastMocks.reloadWithToast).toHaveBeenCalledWith({ message: "Saved. Future boxes use the new price." }),
    );
    expect(unsavedDuringReload).toBe(false);
    expect(hasUnsavedChanges()).toBe(false);
  });
});

describe("TagManager unsaved-change guard and inline confirmation", () => {
  const noteOptions: Options = {
    roasters: [
      { id: 1, name: "April", bags: 1, rest_min_days: 14 },
      { id: 2, name: "Sey", bags: 2, rest_min_days: null },
    ],
    origins: [],
    tags: [
      { id: 10, kind: "tasting_note", name: "Bergamot", bags: 2, family: "yellow" },
      { id: 11, kind: "tasting_note", name: "Yuzu", bags: 1, family: "yellow" },
    ],
    producers: [],
    farms: [],
    regions: [],
  };

  beforeEach(() => {
    actions.options = {
      ...actions.options,
      update: vi.fn().mockResolvedValue({ data: { ok: true } }),
      list: vi.fn().mockResolvedValue({
        data: {
          ...noteOptions,
          tags: [
            { id: 10, kind: "tasting_note", name: "Earl Grey", bags: 2, family: "yellow" },
            { id: 11, kind: "tasting_note", name: "Yuzu", bags: 1, family: "yellow" },
          ],
        },
      }),
    };
  });

  it("guards dirty tag renames on row toggle, family group collapse, and demo leave, and clears on save", async () => {
    const user = userEvent.setup();
    render(TagManager, { props: { options: noteOptions, list: "tasting_note" } });

    const citrusToggle = screen.getByRole("button", { name: /Citrus/ });
    await user.click(citrusToggle);
    await user.click(screen.getByRole("button", { name: /Bergamot/ }));
    expect(hasUnsavedChanges()).toBe(false);

    const nameInput = screen.getByLabelText("Name") as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Earl Grey");
    expect(hasUnsavedChanges()).toBe(true);
    expectDemoBlocked("/demo#/settings/notes", "/demo#/settings/roasters");

    // Switching rows prompts inline, focuses Keep editing, and restores focus on Escape
    const yuzuToggle = screen.getByRole("button", { name: /Yuzu/ });
    await user.click(yuzuToggle);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    expect(nameInput.value).toBe("Earl Grey");

    await user.keyboard("{Escape}");
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
    expect(document.activeElement).toBe(yuzuToggle);

    // Collapsing the parent family group prompts inline
    await user.click(citrusToggle);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(document.activeElement).toBe(citrusToggle);
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Earl Grey");

    // Saving clears dirty state
    await user.click(screen.getByRole("button", { name: "Save name" }));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(false));
  });

  it("protects dirty RoasterRestField edits when switching roaster rows", async () => {
    const user = userEvent.setup();
    render(TagManager, { props: { options: noteOptions, list: "roasters", restEnabled: true } });

    await user.click(screen.getByRole("button", { name: /April/ }));
    const restInput = screen.getByLabelText("April minimum rest (days)") as HTMLInputElement;
    await user.clear(restInput);
    await user.type(restInput, "999");
    expect(hasUnsavedChanges()).toBe(true);

    // Clicking another roaster row triggers inline discard confirmation instead of unmounting RoasterRestField
    const seyToggle = screen.getByRole("button", { name: /Sey/ });
    await user.click(seyToggle);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    expect(restInput.value).toBe("999");

    // Confirming Discard switches to Sey, focuses its name input, and clears unsaved state
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(hasUnsavedChanges()).toBe(false);
    expect(screen.getByLabelText("Sey minimum rest (days)")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Name"));
  });

  it("restores focus when confirming Discard on active row collapse and family group collapse", async () => {
    const user = userEvent.setup();
    render(TagManager, { props: { options: noteOptions, list: "tasting_note" } });

    const citrusToggle = screen.getByRole("button", { name: /Citrus/ });
    await user.click(citrusToggle);
    const bergamotToggle = screen.getByRole("button", { name: /Bergamot/ });
    await user.click(bergamotToggle);

    const nameInput = screen.getByLabelText("Name");
    await user.type(nameInput, " Tea");
    expect(hasUnsavedChanges()).toBe(true);

    // Collapsing the active row and confirming Discard restores focus to the row toggle
    await user.click(bergamotToggle);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(hasUnsavedChanges()).toBe(false);
    expect(document.activeElement).toBe(bergamotToggle);

    // Re-open, dirty again, then collapse the parent family group and confirm Discard
    await user.click(bergamotToggle);
    await user.type(screen.getByLabelText("Name"), " Peel");
    await user.click(citrusToggle);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(hasUnsavedChanges()).toBe(false);
    expect(document.activeElement).toBe(citrusToggle);
  });
});

describe("TagManager with a save in flight or a filtered list", () => {
  const roasters: Options = {
    roasters: [
      { id: 1, name: "April", bags: 1, rest_min_days: 14 },
      { id: 2, name: "Sey", bags: 2, rest_min_days: null },
    ],
    origins: [],
    tags: [],
    producers: [],
    farms: [],
    regions: [],
  };
  const openApril = async (user: ReturnType<typeof userEvent.setup>) => {
    render(TagManager, { props: { options: structuredClone(roasters), list: "roasters", restEnabled: true } });
    await user.click(screen.getByRole("button", { name: /April/ }));
  };

  it.each([
    ["switches rows once the save succeeds", {}, "Sey minimum rest (days)"],
    ["asks before leaving a failed save", { error: { message: "Offline" } }, "April minimum rest (days)"],
  ])("%s", async (_, result, shown) => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<unknown>();
    actions.settings = { ...actions.settings, setRoasterRest: vi.fn().mockReturnValue(pending.promise) };
    await openApril(user);
    await user.clear(screen.getByLabelText("April minimum rest (days)"));
    await user.click(screen.getByRole("button", { name: /Sey/ }));
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();

    pending.resolve(result);
    await vi.waitFor(() => {
      expect(screen.getByLabelText(shown)).toBeTruthy();
      expect(screen.queryByText("Discard unsaved changes?") !== null).toBe(shown.startsWith("April"));
    });
  });

  it("keeps a row with unsaved edits listed while searching and falls back to toolbar on discard", async () => {
    const user = userEvent.setup();
    await openApril(user);
    await user.type(screen.getByLabelText("Name"), " Coffee");
    const searchInput = screen.getByRole("searchbox");
    await user.type(searchInput, "Sey");
    await user.click(screen.getByRole("button", { name: /Sey/ }));
    expect(screen.getByRole("button", { name: "Keep editing" })).toBeTruthy();

    // Dismiss and collapse the filtered-out dirty row instead, then confirm Discard
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /April/ }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(hasUnsavedChanges()).toBe(false);
    expect(screen.queryByRole("button", { name: /April/ })).toBeNull();
    expect(document.activeElement).toBe(searchInput);
  });
});

describe("Passkeys unsaved-change guard and inline confirmation", () => {
  const keys = [
    { id: "k1", name: "Mac", createdAt: "2026-12-20T10:00:00.000Z", lastUsedAt: null },
    { id: "k2", name: "iPhone", createdAt: "2026-12-22T10:00:00.000Z", lastUsedAt: null },
  ];

  beforeEach(() => {
    actions.auth = {
      ...actions.auth,
      renamePasskey: vi.fn().mockResolvedValue({ data: { ok: true } }),
      deletePasskey: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
  });

  it("guards dirty rename drafts on row switch, cancel, and demo leave, and clears on save", async () => {
    const user = userEvent.setup();
    render(Passkeys, { props: { initial: keys, accountName: "Off Roast 7KQ2" } });

    await user.click(screen.getByRole("button", { name: "Rename Mac" }));
    expect(hasUnsavedChanges()).toBe(false);

    const input = screen.getByLabelText("Passkey name") as HTMLInputElement;
    await user.clear(input);
    await user.type(input, "Work Mac");
    expect(hasUnsavedChanges()).toBe(true);
    expectDemoBlocked("/demo#/settings/account", "/demo#/settings/prices");

    // Switching to another passkey prompts inline and preserves draft
    const renamePhoneBtn = screen.getByRole("button", { name: "Rename iPhone" });
    await user.click(renamePhoneBtn);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    expect(input.value).toBe("Work Mac");

    // Escape restores focus to Rename iPhone
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(renamePhoneBtn);

    // Cancel while dirty prompts inline, and Discard closes rename
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(hasUnsavedChanges()).toBe(false);

    // Re-open, edit, and save clears dirty state
    await user.click(screen.getByRole("button", { name: "Rename Mac" }));
    const editInput = screen.getByLabelText("Passkey name");
    await user.clear(editInput);
    await user.type(editInput, "Studio Mac");
    expect(hasUnsavedChanges()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(false));
  });
});

describe("Profile unsaved-change guard and inline confirmation", () => {
  beforeEach(() => {
    actions.account = {
      ...actions.account,
      requestEmailChange: vi.fn().mockResolvedValue({ data: { ok: true } }),
      confirmEmailChange: vi.fn().mockResolvedValue({ data: { ok: true } }),
      setTimeZone: vi.fn().mockResolvedValue({ data: { ok: true } }),
    };
  });

  it("guards non-empty email address, guards empty code step, confirms back/cancel, and clears before refresh", async () => {
    const user = userEvent.setup();
    let unsavedDuringRefresh: boolean | undefined;
    clientNavMocks.refresh.mockImplementation(() => {
      unsavedDuringRefresh = hasUnsavedChanges();
    });

    render(Profile, { props: { email: "old@example.com" } });
    expect(hasUnsavedChanges()).toBe(false);

    await user.click(screen.getByRole("button", { name: "Change email" }));
    expect(hasUnsavedChanges()).toBe(false);

    const emailInput = screen.getByLabelText(/New email/);
    await user.type(emailInput, "new@example.com");
    expect(hasUnsavedChanges()).toBe(true);

    // Clearing address makes it clean again
    await user.clear(emailInput);
    expect(hasUnsavedChanges()).toBe(false);

    // Type address and advance to code step
    await user.type(emailInput, "new@example.com");
    await user.click(screen.getByRole("button", { name: "Send code" }));

    // Immediately pending in code step even when code input is empty
    const codeInput = await screen.findByLabelText(/Code sent to new@example.com/);
    expect((codeInput as HTMLInputElement).value).toBe("");
    expect(hasUnsavedChanges()).toBe(true);
    expectDemoBlocked("/demo#/settings/account", "/demo#/settings/general");

    // Clicking Use another address prompts inline and restores focus on Escape
    await user.click(screen.getByRole("button", { name: "Use another address" }));
    expect(screen.getByText("Discard this verification code?")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Use another address" }));

    // Clicking Cancel prompts inline and Keep editing restores focus to Cancel
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep editing" }));
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));

    // Confirming code clears guard before refresh()
    await user.type(codeInput, "123456");
    await user.click(screen.getByRole("button", { name: "Change email" }));
    await vi.waitFor(() => expect(clientNavMocks.refresh).toHaveBeenCalledTimes(1));
    expect(unsavedDuringRefresh).toBe(false);
    expect(hasUnsavedChanges()).toBe(false);
  });
});

describe("DiscardConfirm grouped button layout and behavior", () => {
  it("groups Discard and Keep editing inside a non-wrapping container with role=group and custom messages", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onKeepEditing = vi.fn();
    const longMessage = "Discard unsaved changes to this subscription and switch to another row?";

    render(DiscardConfirm, {
      props: {
        as: "span",
        labelId: "custom-discard-label",
        message: longMessage,
        onDiscard,
        onKeepEditing,
      },
    });

    const group = screen.getByRole("group", { name: longMessage });
    const prompt = screen.getByText(longMessage);
    const discardBtn = screen.getByRole("button", { name: "Discard" });
    const keepEditingBtn = screen.getByRole("button", { name: "Keep editing" });
    const buttonGroup = discardBtn.parentElement!;

    expect(group.tagName).toBe("SPAN");
    expect(group.getAttribute("aria-labelledby")).toBe("custom-discard-label");
    expect(group.className).toContain("max-sm:flex-col");
    expect(group.className).toContain("max-sm:items-stretch");
    expect(prompt.parentElement).toBe(group);
    expect(buttonGroup.tagName).toBe("SPAN");
    expect(buttonGroup.parentElement).toBe(group);
    expect(keepEditingBtn.parentElement).toBe(buttonGroup);
    expect(buttonGroup.className).toContain("flex-nowrap");
    expect(discardBtn.className).toContain("btn-small");
    expect(discardBtn.className).toContain("max-sm:flex-1");
    expect(keepEditingBtn.className).toContain("btn-small");
    expect(keepEditingBtn.className).toContain("max-sm:flex-1");

    keepEditingBtn.focus();
    await user.keyboard("{Escape}");
    expect(onKeepEditing).toHaveBeenCalledTimes(1);

    await user.click(discardBtn);
    expect(onDiscard).toHaveBeenCalledTimes(1);

    await user.click(keepEditingBtn);
    expect(onKeepEditing).toHaveBeenCalledTimes(2);
  });

  it("ignores clicks and Escape when disabled", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onKeepEditing = vi.fn();

    render(DiscardConfirm, {
      props: {
        labelId: "disabled-discard-label",
        disabled: true,
        onDiscard,
        onKeepEditing,
      },
    });

    const discardBtn = screen.getByRole("button", { name: "Discard" });
    const keepEditingBtn = screen.getByRole("button", { name: "Keep editing" });
    expect(discardBtn.getAttribute("aria-disabled")).toBe("true");
    expect(keepEditingBtn.getAttribute("aria-disabled")).toBe("true");

    keepEditingBtn.focus();
    await user.keyboard("{Escape}");
    await user.click(discardBtn);
    await user.click(keepEditingBtn);
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onKeepEditing).not.toHaveBeenCalled();
  });
});
