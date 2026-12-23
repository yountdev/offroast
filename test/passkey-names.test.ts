import { afterEach, beforeEach, expect, test, vi } from "vitest";

const passkeyAccount = vi.hoisted(() => vi.fn());
vi.mock("astro:actions", () => ({ actions: { auth: { passkeyAccount } } }));

import { renameSavedPasskeys } from "../src/lib/passkey-names";

const FIRST = "2026-12-23T10:00:00.000Z";
const SECOND = "2026-12-23T11:00:00.000Z";
const signal = vi.fn(async (_: object) => {});
const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  signal.mockReset().mockResolvedValue(undefined);
  passkeyAccount.mockReset().mockResolvedValue({ data: { rpId: "coffee.example.com", userId: "QQ", name: "Off Roast 7KQ2" } });
  vi.stubGlobal("window", { PublicKeyCredential: { signalCurrentUserDetails: signal } });
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

test("sends the account's name once per sign-in", async () => {
  await renameSavedPasskeys(FIRST);
  await renameSavedPasskeys(FIRST);
  expect(signal.mock.calls).toEqual([[{ rpId: "coffee.example.com", userId: "QQ", name: "Off Roast 7KQ2", displayName: "Off Roast 7KQ2" }]]);

  passkeyAccount.mockResolvedValue({ data: { rpId: "coffee.example.com", userId: "Qg", name: "Off Roast M4TX" } });
  await renameSavedPasskeys(SECOND);
  expect(signal).toHaveBeenCalledTimes(2);
  expect(signal.mock.lastCall![0]).toMatchObject({ userId: "Qg", name: "Off Roast M4TX" });
});

test("keeps nothing about the account in the browser", async () => {
  await renameSavedPasskeys(FIRST);
  expect([...store.values()]).toEqual([FIRST]);
});

test.each([
  ["has no passkeys", {}],
  ["can't rename them", { PublicKeyCredential: {} }],
])("does nothing in a browser that %s", async (_, browser) => {
  vi.stubGlobal("window", browser);
  await expect(renameSavedPasskeys(FIRST)).resolves.toBeUndefined();
  expect(passkeyAccount).not.toHaveBeenCalled();
});

test("does nothing when signed out", async () => {
  await renameSavedPasskeys(undefined);
  expect(passkeyAccount).not.toHaveBeenCalled();
});

test.each([
  ["a refusal", () => signal.mockRejectedValue(new DOMException("no", "SecurityError"))],
  ["an error reply", () => passkeyAccount.mockResolvedValue({ error: { message: "down" } })],
  ["a failed request", () => passkeyAccount.mockRejectedValue(new TypeError("Failed to fetch"))],
])("%s never reaches the page, and waits for the next sign-in to try again", async (_, fail) => {
  fail();
  for (let page = 0; page < 3; page++) await expect(renameSavedPasskeys(FIRST)).resolves.toBeUndefined();
  expect(passkeyAccount).toHaveBeenCalledTimes(1);
  await renameSavedPasskeys(SECOND);
  expect(passkeyAccount).toHaveBeenCalledTimes(2);
});

test("a second page doesn't ask again while the first request is open", async () => {
  passkeyAccount.mockReturnValue(new Promise(() => {}));
  void renameSavedPasskeys(FIRST);
  await renameSavedPasskeys(FIRST);
  expect(passkeyAccount).toHaveBeenCalledTimes(1);
});

test("blocked storage never reaches the page", async () => {
  vi.stubGlobal("sessionStorage", { getItem: () => { throw new DOMException("blocked", "SecurityError"); } });
  await expect(renameSavedPasskeys(FIRST)).resolves.toBeUndefined();
});
