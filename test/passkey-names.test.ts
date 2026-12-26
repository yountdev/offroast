import { afterEach, beforeEach, expect, test, vi } from "vitest";

const passkeyAccount = vi.hoisted(() => vi.fn());
vi.mock("astro:actions", () => ({ actions: { auth: { passkeyAccount } } }));

import { forgetPasskeyRename, renameSavedPasskeys } from "../src/lib/passkey-names";

const FIRST = "2026-12-26T10:00:00.000Z";
const SECOND = "2026-12-26T11:00:00.000Z";
const MINE = { rpId: "coffee.example.com", userId: "QQ", name: "Off Roast 7KQ2", code: "mine" };
const THEIRS = { rpId: "coffee.example.com", userId: "Qg", name: "Off Roast M4TX", code: "theirs" };
const signal = vi.fn(async (_: object) => {});
const local = new Map<string, string>();
const held = new Set<string>();
const storage = (map: Map<string, string>) => ({
  getItem: (k: string) => map.get(k) ?? null,
  setItem: (k: string, v: string) => void map.set(k, v),
  removeItem: (k: string) => void map.delete(k),
});
let tab: Map<string, string>;
const newTab = () => vi.stubGlobal("sessionStorage", storage((tab = new Map())));

beforeEach(() => {
  local.clear();
  held.clear();
  newTab();
  signal.mockReset().mockResolvedValue(undefined);
  passkeyAccount.mockReset().mockResolvedValue({ data: MINE });
  vi.stubGlobal("window", { PublicKeyCredential: { signalCurrentUserDetails: signal } });
  vi.stubGlobal("localStorage", storage(local));
  vi.stubGlobal("navigator", {
    locks: {
      request: async (name: string, _: object, work: (lock: object | null) => unknown) => {
        if (held.has(name)) return work(null);
        held.add(name);
        try {
          return await work({});
        } finally {
          held.delete(name);
        }
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

test("sends the name once, however many tabs and sign-ins follow", async () => {
  await renameSavedPasskeys(FIRST, "mine");
  await renameSavedPasskeys(FIRST, "mine");
  newTab();
  await renameSavedPasskeys(FIRST, "mine");
  await renameSavedPasskeys(SECOND, "mine");
  expect(signal.mock.calls).toEqual([[{ rpId: "coffee.example.com", userId: "QQ", name: "Off Roast 7KQ2", displayName: "Off Roast 7KQ2" }]]);
  expect(passkeyAccount).toHaveBeenCalledTimes(1);
});

test("sends it once for each of two accounts, and again if the name changes", async () => {
  for (const [at, account] of [[FIRST, MINE], [SECOND, THEIRS], [FIRST, MINE], [SECOND, THEIRS]] as const) {
    newTab();
    passkeyAccount.mockResolvedValue({ data: account });
    await renameSavedPasskeys(at, account.code);
  }
  expect(signal.mock.calls.map(([d]) => (d as typeof MINE).userId)).toEqual(["QQ", "Qg"]);

  newTab();
  passkeyAccount.mockResolvedValue({ data: { ...MINE, name: "New", code: "renamed" } });
  await renameSavedPasskeys(FIRST, "renamed");
  expect(signal).toHaveBeenCalledTimes(3);
});

test("sends it once when several tabs open together", async () => {
  await Promise.all([1, 2, 3].map(() => {
    newTab();
    return renameSavedPasskeys(FIRST, "mine");
  }));
  expect(signal).toHaveBeenCalledTimes(1);
});

test("doesn't repeat what an open tab sent before this was kept for good", async () => {
  tab.set("passkeys-renamed", FIRST);
  await renameSavedPasskeys(FIRST, "mine");
  newTab();
  await renameSavedPasskeys(SECOND, "mine");
  expect(passkeyAccount).not.toHaveBeenCalled();
  expect(signal).not.toHaveBeenCalled();
});

test("an older sign-in's note doesn't count for a new one", async () => {
  tab.set("passkeys-renamed", FIRST);
  await renameSavedPasskeys(SECOND, "mine");
  expect(signal).toHaveBeenCalledTimes(1);
});

test("sends nothing if another account signed in after the page loaded", async () => {
  passkeyAccount.mockResolvedValue({ data: THEIRS });
  await renameSavedPasskeys(FIRST, "mine");
  expect(signal).not.toHaveBeenCalled();
  expect(local.size).toBe(0);
});

test("keeps only the code, and deleting the account removes it but not another account's", async () => {
  await renameSavedPasskeys(FIRST, "mine");
  local.set("offroast:passkeys-renamed:theirs", "1");
  expect([...local]).toEqual([["offroast:passkeys-renamed:mine", "1"], ["offroast:passkeys-renamed:theirs", "1"]]);
  vi.stubGlobal("document", { getElementById: () => ({ dataset: { passkeyRename: "mine" } }) });
  forgetPasskeyRename();
  expect([...local.keys()]).toEqual(["offroast:passkeys-renamed:theirs"]);
});

test.each([
  ["a browser without passkeys", FIRST, "mine", undefined],
  ["a browser that can't rename them", FIRST, "mine", {}],
  ["someone signed out", undefined, undefined, { signalCurrentUserDetails: signal }],
  ["an account with nothing to rename", FIRST, undefined, { signalCurrentUserDetails: signal }],
])("does nothing for %s", async (_, at, code, credential) => {
  vi.stubGlobal("window", { PublicKeyCredential: credential });
  await expect(renameSavedPasskeys(at, code)).resolves.toBeUndefined();
  expect(passkeyAccount).not.toHaveBeenCalled();
  expect(local.size + tab.size).toBe(0);
});

test.each([
  ["a refusal", () => signal.mockRejectedValueOnce(new DOMException("no", "SecurityError"))],
  ["an error reply", () => passkeyAccount.mockResolvedValueOnce({ error: { message: "down" } })],
  ["a failed request", () => passkeyAccount.mockRejectedValueOnce(new TypeError("Failed to fetch"))],
])("%s never reaches the page, and waits for the next tab or sign-in", async (_, fail) => {
  fail();
  for (let page = 0; page < 3; page++) await expect(renameSavedPasskeys(FIRST, "mine")).resolves.toBeUndefined();
  expect(passkeyAccount).toHaveBeenCalledTimes(1);
  await renameSavedPasskeys(SECOND, "mine");
  expect(passkeyAccount).toHaveBeenCalledTimes(2);
  expect(local.size).toBe(1);
});

test.each(["getItem", "setItem"] as const)("shows no notice when storage is blocked (%s)", async (method) => {
  vi.stubGlobal("localStorage", { ...storage(local), [method]: () => { throw new DOMException("blocked", "SecurityError"); } });
  await expect(renameSavedPasskeys(FIRST, "mine")).resolves.toBeUndefined();
  expect(signal).not.toHaveBeenCalled();
  expect(() => forgetPasskeyRename()).not.toThrow();
});
