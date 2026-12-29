import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

const remove = vi.hoisted(() => vi.fn());
vi.mock("astro:actions", () => ({ actions: { account: { delete: remove } } }));
vi.mock("../../src/lib/confirm-identity.svelte", () => ({ withRecentSignIn: (work: () => unknown) => work() }));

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
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it.each([
  [
    "clears drafts and passkey codes, stores deletingAt, and redirects to /account-deleted",
    { data: { deletingAt: "2027-01-04T12:00:00.000Z", timeZone: "America/New_York" } },
    ["offroast:changelog-seen"],
  ],
  ["keeps it when deleting fails", { error: { message: "Try again." } }, KEYS],
])("%s", async (_, result, left) => {
  remove.mockResolvedValue(result);
  const replace = vi.fn();
  vi.stubGlobal("location", { replace });
  for (const key of KEYS) localStorage.setItem(key, "1");
  render(DeleteAccount, { email: "a@example.com" });
  expect(screen.getByText(/sends a confirmation email/i)).toBeTruthy();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Delete account" }));
  await user.type(screen.getByRole("textbox"), "a@example.com");
  await user.click(screen.getByRole("button", { name: "Delete my account" }));
  await waitFor(() =>
    expect("data" in result ? replace.mock.calls.length : screen.queryAllByRole("alert").length).toBe(1),
  );
  expect(Object.keys(localStorage).sort()).toEqual(left);
  if ("data" in result && result.data) {
    expect(replace).toHaveBeenCalledWith("/account-deleted");
    expect(sessionStorage.getItem("offroast:account-deleted-at")).toBe(JSON.stringify(result.data));
  } else {
    expect(sessionStorage.getItem("offroast:account-deleted-at")).toBeNull();
  }
});
