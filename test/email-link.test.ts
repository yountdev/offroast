import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CODE_LENGTH,
  checkLoginToken,
  consumeLoginToken,
  issueLoginToken,
  newCode,
  pruneLoginTokens,
  redeemLoginCode,
} from "../src/lib/auth/email-link";
import { localD1 } from "./helpers/d1";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const T0 = Date.parse("2026-12-10T12:00:00Z");
const MIN = 60_000;

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => db().prepare("DELETE FROM login_tokens").run());

const OWNER = { email: "owner@example.com", purpose: "signin", inviteHash: null } as const;
const issue = async (browser = "browser-a", now = T0, codeTtl?: number) =>
  (await issueLoginToken(db(), OWNER, browser, now, codeTtl))!;

describe("email sign-in", () => {
  it("signs in when the link opens in the browser that asked", async () => {
    const { token } = await issue();
    expect(await checkLoginToken(db(), token, "browser-a", T0)).toBe("same-browser");
    expect(await consumeLoginToken(db(), token, "browser-a", T0)).toEqual(OWNER);
    expect(await consumeLoginToken(db(), token, "browser-a", T0)).toBeNull();
  });

  it("won't sign in another browser with the link alone", async () => {
    const { token } = await issue();
    expect(await checkLoginToken(db(), token, "browser-b", T0)).toBe("other-browser");
    expect(await checkLoginToken(db(), token, undefined, T0)).toBe("other-browser");
    expect(await consumeLoginToken(db(), token, "browser-b", T0)).toBeNull();
    expect(await consumeLoginToken(db(), token, undefined, T0)).toBeNull();
  });

  it("makes 8-character codes without look-alike characters", () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(new RegExp(`^[2-9A-HJKMNP-Z]{${CODE_LENGTH}}$`));
  });

  it("creates the code with the link and lets the asking browser sign in once", async () => {
    const { token, code } = await issue();
    expect(await redeemLoginCode(db(), code, "browser-b", T0)).toBe("expired");
    expect(
      await redeemLoginCode(db(), `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`, "browser-a", T0 + MIN),
    ).toEqual(OWNER);
    expect(await redeemLoginCode(db(), code, "browser-a", T0 + MIN)).toBe("expired");
    expect(await consumeLoginToken(db(), token, "browser-a", T0 + MIN)).toBeNull();
  });

  it("turns off older codes for the same browser only, keeping older links and other browsers valid", async () => {
    const first = await issue("browser-a", T0);
    const other = await issue("browser-b", T0 + 1000);
    const second = await issue("browser-a", T0 + 2000);

    // Exhaust the newest code; the first code must still stay dead.
    for (let i = 0; i < 5; i++) {
      expect(
        await redeemLoginCode(db(), "ZZZZZZZZ" === second.code ? "YYYYYYYY" : "ZZZZZZZZ", "browser-a", T0 + 3000),
      ).toBe("wrong");
    }
    expect(await redeemLoginCode(db(), second.code, "browser-a", T0 + 3000)).toBe("expired");
    expect(await redeemLoginCode(db(), first.code, "browser-a", T0 + 3000)).toBe("expired");

    // Older link from the same browser still works until it expires, and other browser's code still works.
    expect(await consumeLoginToken(db(), first.token, "browser-a", T0 + 3000)).toEqual(OWNER);
    expect(await redeemLoginCode(db(), other.code, "browser-b", T0 + 3000)).toEqual(OWNER);
  });

  it("locks the code after 5 wrong tries", async () => {
    const { code } = await issue();
    for (let i = 0; i < 5; i++)
      expect(await redeemLoginCode(db(), "ZZZZZZZZ" === code ? "YYYYYYYY" : "ZZZZZZZZ", "browser-a", T0)).toBe("wrong");
    expect(await redeemLoginCode(db(), code, "browser-a", T0)).toBe("expired");
  });

  it("expires sign-in codes after 15 minutes and confirm codes after 10", async () => {
    const signIn = await issue("browser-a", T0);
    expect(await redeemLoginCode(db(), signIn.code, "browser-a", T0 + 14 * MIN)).toEqual(OWNER);

    const late = await issue("browser-a", T0);
    expect(await redeemLoginCode(db(), late.code, "browser-a", T0 + 16 * MIN)).toBe("expired");

    const confirm = await issue("browser-b", T0, 10 * MIN);
    expect(await redeemLoginCode(db(), confirm.code, "browser-b", T0 + 11 * MIN)).toBe("expired");
  });
});

it("removes addresses that never finished signing up after a day", async () => {
  await issue("browser-a", T0 - 25 * 60 * MIN);
  await issue("browser-b", T0 - 23 * 60 * MIN);
  await pruneLoginTokens(db(), T0);
  expect(await db().prepare("SELECT count(*) AS n FROM login_tokens").first("n")).toBe(1);
});
