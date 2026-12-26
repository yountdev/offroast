import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ registerOptions: vi.fn(), register: vi.fn(), deletePasskey: vi.fn() }));
vi.mock("astro:actions", () => ({ actions: { auth } }));
vi.mock("@simplewebauthn/browser", () => ({ browserSupportsWebAuthn: () => true, startRegistration: async () => ({ id: "k1" }) }));

import Passkeys from "../../src/components/Passkeys.svelte";

const key = { id: "k1", name: "Mac", createdAt: "2026-12-23T10:00:00.000Z", lastUsedAt: null };

beforeEach(() => {
  auth.registerOptions.mockResolvedValue({ data: {} });
  auth.register.mockResolvedValue({ data: key });
  auth.deletePasskey.mockResolvedValue({ data: { ok: true } });
});
afterEach(cleanup);

it("shows the account's passkey name only while there is a passkey", async () => {
  const user = userEvent.setup();
  render(Passkeys, { initial: [], accountName: "Off Roast 7KQ2" });
  expect(screen.queryByText("Off Roast 7KQ2")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Add a passkey" }));
  expect(await screen.findByText("Off Roast 7KQ2")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Remove Mac" }));
  await user.click(screen.getByRole("button", { name: "Yes, remove" }));
  expect(await screen.findByText("No passkeys yet.")).toBeTruthy();
  expect(screen.queryByText("Off Roast 7KQ2")).toBeNull();
});

it("gives each passkey row Rename and Remove buttons unique accessible names", () => {
  render(Passkeys, {
    initial: [
      key,
      { id: "k2", name: "iPhone", createdAt: "2026-12-24T10:00:00.000Z", lastUsedAt: null },
    ],
    accountName: "Off Roast 7KQ2",
  });

  const renameMac = screen.getByRole("button", { name: "Rename Mac" });
  const removeMac = screen.getByRole("button", { name: "Remove Mac" });
  const renamePhone = screen.getByRole("button", { name: "Rename iPhone" });
  const removePhone = screen.getByRole("button", { name: "Remove iPhone" });

  expect(renameMac.querySelector(".sr-only")?.textContent?.trim()).toBe("Mac");
  expect(removeMac.querySelector(".sr-only")?.textContent?.trim()).toBe("Mac");
  expect(renamePhone.querySelector(".sr-only")?.textContent?.trim()).toBe("iPhone");
  expect(removePhone.querySelector(".sr-only")?.textContent?.trim()).toBe("iPhone");
});
