import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExportData from "../../src/components/ExportData.svelte";
import Passkeys from "../../src/components/Passkeys.svelte";
import ConfirmIdentity from "../../src/components/account/ConfirmIdentity.svelte";
import DeleteAccount from "../../src/components/account/DeleteAccount.svelte";
import Profile from "../../src/components/account/Profile.svelte";
import * as confirmIdentity from "../../src/lib/confirm-identity.svelte";
import { actions } from "../helpers/astro-actions";

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: async () => ({ id: "k-new" }),
  startAuthentication: async () => ({ id: "k-auth" }),
}));

function installDialogPolyfill() {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
    const firstFocusable = this.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled])");
    firstFocusable?.focus();
  };
  HTMLDialogElement.prototype.close = function close() {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}

function dismissDialogWithEscape(dialog: HTMLDialogElement) {
  // Simulates native browser Escape dismissal: cancel event followed by closing the dialog.
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  dialog.close();
}

const authMocks = {
  registerOptions: vi.fn(),
  register: vi.fn(),
  renamePasskey: vi.fn(),
  deletePasskey: vi.fn(),
  signInOptions: vi.fn(),
  confirm: vi.fn(),
  sendConfirmCode: vi.fn(),
  confirmCode: vi.fn(),
};

const accountMocks = {
  requestEmailChange: vi.fn(),
  confirmEmailChange: vi.fn(),
  setTimeZone: vi.fn(),
  delete: vi.fn(),
  checkRecent: vi.fn(),
  exportSummary: vi.fn(),
};

