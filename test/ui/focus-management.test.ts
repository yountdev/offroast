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
import HelpPage from "../../src/components/help/HelpPage.svelte";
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
    expect(await restoreFocus(() => primary, () => fallback)).toBe(true);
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
    await vi.waitFor(() => expect(document.activeElement).toBe(within(firstRow).getByRole("button", { name: /^Rename\b/ })));

    await user.click(within(firstRow).getByRole("button", { name: /^Remove\b/ }));
    expect(document.activeElement).toBe(within(firstRow).getByRole("button", { name: "Keep" }));

    await user.click(within(firstRow).getByRole("button", { name: "Keep" }));
    expect(document.activeElement).toBe(within(firstRow).getByRole("button", { name: /^Remove\b/ }));

    // Removing the first passkey moves focus to the next row's Rename button
    await user.click(within(firstRow).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(firstRow).getByRole("button", { name: "Yes, remove" }));
    const secondRow = (await screen.findByText("iPhone", { selector: ".settings-row-title" })).closest("li")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(within(secondRow).getByRole("button", { name: /^Rename\b/ })));

    // Removing the last passkey moves focus to Add a passkey
    await user.click(within(secondRow).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(secondRow).getByRole("button", { name: "Yes, remove" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a passkey" })));
  });

  it("keeps the passkey when Remove is followed by a second Enter", async () => {
    const user = userEvent.setup();
    render(Passkeys, { initial: keys, accountName: "Off Roast 7KQ2" });
    const row = screen.getByText("Mac", { selector: ".settings-row-title" }).closest("li")!;
    within(row).getByRole("button", { name: /^Remove\b/ }).focus();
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

    const freezeRow = screen.getByText("Froze").closest("li")!;
    await user.click(within(freezeRow).getByRole("button", { name: /^Edit\b/ }));
    expect(document.activeElement).toBe(within(freezeRow).getByLabelText("Froze"));

    await user.click(within(freezeRow).getByRole("button", { name: /^Cancel\b/ }));
    expect(document.activeElement).toBe(within(freezeRow).getByRole("button", { name: /^Edit\b/ }));

    await user.click(within(freezeRow).getByRole("button", { name: /^Remove\b/ }));
    expect(document.activeElement).toBe(within(freezeRow).getByRole("button", { name: /^Cancel\b/ }));

    await user.click(within(freezeRow).getByRole("button", { name: /^Cancel\b/ }));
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
    const freezeRow = screen.getByText("Froze").closest("li")!;
    within(freezeRow).getByRole("button", { name: /^Remove\b/ }).focus();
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
    expect(document.activeElement?.tagName).toBe("INPUT");

    await user.click(screen.getByRole("button", { name: "Delete order" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep" }));

    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete order" }));

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit order" }));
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
    actions.pricing = { ...actions.pricing, deleteSubscription: vi.fn(() => new Promise((resolve) => (finish = resolve))) };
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
});

describe("RewindDeck focus management", () => {
  it("restores focus when closing month panel and dismissing copy fallback", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    const report = buildRewind([sampleBag({ roast_date: "2026-01-12", created_at: "2026-01-14 09:00:00" })], 2026, 200, 2026);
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

describe("HelpPage anchor jump focus management", () => {
  it("scrolls to and focuses the destination heading on anchor click", async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    render(HelpPage, { props: { slug: "rest-windows" } });

    const nav = screen.getAllByRole("navigation", { name: "On this page" })[0];
    const link = within(nav).getAllByRole("link")[0];
    const targetId = link.getAttribute("href")!.slice(1);
    const targetHeading = document.getElementById(targetId)!;

    expect(targetHeading.getAttribute("tabindex")).toBe("-1");
    await fireEvent.click(link);
    expect(scrollSpy).toHaveBeenCalledWith({ block: "start" });
    expect(document.activeElement).toBe(targetHeading);
  });
});
