import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

const remove = vi.hoisted(() => vi.fn());
vi.mock("astro:actions", () => ({ actions: { account: { delete: remove } } }));
vi.mock("../../src/lib/confirm-identity", () => ({ withRecentSignIn: (work: () => unknown) => work() }));

import DeleteAccount from "../../src/components/account/DeleteAccount.svelte";

const KEYS = [
  "offroast:changelog-seen",
  "offroast:note-draft:1",
  "offroast:passkeys-renamed:mine",
  "offroast:passkeys-renamed:theirs",
];

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it.each([
  [
    "clears drafts and passkey codes once the account is deleted, even with no old passkey left",
    { data: { ok: true } },
    ["offroast:changelog-seen"],
  ],
  ["keeps it when deleting fails", { error: { message: "Try again." } }, KEYS],
])("%s", async (_, result, left) => {
  remove.mockResolvedValue(result);
  const replace = vi.fn();
  vi.stubGlobal("location", { replace });
  for (const key of KEYS) localStorage.setItem(key, "1");
  render(DeleteAccount, { email: "a@example.com" });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Delete account" }));
  await user.type(screen.getByRole("textbox"), "a@example.com");
  await user.click(screen.getByRole("button", { name: "Delete my account" }));
  await waitFor(() =>
    expect("data" in result ? replace.mock.calls.length : screen.queryAllByRole("alert").length).toBe(1),
  );
  expect(Object.keys(localStorage).sort()).toEqual(left);
});
