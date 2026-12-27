import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({
  requestEmailChange: vi.fn(),
  confirmEmailChange: vi.fn(),
  setTimeZone: vi.fn(),
}));
const client = vi.hoisted(() => ({ demo: false, refresh: vi.fn() }));

vi.mock("astro:actions", () => ({ actions: { account } }));
vi.mock("../../src/lib/client", () => client);
vi.mock("../../src/lib/confirm-identity", () => ({
  withRecentSignIn: (work: () => unknown) => work(),
}));

import Profile from "../../src/components/account/Profile.svelte";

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
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "That code expired or had too many tries. Ask for a new one.",
    );

    await user.click(screen.getByRole("button", { name: "Send a new code" }));

    expect(account.requestEmailChange).toHaveBeenCalledTimes(2);
    expect(account.requestEmailChange).toHaveBeenLastCalledWith({ email: "new@example.com" });
    expect((codeInput as HTMLInputElement).value).toBe("");
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Sent a new code.");
    expect(document.activeElement).toBe(codeInput);

    await user.type(codeInput, "FRESH123");
    await user.click(screen.getByRole("button", { name: "Change email" }));

    expect(account.confirmEmailChange).toHaveBeenLastCalledWith({ code: "FRESH123" });
    expect(client.refresh).toHaveBeenCalledTimes(1);
  });
});
