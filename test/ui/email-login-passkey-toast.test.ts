import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { auth, browserSupportsWebAuthn, queueToast } = vi.hoisted(() => ({
  auth: {
    checkEmailLink: vi.fn(),
    consumeEmailLink: vi.fn(),
    requestEmailLink: vi.fn(),
    redeemEmailCode: vi.fn(),
  },
  browserSupportsWebAuthn: vi.fn(() => true),
  queueToast: vi.fn(),
}));

vi.mock("astro:actions", () => ({ actions: { auth } }));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn,
  startAuthentication: vi.fn(),
}));
vi.mock("../../src/lib/toast", () => ({ queueToast }));

import EmailLink from "../../src/components/EmailLink.svelte";
import Login from "../../src/components/Login.svelte";

let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  auth.checkEmailLink.mockReset();
  auth.consumeEmailLink.mockReset();
  auth.requestEmailLink.mockReset();
  auth.redeemEmailCode.mockReset();
  browserSupportsWebAuthn.mockReset().mockReturnValue(true);
  queueToast.mockReset();
  assign = vi.fn();
  vi.stubGlobal("location", {
    assign,
    hash: "",
    pathname: "/login",
    search: "",
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("EmailLink queues a calm passkey toast before navigating to / when suggestPasskey and WebAuthn are true", async () => {
  auth.consumeEmailLink.mockResolvedValue({ data: { ok: true, redirect: "/", suggestPasskey: true } });

  render(EmailLink, { initialView: "sign-in", initialToken: "tok-1", initialSignup: false });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queueToast).toHaveBeenCalledTimes(1);
  expect(queueToast).toHaveBeenCalledWith({
    id: "suggest-passkey",
    message: "Signed in",
    description: "Skip the email next time.",
    tone: "default",
    link: { label: "Add passkey", href: "/settings/account?from=email#passkeys" },
  });
});

it("EmailLink skips the passkey toast when suggestPasskey is false or WebAuthn is unsupported", async () => {
  auth.consumeEmailLink.mockResolvedValue({ data: { ok: true, redirect: "/", suggestPasskey: false } });
  const user = userEvent.setup();

  render(EmailLink, { initialView: "sign-in", initialToken: "tok-2", initialSignup: false });
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queueToast).not.toHaveBeenCalled();

  cleanup();
  assign.mockReset();
  browserSupportsWebAuthn.mockReturnValue(false);
  auth.consumeEmailLink.mockResolvedValue({ data: { ok: true, redirect: "/", suggestPasskey: true } });

  render(EmailLink, { initialView: "sign-in", initialToken: "tok-3", initialSignup: false });
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queueToast).not.toHaveBeenCalled();
});

it("Login code sign-in queues the passkey toast only when suggestPasskey and WebAuthn are true", async () => {
  auth.requestEmailLink.mockResolvedValue({ data: { sent: true } });
  auth.redeemEmailCode.mockResolvedValue({ data: { isNew: false, suggestPasskey: true } });

  const user = userEvent.setup();
  render(Login, { sender: "coffee@example.com" });
  await user.type(screen.getByLabelText("Email"), "member@example.com");
  await user.click(screen.getByRole("button", { name: "Continue with email" }));

  const codeField = await screen.findByLabelText("Or enter the code from your email.");
  await user.type(codeField, "ABCD1234");
  await user.click(screen.getByRole("button", { name: "Sign in with code" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queueToast).toHaveBeenCalledTimes(1);
  expect(queueToast).toHaveBeenCalledWith({
    id: "suggest-passkey",
    message: "Signed in",
    description: "Skip the email next time.",
    tone: "default",
    link: { label: "Add passkey", href: "/settings/account?from=email#passkeys" },
  });
});

it("EmailLink queues an Account ready passkey toast on signup when WebAuthn is supported", async () => {
  auth.consumeEmailLink.mockResolvedValue({ data: { ok: true, redirect: "/", suggestPasskey: true } });

  render(EmailLink, { initialView: "sign-in", initialToken: "tok-signup", initialSignup: true });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Create account" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queueToast).toHaveBeenCalledTimes(1);
  expect(queueToast).toHaveBeenCalledWith({
    id: "suggest-passkey",
    message: "Account ready",
    description: "Skip the email next time.",
    tone: "default",
    link: { label: "Add passkey", href: "/settings/account?from=email#passkeys" },
  });
});

it("Login code sign-in skips the passkey toast when WebAuthn is unsupported and queues Account ready on signup", async () => {
  auth.requestEmailLink.mockResolvedValue({ data: { sent: true } });
  browserSupportsWebAuthn.mockReturnValue(false);
  auth.redeemEmailCode.mockResolvedValue({ data: { isNew: false, suggestPasskey: true } });

  const user = userEvent.setup();
  render(Login, { sender: "coffee@example.com" });
  await user.type(screen.getByLabelText("Email"), "member@example.com");
  await user.click(screen.getByRole("button", { name: "Continue with email" }));
  await user.type(await screen.findByLabelText("Or enter the code from your email."), "ABCD1234");
  await user.click(screen.getByRole("button", { name: "Sign in with code" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queueToast).not.toHaveBeenCalled();

  cleanup();
  assign.mockReset();
  browserSupportsWebAuthn.mockReturnValue(true);
  auth.redeemEmailCode.mockResolvedValue({ data: { isNew: true, suggestPasskey: true } });

  render(Login, { sender: "coffee@example.com", signup: "open" });
  await user.type(screen.getByLabelText("Email"), "new@example.com");
  await user.click(screen.getByRole("button", { name: "Continue with email" }));
  await user.type(await screen.findByLabelText("Or enter the code from your email."), "EFGH5678");
  await user.click(screen.getByRole("button", { name: "Continue" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queueToast).toHaveBeenCalledTimes(1);
  expect(queueToast).toHaveBeenCalledWith({
    id: "suggest-passkey",
    message: "Account ready",
    description: "Skip the email next time.",
    tone: "default",
    link: { label: "Add passkey", href: "/settings/account?from=email#passkeys" },
  });

  cleanup();
  assign.mockReset();
  queueToast.mockReset();
  browserSupportsWebAuthn.mockReturnValue(false);

  render(Login, { sender: "coffee@example.com", signup: "open" });
  await user.type(screen.getByLabelText("Email"), "new-no-webauthn@example.com");
  await user.click(screen.getByRole("button", { name: "Continue with email" }));
  await user.type(await screen.findByLabelText("Or enter the code from your email."), "IJKL9012");
  await user.click(screen.getByRole("button", { name: "Continue" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queueToast).not.toHaveBeenCalled();
});

it("Login BroadcastChannel sync on signup navigates directly to /", async () => {
  auth.requestEmailLink.mockResolvedValue({ data: { sent: true } });
  const listener: { onMessage: (() => void) | null } = { onMessage: null };
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      set onmessage(handler: (() => void) | null) {
        listener.onMessage = handler;
      }
      close() {}
    },
  );

  const user = userEvent.setup();
  render(Login, { sender: "coffee@example.com", signup: "open" });
  await user.type(screen.getByLabelText("Email"), "new-tab@example.com");
  await user.click(screen.getByRole("button", { name: "Continue with email" }));
  await screen.findByRole("heading", { name: "Check your email" });

  listener.onMessage?.();
  expect(assign).toHaveBeenCalledWith("/");
});
