import { cleanup, render, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  registerOptions: vi.fn(),
  register: vi.fn(),
  renamePasskey: vi.fn(),
  deletePasskey: vi.fn(),
}));
const toast = vi.hoisted(() => ({
  reloadWithToast: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock("astro:actions", () => ({ actions: { auth } }));
vi.mock("../../src/lib/toast", () => toast);
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: async () => ({ id: "k1" }),
}));

import Passkeys from "../../src/components/Passkeys.svelte";

const key = { id: "k1", name: "Mac", createdAt: "2026-12-23T10:00:00.000Z", lastUsedAt: null };

beforeEach(() => {
  auth.registerOptions.mockReset().mockResolvedValue({ data: {} });
  auth.register.mockReset().mockResolvedValue({ data: key });
  auth.renamePasskey.mockReset().mockResolvedValue({ data: { ok: true } });
  auth.deletePasskey.mockReset().mockResolvedValue({ data: { ok: true } });
  toast.reloadWithToast.mockReset();
  toast.showToast.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("shows the account's passkey name only while there is a passkey", async () => {
  const user = userEvent.setup();
  render(Passkeys, { initial: [], accountName: "Off Roast 7KQ2" });
  expect(screen.queryByText("Off Roast 7KQ2")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Add a passkey" }));
  expect(await screen.findByText("Off Roast 7KQ2")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Remove Mac" }));
  expect(screen.getByText(/signs out your other devices/i)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Yes, remove" }));
  expect(await screen.findByText("No passkeys yet.")).toBeTruthy();
  expect(screen.queryByText("Off Roast 7KQ2")).toBeNull();
});

it("gives each passkey row Rename and Remove buttons unique accessible names", () => {
  render(Passkeys, {
    initial: [key, { id: "k2", name: "iPhone", createdAt: "2026-12-24T10:00:00.000Z", lastUsedAt: null }],
    accountName: "Off Roast 7KQ2",
  });

  const renameMac = screen.getByRole("button", { name: "Rename Mac" });
  const removeMac = screen.getByRole("button", { name: "Remove Mac" });
  const renamePhone = screen.getByRole("button", { name: "Rename iPhone" });
  const removePhone = screen.getByRole("button", { name: "Remove iPhone" });

  expect(renameMac.querySelector(".sr-only")?.textContent?.trim()).toBe("Mac");
  expect(removeMac.querySelector(".sr-only")?.textContent?.trim()).toBe("Mac");
  expect(renamePhone.querySelector(".sr-only")?.textContent?.trim()).toBe("iPhone");
  expect(removePhone.querySelector(".sr-only")?.textContent?.trim()).toBe("iPhone");
});

it("warns upfront, signals unknown credential before refreshing, and queues the removal toast", async () => {
  const user = userEvent.setup();
  const order: string[] = [];
  const signalUnknownCredential = vi.fn(() => {
    order.push("signal");
    return Promise.resolve();
  });
  vi.stubGlobal("PublicKeyCredential", { signalUnknownCredential });
  toast.reloadWithToast.mockImplementation(() => {
    order.push("reload");
  });

  render(Passkeys, { initial: [key], accountName: "Off Roast 7KQ2" });

  await user.click(screen.getByRole("button", { name: "Remove Mac" }));
  expect(screen.getByText("Remove this passkey? This signs out your other devices.")).toBeTruthy();
  expect(auth.deletePasskey).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Yes, remove" }));
  expect(auth.deletePasskey).toHaveBeenCalledWith({ id: "k1" });
  expect(signalUnknownCredential).toHaveBeenCalledWith({ rpId: location.hostname, credentialId: "k1" });
  expect(toast.reloadWithToast).toHaveBeenCalledWith({
    message: 'Removed passkey "Mac"',
    description: "Your other devices were signed out.",
  });
  expect(toast.showToast).not.toHaveBeenCalled();
  expect(order).toEqual(["signal", "reload"]);
});

it("still refreshes with toast when signalUnknownCredential is unsupported or fails", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("PublicKeyCredential", {
    signalUnknownCredential: vi.fn(() => Promise.reject(new Error("unsupported"))),
  });

  render(Passkeys, { initial: [key], accountName: "Off Roast 7KQ2" });
  await user.click(screen.getByRole("button", { name: "Remove Mac" }));
  await user.click(screen.getByRole("button", { name: "Yes, remove" }));

  expect(toast.reloadWithToast).toHaveBeenCalledWith({
    message: 'Removed passkey "Mac"',
    description: "Your other devices were signed out.",
  });
});

it("shows inline validation error on blank rename and disables Save/Cancel while rename is in flight", async () => {
  const user = userEvent.setup();
  let finishRename!: (value: { data: { ok: boolean } }) => void;
  auth.renamePasskey.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRename = resolve;
      }),
  );

  const { container } = render(Passkeys, { initial: [key], accountName: "Off Roast 7KQ2" });

  await user.click(screen.getByRole("button", { name: "Rename Mac" }));
  const input = screen.getByLabelText("Passkey name") as HTMLInputElement;
  await user.clear(input);
  await user.type(input, "   ");
  await user.click(screen.getByRole("button", { name: "Save" }));

  const alert = container.querySelector("#rename-error")!;
  expect(alert.textContent).toBe("Enter a passkey name.");
  expect(alert.classList.contains("sr-only")).toBe(false);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(input.getAttribute("aria-describedby")).toBe("rename-error");
  expect(auth.renamePasskey).not.toHaveBeenCalled();

  await user.clear(input);
  await user.type(input, "Work Mac");
  expect(alert.textContent).toBe("");

  await user.click(screen.getByRole("button", { name: "Save" }));
  const savingBtn = screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement;
  const cancelBtn = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
  expect(savingBtn.disabled).toBe(true);
  expect(cancelBtn.disabled).toBe(true);
  expect(auth.renamePasskey).toHaveBeenCalledTimes(1);

  finishRename({ data: { ok: true } });
  expect(await screen.findByText("Work Mac", { selector: ".settings-row-title" })).toBeTruthy();
  expect(toast.showToast).toHaveBeenCalledWith('Renamed passkey to "Work Mac".');
});

it("asks about an unsaved rename before removing another passkey", async () => {
  const user = userEvent.setup();
  render(Passkeys, { initial: [key, { ...key, id: "k2", name: "Phone" }], accountName: "Off Roast 7KQ2" });

  await user.click(screen.getByRole("button", { name: "Rename Mac" }));
  await user.type(screen.getByLabelText("Passkey name"), " mini");
  await user.click(screen.getByRole("button", { name: "Remove Phone" }));
  expect(screen.queryByRole("button", { name: "Yes, remove" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Discard" }));
  expect(screen.queryByLabelText("Passkey name")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Yes, remove" }));
  expect(auth.deletePasskey).toHaveBeenCalledWith({ id: "k2" });
});

it("adds an Add a bag toast link after registering a passkey for a zero-bag account", async () => {
  const user = userEvent.setup();
  render(Passkeys, { initial: [], accountName: "Off Roast 7KQ2", isNew: true });

  await user.click(screen.getByRole("button", { name: "Add a passkey" }));
  expect(await screen.findByText("Off Roast 7KQ2")).toBeTruthy();
  expect(toast.showToast).toHaveBeenCalledWith('Added passkey "Mac".', {
    link: { label: "Add a bag", href: "/add" },
  });
});

it("omits the Add a bag toast link after registering a passkey when the account already has bags", async () => {
  const user = userEvent.setup();
  render(Passkeys, { initial: [], accountName: "Off Roast 7KQ2", isNew: false });

  await user.click(screen.getByRole("button", { name: "Add a passkey" }));
  expect(await screen.findByText("Off Roast 7KQ2")).toBeTruthy();
  expect(toast.showToast).toHaveBeenCalledWith('Added passkey "Mac".');
});

it("groups Yes, remove and Keep in a non-wrapping mobile row with role=group and cancels on Escape", async () => {
  const user = userEvent.setup();
  render(Passkeys, { initial: [key], accountName: "Off Roast 7KQ2" });

  expect(screen.queryByRole("group")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Remove Mac" }));

  const promptText = "Remove this passkey? This signs out your other devices.";
  const group = screen.getByRole("group", { name: promptText });
  const prompt = screen.getByText(promptText);
  const confirmBtn = screen.getByRole("button", { name: "Yes, remove" });
  const keepBtn = screen.getByRole("button", { name: "Keep" });
  const buttonGroup = confirmBtn.parentElement!;

  expect(group.getAttribute("aria-labelledby")).toBe(prompt.id);
  expect(prompt.id).not.toBe("");
  expect(group.className).toContain("max-sm:w-full");
  expect(group.className).toContain("max-sm:flex-col");
  expect(group.className).toContain("max-sm:items-stretch");
  expect(prompt.parentElement).toBe(group);
  expect(buttonGroup.tagName).toBe("SPAN");
  expect(buttonGroup.parentElement).toBe(group);
  expect(keepBtn.parentElement).toBe(buttonGroup);
  expect(buttonGroup.className).toContain("flex-nowrap");
  expect(confirmBtn.className).toContain("max-sm:flex-1");
  expect(keepBtn.className).toContain("max-sm:flex-1");

  confirmBtn.focus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("group", { name: promptText })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove Mac" }));
});
