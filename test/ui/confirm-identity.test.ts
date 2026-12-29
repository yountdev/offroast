import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  signInOptions: vi.fn(),
  confirm: vi.fn(),
  sendConfirmCode: vi.fn(),
  confirmCode: vi.fn(),
  registerOptions: vi.fn(),
  register: vi.fn(),
  deletePasskey: vi.fn(),
}));
const webauthn = vi.hoisted(() => ({
  browserSupportsWebAuthn: vi.fn(() => true),
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

vi.mock("astro:actions", () => ({ actions: { auth } }));
vi.mock("@simplewebauthn/browser", () => webauthn);

import Passkeys from "../../src/components/Passkeys.svelte";
import ConfirmIdentity from "../../src/components/account/ConfirmIdentity.svelte";
import { NETWORK_ERROR } from "../../src/lib/client";
import { setHasPasskey, withRecentSignIn } from "../../src/lib/confirm-identity.svelte";

const KEY = { id: "k1", name: "Mac", createdAt: "2026-12-23T10:00:00.000Z", lastUsedAt: null };

async function openConfirmDialog() {
  const work = vi
    .fn()
    .mockResolvedValueOnce({ error: { code: "FORBIDDEN", message: "Confirm it’s you." } })
    .mockResolvedValueOnce({ data: { ok: true } });
  const pending = withRecentSignIn(work);
  await screen.findByRole("heading", { name: "Confirm it’s you" });
  return { work, pending };
}

beforeEach(() => {
  setHasPasskey(false);
  webauthn.browserSupportsWebAuthn.mockReturnValue(true);
  webauthn.startAuthentication.mockResolvedValue({ id: "cred-1" });
  webauthn.startRegistration.mockResolvedValue({ id: "k1" });
  auth.signInOptions.mockResolvedValue({ data: { challenge: "abc" } });
  auth.confirm.mockResolvedValue({ data: { ok: true } });
  auth.sendConfirmCode.mockResolvedValue({ data: { email: "alex@example.com" } });
  auth.confirmCode.mockResolvedValue({ data: { ok: true } });
  auth.registerOptions.mockResolvedValue({ data: {} });
  auth.register.mockResolvedValue({ data: KEY });
  auth.deletePasskey.mockResolvedValue({ data: { ok: true } });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ConfirmIdentity", () => {
  it("recovers from an expired email code in place via Send a new code", async () => {
    const user = userEvent.setup();
    render(ConfirmIdentity, { email: "alex@example.com", hasPasskey: false });

    const { work, pending } = await openConfirmDialog();
    await user.click(screen.getByRole("button", { name: "Email me a code" }));

    const input = screen.getByLabelText(/Code sent to alex@example\.com/);
    expect(document.activeElement).toBe(input);

    auth.confirmCode.mockResolvedValueOnce({
      error: { code: "UNAUTHORIZED", message: "That code expired or had too many tries. Ask for a new one." },
    });

    await user.type(input, "OLD12345");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "That code expired or had too many tries. Ask for a new one.",
    );
    expect(input.getAttribute("aria-invalid")).toBe("true");

    await user.click(screen.getByRole("button", { name: "Send a new code" }));

    expect(auth.sendConfirmCode).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Sent a new code.");
    expect((input as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole("alert").textContent).toBe("");

    await user.type(input, "NEW67890");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await pending).toEqual({ data: { ok: true } });
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("surfaces TOO_MANY_REQUESTS inline on resend without hiding Cancel", async () => {
    const user = userEvent.setup();
    render(ConfirmIdentity, { email: "alex@example.com", hasPasskey: false });

    const { pending } = await openConfirmDialog();
    await user.click(screen.getByRole("button", { name: "Email me a code" }));

    auth.sendConfirmCode.mockResolvedValueOnce({
      error: { code: "TOO_MANY_REQUESTS", message: "Too many codes sent. Try again later." },
    });

    await user.click(screen.getByRole("button", { name: "Send a new code" }));

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Too many codes sent. Try again later.");
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toBeTruthy();

    await user.click(cancel);
    expect(await pending).toBeNull();
  });

  it("lets users switch from the codeSent state to passkey verification when available", async () => {
    const user = userEvent.setup();
    render(ConfirmIdentity, { email: "alex@example.com", hasPasskey: true });

    const { work, pending } = await openConfirmDialog();
    await user.click(screen.getByRole("button", { name: "Email me a code" }));

    const passkeyBtn = screen.getByRole("button", { name: "Use a passkey" });
    await user.click(passkeyBtn);

    expect(webauthn.startAuthentication).toHaveBeenCalledTimes(1);
    expect(auth.confirm).toHaveBeenCalledWith({ response: { id: "cred-1" } });
    expect(await pending).toEqual({ data: { ok: true } });
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("hides Use a passkey when the browser does not support WebAuthn", async () => {
    webauthn.browserSupportsWebAuthn.mockReturnValue(false);
    const user = userEvent.setup();
    render(ConfirmIdentity, { email: "alex@example.com", hasPasskey: true });

    await openConfirmDialog();
    expect(screen.queryByRole("button", { name: "Use a passkey" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Email me a code" }));
    expect(screen.queryByRole("button", { name: "Use a passkey" })).toBeNull();
  });

  it("reacts immediately when Passkeys adds a first passkey or removes the last passkey", async () => {
    const user = userEvent.setup();
    render(ConfirmIdentity, { email: "alex@example.com", hasPasskey: false });
    render(Passkeys, { initial: [], accountName: "Off Roast 7KQ2" });

    // Start with no passkeys: dialog should not offer Use a passkey.
    const first = await openConfirmDialog();
    expect(screen.queryByRole("button", { name: "Use a passkey" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await first.pending;

    // Add a first passkey without reloading.
    await user.click(screen.getByRole("button", { name: "Add a passkey" }));
    expect(await screen.findByRole("button", { name: "Remove Mac" })).toBeTruthy();

    const second = await openConfirmDialog();
    expect(screen.getByRole("button", { name: "Use a passkey" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Email me a code" }));
    expect(screen.getByRole("button", { name: "Use a passkey" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await second.pending;

    // Remove the last passkey without reloading.
    await user.click(screen.getByRole("button", { name: "Remove Mac" }));
    await user.click(screen.getByRole("button", { name: "Yes, remove" }));
    expect(await screen.findByText("No passkeys yet.")).toBeTruthy();

    const third = await openConfirmDialog();
    expect(screen.queryByRole("button", { name: "Use a passkey" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await third.pending;
  });

  it("maps WebAuthn errors through passkeyErrorMessage(err, 'confirm') and preserves server action errors", async () => {
    const user = userEvent.setup();
    render(ConfirmIdentity, { email: "alex@example.com", hasPasskey: true });

    await openConfirmDialog();

    // Non-canceled WebAuthn error shows plain-language confirm copy, not raw err.message.
    webauthn.startAuthentication.mockRejectedValueOnce(
      Object.assign(new Error("raw WebAuthn exception details"), { name: "SecurityError" }),
    );
    await user.click(screen.getByRole("button", { name: "Use a passkey" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("email code");
    expect(alert.textContent).not.toContain("raw WebAuthn exception details");

    // Canceled WebAuthn prompt stays quiet.
    webauthn.startAuthentication.mockRejectedValueOnce(
      Object.assign(new Error("user canceled"), { name: "NotAllowedError" }),
    );
    await user.click(screen.getByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(""));

    // Explicit server error from signInOptions is preserved verbatim.
    auth.signInOptions.mockResolvedValueOnce({
      error: { code: "TOO_MANY_REQUESTS", message: "Slow down a moment." },
    });
    await user.click(screen.getByRole("button", { name: "Use a passkey" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Slow down a moment.");

    // Explicit server error from confirm is preserved verbatim.
    auth.confirm.mockResolvedValueOnce({
      error: { code: "UNAUTHORIZED", message: "That passkey didn't work. Try again." },
    });
    await user.click(screen.getByRole("button", { name: "Use a passkey" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "That passkey didn't work. Try again.");
  });

  it("disables action buttons while a request is in flight", async () => {
    const user = userEvent.setup();
    render(ConfirmIdentity, { email: "alex@example.com", hasPasskey: true });

    await openConfirmDialog();
    await user.click(screen.getByRole("button", { name: "Email me a code" }));

    let resolveResend!: (value: { data: { email: string } }) => void;
    auth.sendConfirmCode.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveResend = resolve;
      }),
    );

    const resendBtn = screen.getByRole("button", { name: "Send a new code" });
    await user.click(resendBtn);

    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Use a passkey" }) as HTMLButtonElement).disabled).toBe(true);

    resolveResend({ data: { email: "alex@example.com" } });
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Sent a new code.");
    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("recovers and keeps focus when an action throws or the passkey prompt is canceled", async () => {
    const user = userEvent.setup();
    render(ConfirmIdentity, { email: "alex@example.com", hasPasskey: true });
    await openConfirmDialog();
    // Browsers drop focus from a disabled button; happy-dom doesn't.
    const fail = (name: string) => async () => {
      (document.activeElement as HTMLElement).blur();
      throw Object.assign(new Error("failed"), { name });
    };
    const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
    const expectFocused = (el: HTMLButtonElement) =>
      waitFor(() => {
        expect(el.disabled).toBe(false);
        expect(document.activeElement).toBe(el);
      });

    const passkey = button("Use a passkey");
    webauthn.startAuthentication.mockImplementationOnce(fail("NotAllowedError"));
    await user.click(passkey);
    await expectFocused(passkey);

    const email = button("Email me a code");
    auth.sendConfirmCode.mockImplementationOnce(fail("TypeError"));
    await user.click(email);
    await expectFocused(email);
    expect(screen.getByRole("alert").textContent).toBe(NETWORK_ERROR);

    await user.click(email);
    await user.type(screen.getByLabelText(/Code sent to/), "ABCD1234");
    auth.confirmCode.mockImplementationOnce(fail("TypeError"));
    const confirm = button("Confirm");
    await user.click(confirm);
    await expectFocused(confirm);

    const resend = button("Send a new code");
    auth.sendConfirmCode.mockImplementationOnce(fail("TypeError"));
    await user.click(resend);
    await expectFocused(resend);
  });
});
