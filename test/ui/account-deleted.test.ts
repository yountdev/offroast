import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import AccountDeleted from "../../src/components/account/AccountDeleted.svelte";
import { rememberAccountDeleted } from "../../src/lib/account-deleted";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("AccountDeleted", () => {
  it("formats the stored deletion date, focuses the heading, and exposes a polite status region", () => {
    const deletingAt = "2027-01-04T02:00:00.000Z";
    const expectedDate = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeZone: "UTC" }).format(
      new Date("2027-01-03T12:00:00Z"),
    );
    rememberAccountDeleted(deletingAt, "America/New_York");

    render(AccountDeleted);

    const heading = screen.getByRole("heading", { level: 1, name: "Account set to be deleted" });
    expect(document.activeElement).toBe(heading);
    expect(
      screen.getByText(
        `Your account and its contents will be deleted on ${expectedDate}. You’ve been signed out everywhere.`,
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

    const heading = screen.getByRole("heading", { level: 1, name: "Account deletion" });
    expect(document.activeElement).toBe(heading);
    expect(
      screen.getByText(
        "If you requested deletion, your account and its contents will be deleted 7 days after your request.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Sign in to check your account status or cancel a pending deletion.")).toBeTruthy();
  });

  it("falls back to 7-day wording when sessionStorage holds an invalid timestamp", () => {
    rememberAccountDeleted("not-a-date", "UTC");

    render(AccountDeleted);

    expect(
      screen.getByText(
        "If you requested deletion, your account and its contents will be deleted 7 days after your request.",
      ),
    ).toBeTruthy();
  });
});
