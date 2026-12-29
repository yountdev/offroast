import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({
  requestEmailChange: vi.fn(),
  confirmEmailChange: vi.fn(),
  setTimeZone: vi.fn(),
}));
const client = vi.hoisted(() => ({ demo: false, refresh: vi.fn() }));

vi.mock("astro:actions", () => ({ actions: { account } }));
vi.mock("../../src/lib/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/client")>();
  return { ...actual, ...client };
});
vi.mock("../../src/lib/confirm-identity.svelte", () => ({
  withRecentSignIn: (work: () => unknown) => work(),
}));

import Profile from "../../src/components/account/Profile.svelte";
import { NETWORK_ERROR } from "../../src/lib/client";

beforeEach(() => {
  account.requestEmailChange.mockResolvedValue({ data: { ok: true } });
  account.confirmEmailChange.mockResolvedValue({ data: { ok: true } });
  account.setTimeZone.mockResolvedValue({ data: { ok: true } });
  client.refresh.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Profile email change", () => {
  it("resends a new code for the pending address without retyping it", async () => {
    const user = userEvent.setup();
    render(Profile, { email: "old@example.com", timeZone: "America/Los_Angeles" });

    await user.click(screen.getByRole("button", { name: "Change email" }));
    await user.type(screen.getByLabelText(/New email/), "new@example.com");
    await user.click(screen.getByRole("button", { name: "Send code" }));

    expect(account.requestEmailChange).toHaveBeenCalledWith({ email: "new@example.com" });
    const codeInput = screen.getByLabelText(/Code sent to new@example\.com/);

    account.confirmEmailChange.mockResolvedValueOnce({
      error: { code: "UNAUTHORIZED", message: "That code expired or had too many tries. Ask for a new one." },
    });

    await user.type(codeInput, "EXPIRED1");
    await user.click(screen.getByRole("button", { name: "Change email" }));
    expect(await screen.findByText(/.+/, { selector: '#profile-email-error[role="alert"]' })).toHaveProperty(
      "textContent",
      "That code expired or had too many tries. Ask for a new one.",
    );

    await user.click(screen.getByRole("button", { name: "Send a new code" }));

    expect(account.requestEmailChange).toHaveBeenCalledTimes(2);
    expect(account.requestEmailChange).toHaveBeenLastCalledWith({ email: "new@example.com" });
    expect((codeInput as HTMLInputElement).value).toBe("");
    expect((await screen.findByText("Sent a new code.")).getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(codeInput);

    await user.type(codeInput, "FRESH123");
    await user.click(screen.getByRole("button", { name: "Change email" }));

    expect(account.confirmEmailChange).toHaveBeenLastCalledWith({ code: "FRESH123" });
    expect(client.refresh).toHaveBeenCalledTimes(1);
  });

  it("recovers and keeps focus when a send or resend throws", async () => {
    const user = userEvent.setup();
    render(Profile, { email: "old@example.com", timeZone: "America/Los_Angeles" });
    // Browsers drop focus from a disabled button; happy-dom doesn't.
    const drop = async () => {
      (document.activeElement as HTMLElement).blur();
      throw new TypeError("offline");
    };

    await user.click(screen.getByRole("button", { name: "Change email" }));
    await user.type(screen.getByLabelText(/New email/), "new@example.com");
    account.requestEmailChange.mockImplementationOnce(drop);
    const send = screen.getByRole("button", { name: "Send code" });
    await user.click(send);
    expect((await screen.findByText(/.+/, { selector: '#profile-email-error[role="alert"]' })).textContent).toBe(
      NETWORK_ERROR,
    );
    await waitFor(() => expect(document.activeElement).toBe(send));

    await user.click(send);
    account.requestEmailChange.mockImplementationOnce(drop);
    const resend = await screen.findByRole("button", { name: "Send a new code" });
    await user.click(resend);
    await waitFor(() => expect(document.activeElement).toBe(resend));
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);

    account.confirmEmailChange.mockImplementationOnce(drop);
    await user.type(screen.getByLabelText(/Code sent to/), "ABCD1234");
    const change = screen.getByRole("button", { name: "Change email" });
    await user.click(change);
    await waitFor(() => expect(document.activeElement).toBe(change));
    expect((change as HTMLButtonElement).disabled).toBe(false);
  });
});
