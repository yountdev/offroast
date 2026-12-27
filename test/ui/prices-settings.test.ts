import { cleanup, render, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderListItem, SubscriptionView } from "../../src/lib/db/pricing";

const pricing = vi.hoisted(() => ({
  createSubscription: vi.fn(),
  updateSubscription: vi.fn(),
  deleteSubscription: vi.fn(),
}));
const reloadWithToast = vi.hoisted(() => vi.fn());

vi.mock("../../src/lib/client", () => ({
  actions: { pricing },
  route: (path: string) => path,
}));
vi.mock("../../src/lib/toast", () => ({
  reloadWithToast,
}));

import PricesSettings from "../../src/components/pricing/PricesSettings.svelte";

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

const boxOrder: OrderListItem = {
  id: 101,
  subscription_id: 3,
  ordered_on: "2026-11-01",
  box: true,
  label: "SEY box, Nov 2026",
  summary: "2 bags, $36",
  bags: 2,
  open: false,
};

const subscriptions: SubscriptionView[] = [
  makeSub({ id: 1, seller: "Shoebox", name: "Decaf" }),
  makeSub({ id: 2, seller: "Airworks" }),
  makeSub({ id: 3, seller: "SEY", boxes: [boxOrder] }),
];

beforeEach(() => {
  pricing.createSubscription.mockResolvedValue({ data: { id: 99 } });
  pricing.updateSubscription.mockResolvedValue({ data: { ok: true } });
  pricing.deleteSubscription.mockResolvedValue({ data: { ok: true } });
  reloadWithToast.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PricesSettings delete confirmation", () => {
  it("replaces Remove with explicit prompt, Yes, remove, and Keep controls and moves focus safely", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    const removeBtn = within(row).getByRole("button", { name: /^Remove\b/ });

    await user.click(removeBtn);

    const group = within(row).getByRole("group", { name: "Remove Shoebox Decaf?" });
    expect(group).toBeTruthy();

    const confirmBtn = within(group).getByRole("button", { name: "Yes, remove" });
    const keepBtn = within(group).getByRole("button", { name: "Keep" });

    expect(confirmBtn.classList.contains("btn-danger")).toBe(true);
    expect(confirmBtn.classList.contains("row-action-danger")).toBe(false);
    expect(keepBtn.classList.contains("btn-quiet")).toBe(true);
    expect(confirmBtn.getAttribute("aria-describedby")).toBe("confirm-remove-1");
    expect(keepBtn.getAttribute("aria-describedby")).toBe("confirm-remove-1");

    // Focus moves to Keep instead of dropping to document.body.
    expect(document.activeElement).toBe(keepBtn);
    expect(within(row).queryByRole("button", { name: /^Remove\b/ })).toBeNull();
  });

  it("cancels on Keep and returns focus to that row's Remove button", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(row).getByRole("button", { name: "Keep" }));

    expect(within(row).queryByText("Remove Shoebox Decaf?")).toBeNull();
    const restoredRemove = within(row).getByRole("button", { name: /^Remove\b/ });
    expect(document.activeElement).toBe(restoredRemove);
    expect(pricing.deleteSubscription).not.toHaveBeenCalled();
  });

  it("cancels on Escape from confirmation buttons and returns focus to that row's Remove button", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Airworks", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: "Keep" }));

    await user.keyboard("{Escape}");

    expect(within(row).queryByText("Remove Airworks?")).toBeNull();
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: /^Remove\b/ }));

    // Also works when Escape is pressed from Yes, remove.
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    within(row).getByRole("button", { name: "Yes, remove" }).focus();
    await user.keyboard("{Escape}");

    expect(within(row).queryByText("Remove Airworks?")).toBeNull();
    expect(document.activeElement).toBe(within(row).getByRole("button", { name: /^Remove\b/ }));
  });

  it("deletes the subscription when Yes, remove is clicked", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const row = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(row).getByRole("button", { name: "Yes, remove" }));

    expect(pricing.deleteSubscription).toHaveBeenCalledWith({ id: 1 });
    expect(reloadWithToast).toHaveBeenCalledWith({ message: "Removed Shoebox Decaf." });
  });

  it("clears or switches confirmation when acting on another subscription row", async () => {
    const user = userEvent.setup();
    render(PricesSettings, { subscriptions, orders: [], sellers: ["Shoebox", "Airworks", "SEY"], tracking: true });

    const shoeboxRow = screen.getByText("Shoebox Decaf", { selector: ".settings-row-title" }).closest("li")!;
    const airworksRow = screen.getByText("Airworks", { selector: ".settings-row-title" }).closest("li")!;

    // Switching Remove from one row to another moves confirmation and focus cleanly.
    await user.click(within(shoeboxRow).getByRole("button", { name: /^Remove\b/ }));
    expect(within(shoeboxRow).getByText("Remove Shoebox Decaf?")).toBeTruthy();

    await user.click(within(airworksRow).getByRole("button", { name: /^Remove\b/ }));
    expect(within(shoeboxRow).queryByText("Remove Shoebox Decaf?")).toBeNull();
    expect(within(airworksRow).getByText("Remove Airworks?")).toBeTruthy();
    expect(document.activeElement).toBe(within(airworksRow).getByRole("button", { name: "Keep" }));

    // Clicking Pause on another row clears confirmation.
    await user.click(within(shoeboxRow).getByRole("button", { name: /^Pause\b/ }));
    expect(within(airworksRow).queryByText("Remove Airworks?")).toBeNull();
    expect(pricing.updateSubscription).toHaveBeenCalledWith({ id: 1, active: false });

    // Clicking End on another row clears confirmation.
    await user.click(within(airworksRow).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(shoeboxRow).getByRole("button", { name: /^End\b/ }));
    expect(within(airworksRow).queryByText("Remove Airworks?")).toBeNull();
    expect(pricing.updateSubscription).toHaveBeenCalledWith({ id: 1, ended: true });

    // Clicking Edit on another row clears confirmation.
    await user.click(within(airworksRow).getByRole("button", { name: /^Remove\b/ }));
    await user.click(within(shoeboxRow).getByRole("button", { name: /^Edit\b/ }));
    expect(within(airworksRow).queryByText("Remove Airworks?")).toBeNull();
  });

  it("preserves the alignment spacer on non-deletable rows with boxes", () => {
    render(PricesSettings, {
      subscriptions,
      orders: [boxOrder],
      sellers: ["Shoebox", "Airworks", "SEY"],
      tracking: true,
    });

    const seyRow = screen.getByText("SEY", { selector: ".settings-row-title" }).closest("li")!;
    expect(within(seyRow).queryByRole("button", { name: /^Remove\b/ })).toBeNull();
    const spacer = seyRow.querySelector('span.row-action.invisible[aria-hidden="true"]');
    expect(spacer?.textContent).toBe("Remove");
  });
});
