import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ endSession: vi.fn() }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock("astro:actions", () => ({ actions: { account } }));
vi.mock("../../src/lib/toast", () => toast);

import Devices from "../../src/components/account/Devices.svelte";

const initialDevices = [
  { id: "dev-current", label: "MacBook Pro", current: true, active: "today" },
  { id: "dev-other", label: "iPhone", current: false, active: "yesterday" },
];

beforeEach(() => {
  account.endSession.mockReset();
  toast.showToast.mockReset();
});

afterEach(cleanup);

it("shows Signed out toast when ending an active device session", async () => {
  const user = userEvent.setup();
  account.endSession.mockResolvedValue({ data: { ok: true } });

  render(Devices, { props: { initial: initialDevices } });
  await user.click(screen.getByRole("button", { name: "Sign out iPhone" }));

  expect(account.endSession).toHaveBeenCalledWith({ id: "dev-other" });
  expect(screen.queryByRole("button", { name: "Sign out iPhone" })).toBeNull();
  expect(toast.showToast).toHaveBeenCalledWith("Signed out", { description: "iPhone" });
});

it("removes the stale row and shows Already signed out when endSession returns NOT_FOUND", async () => {
  const user = userEvent.setup();
  account.endSession.mockResolvedValue({
    error: { code: "NOT_FOUND", message: "That device is already signed out." },
  });

  render(Devices, { props: { initial: initialDevices } });
  await user.click(screen.getByRole("button", { name: "Sign out iPhone" }));

  expect(account.endSession).toHaveBeenCalledWith({ id: "dev-other" });
  expect(screen.queryByRole("button", { name: "Sign out iPhone" })).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(toast.showToast).toHaveBeenCalledWith("Already signed out", { description: "iPhone" });
});
