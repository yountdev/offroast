import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { checkEmailLink, consumeEmailLink } = vi.hoisted(() => ({
  checkEmailLink: vi.fn(),
  consumeEmailLink: vi.fn(),
}));

vi.mock("astro:actions", () => ({
  actions: { auth: { checkEmailLink, consumeEmailLink } },
}));

import EmailLink from "../../src/components/EmailLink.svelte";

beforeEach(() => {
  checkEmailLink.mockReset();
  consumeEmailLink.mockReset();
  history.replaceState(null, "", "/login/email");
});

afterEach(() => {
  cleanup();
});

describe("EmailLink", () => {
  it("switches from checking to missing on mount when no hash or query token is present", async () => {
    render(EmailLink, { props: { initialView: "checking", initialSignup: true } });

    await waitFor(() => expect(screen.getByRole("heading", { name: "Open the link or use the code" })).toBeTruthy());
    expect(screen.getByRole("link", { name: "Back to sign-up" }).getAttribute("href")).toBe("/signup");
    expect(checkEmailLink).not.toHaveBeenCalled();
  });

  it("keeps #t= in the URL while checking, then scrubs it when verification returns a definitive status", async () => {
    let resolveCheck!: (value: { data: { status: "same-browser"; signup: boolean } }) => void;
    checkEmailLink.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCheck = resolve;
        }),
    );

    history.replaceState(null, "", "/signup/email#t=secret-token");
    render(EmailLink, { props: { initialView: "checking", initialSignup: true } });

    expect(screen.getByRole("heading", { name: "Checking your link…" })).toBeTruthy();
    await waitFor(() => expect(checkEmailLink).toHaveBeenCalledWith({ token: "secret-token" }));
    expect(window.location.hash).toBe("#t=secret-token");

    resolveCheck({ data: { status: "same-browser", signup: true } });

    await waitFor(() => expect(screen.getByRole("heading", { name: "Finish creating your account" })).toBeTruthy());
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/signup/email");
  });

  it.each([
    ["other-browser", "Go back to where you asked"],
    ["expired", "Link expired"],
  ] as const)("scrubs #t= after checkEmailLink returns %s", async (status, heading) => {
    checkEmailLink.mockResolvedValueOnce({ data: { status, signup: false } });
    history.replaceState(null, "", "/login/email#t=abc");

    render(EmailLink, { props: { initialView: "checking" } });

    await waitFor(() => expect(screen.getByRole("heading", { name: heading })).toBeTruthy());
    expect(window.location.hash).toBe("");
  });

  it("keeps #t= and shows a retryable error state on network failure, then recovers on Try again", async () => {
    checkEmailLink
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ data: { status: "same-browser", signup: false } });

    history.replaceState(null, "", "/login/email#t=retry-token");
    render(EmailLink, { props: { initialView: "checking" } });

    await waitFor(() => expect(screen.getByRole("heading", { name: "We couldn’t check your link" })).toBeTruthy());
    expect(window.location.hash).toBe("#t=retry-token");
    expect(screen.queryByRole("heading", { name: "Link expired" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to sign-in" }).getAttribute("href")).toBe("/login");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Confirm sign-in" })).toBeTruthy());
    expect(checkEmailLink).toHaveBeenNthCalledWith(2, { token: "retry-token" });
    expect(window.location.hash).toBe("");
  });

  it("shows the retryable error state (not expired) on result.error and retries with the in-memory token", async () => {
    checkEmailLink
      .mockResolvedValueOnce({ error: { code: "INTERNAL_SERVER_ERROR", message: "boom" } })
      .mockResolvedValueOnce({ data: { status: "same-browser", signup: true } });

    history.replaceState(null, "", "/signup/email#t=signup-token");
    render(EmailLink, { props: { initialView: "checking", initialSignup: true } });

    await waitFor(() => expect(screen.getByRole("heading", { name: "We couldn’t check your link" })).toBeTruthy());
    expect(window.location.hash).toBe("#t=signup-token");
    expect(screen.queryByRole("heading", { name: "Link expired" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to sign-up" }).getAttribute("href")).toBe("/signup");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Finish creating your account" })).toBeTruthy());
    expect(checkEmailLink).toHaveBeenNthCalledWith(2, { token: "signup-token" });
    expect(window.location.hash).toBe("");
  });

  it("scrubs legacy ?t= links on mount without discarding server-verified state", async () => {
    history.replaceState(null, "", "/login/email?t=legacy-token");
    render(EmailLink, { props: { initialView: "sign-in", initialToken: "legacy-token" } });

    await waitFor(() => expect(window.location.search).toBe(""));
    expect(screen.getByRole("heading", { name: "Confirm sign-in" })).toBeTruthy();
    expect(checkEmailLink).not.toHaveBeenCalled();
  });

  it("scrubs the URL again when the same link is reopened in the tab", async () => {
    checkEmailLink.mockResolvedValue({ data: { status: "same-browser", signup: false } });
    history.replaceState(null, "", "/login/email#t=again");
    render(EmailLink, { props: { initialView: "checking" } });
    await waitFor(() => expect(window.location.hash).toBe(""));

    history.replaceState(null, "", "/login/email#t=again");
    window.dispatchEvent(new Event("hashchange"));

    expect(window.location.hash).toBe("");
    expect(checkEmailLink).toHaveBeenCalledTimes(1);
  });

  it("treats a token the server rejects as malformed as expired", async () => {
    checkEmailLink.mockResolvedValueOnce({ error: { code: "BAD_REQUEST", message: "Too long" } });
    history.replaceState(null, "", "/login/email#t=damaged");
    render(EmailLink, { props: { initialView: "checking" } });

    await waitFor(() => expect(screen.getByRole("heading", { name: "Link expired" })).toBeTruthy());
    expect(window.location.hash).toBe("");
  });
});
