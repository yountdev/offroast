import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import AccountDeleted from "../../src/components/account/AccountDeleted.svelte";
import { formatDeletionDate, rememberAccountDeleted } from "../../src/lib/account-deleted";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("AccountDeleted", () => {
  it("formats the stored deletion date, focuses the heading, and exposes a polite status region", () => {
    const deletingAt = "2027-01-04T12:00:00.000Z";
    const expectedDate = formatDeletionDate(deletingAt);
    rememberAccountDeleted(deletingAt);

    render(AccountDeleted);

    const heading = screen.getByRole("heading", { level: 1, name: "Account set to be deleted" });
    expect(document.activeElement).toBe(heading);
    expect(
      screen.getByText(
        `Everything in your account goes on ${expectedDate}. You’ve been signed out everywhere, and we sent a confirmation email.`,
      ),
    ).toBeTruthy();
    expect(screen.getByText("Changed your mind? Sign in before that date and choose Keep my account.")).toBeTruthy();

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toContain(expectedDate);

    const backLink = screen.getByRole("link", { name: "Back to Off Roast" });
    expect(backLink.getAttribute("href")).toBe("/");
    const signInLink = screen.getByRole("link", { name: "Sign in to keep your account" });
    expect(signInLink.getAttribute("href")).toBe("/login");
  });

  it("falls back to 7-day wording when no timestamp is stored", () => {
    render(AccountDeleted);

    const heading = screen.getByRole("heading", { level: 1, name: "Account set to be deleted" });
    expect(document.activeElement).toBe(heading);
    expect(
      screen.getByText(
        "Everything in your account goes in 7 days. You’ve been signed out everywhere, and we sent a confirmation email.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Changed your mind? Sign in before then and choose Keep my account.")).toBeTruthy();
  });

  it("falls back to 7-day wording when sessionStorage holds an invalid timestamp", () => {
    sessionStorage.setItem("offroast:account-deleted-at", "not-a-date");

    render(AccountDeleted);

    expect(
      screen.getByText(
        "Everything in your account goes in 7 days. You’ve been signed out everywhere, and we sent a confirmation email.",
      ),
    ).toBeTruthy();
  });
});