beforeEach(() => {
  installDialogPolyfill();
  for (const fn of [...Object.values(authMocks), ...Object.values(accountMocks)]) fn.mockReset();
  actions.auth = authMocks;
  actions.account = accountMocks;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ConfirmIdentity focus recovery with withRecentSignIn", () => {
  const passkeys = [{ id: "k1", name: "Mac", createdAt: "2026-12-20T10:00:00.000Z", lastUsedAt: null }];

  it.each(["cancel", "escape"] as const)(
    "restores focus to Add a passkey after dismissing ConfirmIdentity via %s",
    async (dismiss) => {
      const user = userEvent.setup();
      authMocks.registerOptions.mockResolvedValue({
        error: { code: "FORBIDDEN", message: "Recent sign-in required." },
      });

      render(ConfirmIdentity, { props: { email: "a@example.com", hasPasskey: true } });
      render(Passkeys, { props: { initial: passkeys, accountName: "Off Roast 7KQ2" } });

      const addBtn = screen.getByRole("button", { name: "Add a passkey" });
      addBtn.focus();
      await user.click(addBtn);

      const dialog = document.querySelector("dialog")!;
      await waitFor(() => expect(dialog.open).toBe(true));

      if (dismiss === "cancel") {
        await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      } else {
        dismissDialogWithEscape(dialog);
      }

      await waitFor(() => expect(document.activeElement).toBe(addBtn));
      expect(addBtn.hasAttribute("disabled")).toBe(false);
    },
  );

  it.each(["cancel", "escape"] as const)(
    "restores focus to Yes, remove after dismissing ConfirmIdentity via %s",
    async (dismiss) => {
      const user = userEvent.setup();
      authMocks.deletePasskey.mockResolvedValue({
        error: { code: "FORBIDDEN", message: "Recent sign-in required." },
      });

      render(ConfirmIdentity, { props: { email: "a@example.com", hasPasskey: true } });
      render(Passkeys, { props: { initial: passkeys, accountName: "Off Roast 7KQ2" } });

      await user.click(screen.getByRole("button", { name: "Remove Mac" }));
      const yesBtn = screen.getByRole("button", { name: "Yes, remove" });
      yesBtn.focus();
      await user.click(yesBtn);

      const dialog = document.querySelector("dialog")!;
      await waitFor(() => expect(dialog.open).toBe(true));

      if (dismiss === "cancel") {
        await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      } else {
        dismissDialogWithEscape(dialog);
      }

      await waitFor(() => expect(document.activeElement).toBe(yesBtn));
      expect(yesBtn.hasAttribute("disabled")).toBe(false);
    },
  );

  it("falls back to addBtn when the triggering passkey row control is removed before dialog dismissal", async () => {
    const user = userEvent.setup();
    authMocks.deletePasskey.mockResolvedValue({
      error: { code: "FORBIDDEN", message: "Recent sign-in required." },
    });

    render(ConfirmIdentity, { props: { email: "a@example.com", hasPasskey: true } });
    render(Passkeys, { props: { initial: passkeys, accountName: "Off Roast 7KQ2" } });

    await user.click(screen.getByRole("button", { name: "Remove Mac" }));
    const yesBtn = screen.getByRole("button", { name: "Yes, remove" });
    yesBtn.focus();
    await user.click(yesBtn);

    const dialog = document.querySelector("dialog")!;
    await waitFor(() => expect(dialog.open).toBe(true));

    // Simulate the passkey row being removed while the confirmation modal is open.
    yesBtn.closest("li")!.remove();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    const addBtn = screen.getByRole("button", { name: "Add a passkey" });
    await waitFor(() => expect(document.activeElement).toBe(addBtn));
  });

  it.each(["cancel", "escape"] as const)(
    "restores focus to Send code in Profile after dismissing ConfirmIdentity via %s",
    async (dismiss) => {
      const user = userEvent.setup();
      accountMocks.requestEmailChange.mockResolvedValue({
        error: { code: "FORBIDDEN", message: "Recent sign-in required." },
      });

      render(ConfirmIdentity, { props: { email: "a@example.com", hasPasskey: true } });
      render(Profile, { props: { email: "a@example.com", timeZone: "America/New_York" } });

      await user.click(screen.getByRole("button", { name: "Change email" }));
      await user.type(screen.getByLabelText(/New email/i), "b@example.com");
      const sendBtn = screen.getByRole("button", { name: "Send code" });
      sendBtn.focus();
      await user.click(sendBtn);

      const dialog = document.querySelector("dialog")!;
      await waitFor(() => expect(dialog.open).toBe(true));

      if (dismiss === "cancel") {
        await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      } else {
        dismissDialogWithEscape(dialog);
      }

      await waitFor(() => expect(document.activeElement).toBe(sendBtn));
      expect(sendBtn.hasAttribute("disabled")).toBe(false);
    },
  );

  it.each(["cancel", "escape"] as const)(
    "restores focus to Delete my account in DeleteAccount after dismissing ConfirmIdentity via %s",
    async (dismiss) => {
      const user = userEvent.setup();
      accountMocks.delete.mockResolvedValue({
        error: { code: "FORBIDDEN", message: "Recent sign-in required." },
      });

      render(ConfirmIdentity, { props: { email: "a@example.com", hasPasskey: true } });
      render(DeleteAccount, { props: { email: "a@example.com" } });

      await user.click(screen.getByRole("button", { name: "Delete account" }));
      await user.type(screen.getByRole("textbox"), "a@example.com");
      const deleteBtn = screen.getByRole("button", { name: "Delete my account" });
      deleteBtn.focus();
      await user.click(deleteBtn);

      const dialog = document.querySelector("dialog")!;
      await waitFor(() => expect(dialog.open).toBe(true));

      if (dismiss === "cancel") {
        await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      } else {
        dismissDialogWithEscape(dialog);
      }

      await waitFor(() => expect(document.activeElement).toBe(deleteBtn));
      expect(deleteBtn.hasAttribute("disabled")).toBe(false);
    },
  );

  it("preserves ExportData focus restoration when dismissing ConfirmIdentity", async () => {
    const user = userEvent.setup();
    accountMocks.checkRecent.mockResolvedValue({
      error: { code: "FORBIDDEN", message: "Recent sign-in required." },
    });

    render(ConfirmIdentity, { props: { email: "a@example.com", hasPasskey: true } });
    render(ExportData, { props: { today: "2026-12-10" } });

    const exportLink = screen.getByRole("link", { name: /Export everything/i });
    exportLink.focus();
    await user.click(exportLink);

    const dialog = document.querySelector("dialog")!;
    await waitFor(() => expect(dialog.open).toBe(true));

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(exportLink));
  });

  it("restores focus when ConfirmIdentity is opened directly without withRecentSignIn", async () => {
    const user = userEvent.setup();
    let directOpen: (() => Promise<boolean>) | null = null;
    const origRegister = confirmIdentity.registerConfirm;
    vi.spyOn(confirmIdentity, "registerConfirm").mockImplementation((open) => {
      directOpen = open;
      return origRegister(open);
    });

    render(ConfirmIdentity, { props: { email: "a@example.com", hasPasskey: true } });

    const opener = document.createElement("button");
    opener.textContent = "Direct trigger";
    document.body.appendChild(opener);
    opener.focus();
    expect(document.activeElement).toBe(opener);

    const promise = directOpen!();
    const dialog = document.querySelector("dialog")!;
    expect(dialog.open).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await promise).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(opener));

    opener.remove();
  });
});

