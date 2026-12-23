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

  await user.click(screen.getByRole("button", { name: "Remove" }));
  await user.click(screen.getByRole("button", { name: "Yes, remove" }));
  expect(await screen.findByText("No passkeys yet.")).toBeTruthy();
  expect(screen.queryByText("Off Roast 7KQ2")).toBeNull();
});