describe("Persistent LiveStatus alerts and ARIA error bindings", () => {
  it("ConfirmIdentity uses a persistent alert LiveStatus and wires aria-invalid/aria-describedby on code input", async () => {
    const user = userEvent.setup();
    authMocks.sendConfirmCode
      .mockResolvedValueOnce({ error: { message: "Too many codes sent." } })
      .mockResolvedValueOnce({ data: { ok: true } });
    authMocks.confirmCode.mockResolvedValue({ error: { message: "That code is invalid." } });
    accountMocks.checkRecent.mockResolvedValue({
      error: { code: "FORBIDDEN", message: "Recent sign-in required." },
    });

    render(ConfirmIdentity, { props: { email: "a@example.com", hasPasskey: false } });
    const dialog = document.querySelector("dialog")!;
    const alert = dialog.querySelector('[role="alert"]')!;
    expect(alert).not.toBeNull();
    expect(alert.id).toBe("confirm-identity-error");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.getAttribute("aria-atomic")).toBe("true");
    expect(alert.classList.contains("sr-only")).toBe(true);
    expect(alert.textContent).toBe("");

    // Open dialog via withRecentSignIn
    void confirmIdentity.withRecentSignIn(() => accountMocks.checkRecent());
    await waitFor(() => expect(dialog.open).toBe(true));

    // Error on initial step updates the same persistent alert node
    await user.click(within(dialog).getByRole("button", { name: "Email me a code" }));
    await waitFor(() => expect(alert.textContent).toBe("Too many codes sent."));
    expect(alert.classList.contains("sr-only")).toBe(false);
    expect(dialog.querySelector('[role="alert"]')).toBe(alert);

    // Proceed to code step; same alert node stays mounted and clears
    await user.click(within(dialog).getByRole("button", { name: "Email me a code" }));
    const codeInput = await within(dialog).findByLabelText(/Code sent to/i);
    expect(dialog.querySelector('[role="alert"]')).toBe(alert);
    expect(alert.textContent).toBe("");
    expect(codeInput.getAttribute("aria-invalid")).toBeNull();
    expect(codeInput.getAttribute("aria-describedby")).toBeNull();

    // Invalid code sets alert text, aria-invalid, and aria-describedby
    await user.type(codeInput, "123456");
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(alert.textContent).toBe("That code is invalid."));
    expect(codeInput.getAttribute("aria-invalid")).toBe("true");
    expect(codeInput.getAttribute("aria-describedby")).toBe("confirm-identity-error");
    expect(document.getElementById("confirm-identity-error")).toBe(alert);

    // Editing clears error and ARIA attributes
    await user.type(codeInput, "7");
    expect(alert.textContent).toBe("");
    expect(alert.classList.contains("sr-only")).toBe(true);
    expect(codeInput.getAttribute("aria-invalid")).toBeNull();
    expect(codeInput.getAttribute("aria-describedby")).toBeNull();
  });

  it("Profile uses persistent LiveStatus alerts and wires aria-invalid/aria-describedby for email, code, and time zone", async () => {
    const user = userEvent.setup();
    accountMocks.requestEmailChange
      .mockResolvedValueOnce({ error: { message: "That address is already in use." } })
      .mockResolvedValueOnce({ data: { ok: true } });
    accountMocks.confirmEmailChange.mockResolvedValue({ error: { message: "Code expired." } });
    accountMocks.setTimeZone
      .mockResolvedValueOnce({ error: { message: "Unknown time zone." } })
      .mockResolvedValueOnce({ data: { ok: true } });

    const { container } = render(Profile, { props: { email: "a@example.com", timeZone: "America/New_York" } });

    const emailAlert = container.querySelector("#profile-email-error")!;
    const zoneAlert = container.querySelector("#time-zone-error")!;
    expect(emailAlert.getAttribute("role")).toBe("alert");
    expect(emailAlert.getAttribute("aria-live")).toBe("assertive");
    expect(emailAlert.classList.contains("sr-only")).toBe(true);
    expect(zoneAlert.getAttribute("role")).toBe("alert");
    expect(zoneAlert.getAttribute("aria-live")).toBe("assertive");
    expect(zoneAlert.classList.contains("sr-only")).toBe(true);

    // Email step error
    await user.click(screen.getByRole("button", { name: "Change email" }));
    const emailInput = screen.getByLabelText(/New email/i);
    expect(emailInput.getAttribute("aria-invalid")).toBeNull();
    expect(emailInput.getAttribute("aria-describedby")).toBeNull();

    await user.type(emailInput, "taken@example.com");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    await waitFor(() => expect(emailAlert.textContent).toBe("That address is already in use."));
    expect(emailAlert.classList.contains("sr-only")).toBe(false);
    expect(emailInput.getAttribute("aria-invalid")).toBe("true");
    expect(emailInput.getAttribute("aria-describedby")).toBe("profile-email-error");
    expect(container.querySelector("#profile-email-error")).toBe(emailAlert);

    // Clearing email error on edit
    await user.type(emailInput, "x");
    expect(emailAlert.textContent).toBe("");
    expect(emailInput.getAttribute("aria-invalid")).toBeNull();
    expect(emailInput.getAttribute("aria-describedby")).toBeNull();

    // Advance to code step and trigger code error
    await user.click(screen.getByRole("button", { name: "Send code" }));
    const codeInput = await screen.findByLabelText(/Code sent to/i);
    await user.type(codeInput, "000000");
    await user.click(screen.getByRole("button", { name: "Change email" }));
    await waitFor(() => expect(emailAlert.textContent).toBe("Code expired."));
    expect(codeInput.getAttribute("aria-invalid")).toBe("true");
    expect(codeInput.getAttribute("aria-describedby")).toBe("profile-email-error");
    expect(container.querySelector("#profile-email-error")).toBe(emailAlert);

    // Time zone select error and clear
    const zoneSelect = screen.getByLabelText(/Time zone/i);
    expect(zoneSelect.getAttribute("aria-invalid")).toBeNull();
    expect(zoneSelect.getAttribute("aria-describedby")).toBeNull();

    await fireEvent.change(zoneSelect, { target: { value: "America/Los_Angeles" } });
    await waitFor(() => expect(zoneAlert.textContent).toBe("Unknown time zone."));
    expect(zoneAlert.classList.contains("sr-only")).toBe(false);
    expect(zoneSelect.getAttribute("aria-invalid")).toBe("true");
    expect(zoneSelect.getAttribute("aria-describedby")).toBe("time-zone-error");
    expect(container.querySelector("#time-zone-error")).toBe(zoneAlert);

    await fireEvent.change(zoneSelect, { target: { value: "America/Chicago" } });
    await waitFor(() => expect(zoneAlert.textContent).toBe(""));
    expect(zoneSelect.getAttribute("aria-invalid")).toBeNull();
    expect(zoneSelect.getAttribute("aria-describedby")).toBeNull();
  });

  it("DeleteAccount uses a persistent LiveStatus alert and wires aria-invalid/aria-describedby on confirmation input", async () => {
    const user = userEvent.setup();
    accountMocks.delete.mockResolvedValue({ error: { message: "Could not delete right now." } });

    const { container } = render(DeleteAccount, { props: { email: "a@example.com" } });

    const alert = container.querySelector("#delete-account-error")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.classList.contains("sr-only")).toBe(true);
    expect(alert.textContent).toBe("");

    await user.click(screen.getByRole("button", { name: "Delete account" }));
    const input = screen.getByRole("textbox");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();

    await user.type(input, "a@example.com");
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
    await waitFor(() => expect(alert.textContent).toBe("Could not delete right now."));
    expect(alert.classList.contains("sr-only")).toBe(false);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("delete-account-error");
    expect(container.querySelector("#delete-account-error")).toBe(alert);

    await user.type(input, "!");
    expect(alert.textContent).toBe("");
    expect(alert.classList.contains("sr-only")).toBe(true);
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });

  it("Passkeys uses a persistent LiveStatus alert and wires aria-invalid/aria-describedby on rename input", async () => {
    const user = userEvent.setup();
    authMocks.renamePasskey.mockResolvedValue({ error: { message: "Passkey name is invalid." } });

    const { container } = render(Passkeys, {
      props: {
        initial: [{ id: "k1", name: "Mac", createdAt: "2026-12-20T10:00:00.000Z", lastUsedAt: null }],
        accountName: "Off Roast 7KQ2",
      },
    });

    const alert = container.querySelector("#rename-error")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.classList.contains("sr-only")).toBe(true);
    expect(alert.textContent).toBe("");

    await user.click(screen.getByRole("button", { name: "Rename Mac" }));
    const input = screen.getByLabelText("Passkey name");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(alert.textContent).toBe("Passkey name is invalid."));
    expect(alert.classList.contains("sr-only")).toBe(false);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("rename-error");
    expect(container.querySelector("#rename-error")).toBe(alert);

    await user.type(input, "Book");
    expect(alert.textContent).toBe("");
    expect(alert.classList.contains("sr-only")).toBe(true);
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();

    authMocks.registerOptions.mockResolvedValue({ error: { message: "Cannot add passkey." } });
    await user.click(screen.getByRole("button", { name: "Add a passkey" }));
    const addError = await screen.findByText("Cannot add passkey.");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    await user.type(input, "Pro");
    expect(addError.textContent).toBe("Cannot add passkey.");
  });
});

it("returns to the control selected while waiting for the server", async () => {
  const first = document.createElement("button");
  const second = document.createElement("button");
  document.body.appendChild(first);
  document.body.appendChild(second);
  const unregister = confirmIdentity.registerConfirm(async () => {
    second.blur();
    return false;
  });
  try {
    first.focus();
    const pending = confirmIdentity.withRecentSignIn(async () => ({
      error: { code: "FORBIDDEN", message: "Confirm identity" },
    }));
    second.focus();
    await pending;
    await waitFor(() => expect(document.activeElement).toBe(second));
  } finally {
    unregister();
    first.remove();
    second.remove();
  }
});
