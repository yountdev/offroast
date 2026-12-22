import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CODE_LENGTH,
  checkLoginToken,
  consumeLoginToken,
  issueLoginCode,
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
const issue = async (browser = "browser-a", now = T0) => (await issueLoginToken(db(), OWNER, browser, now))!;

describe("email sign-in", () => {
  it("signs in when the link opens in the browser that asked", async () => {
    const token = await issue();
    expect(await checkLoginToken(db(), token, "browser-a", T0)).toBe("same-browser");
    expect(await consumeLoginToken(db(), token, "browser-a", T0)).toEqual(OWNER);
    expect(await consumeLoginToken(db(), token, "browser-a", T0)).toBeNull();
  });

  it("won't sign in another browser with the link alone", async () => {
    const token = await issue();
    expect(await checkLoginToken(db(), token, "browser-b", T0)).toBe("other-browser");
    expect(await checkLoginToken(db(), token, undefined, T0)).toBe("other-browser");
    expect(await consumeLoginToken(db(), token, "browser-b", T0)).toBeNull();
    expect(await consumeLoginToken(db(), token, undefined, T0)).toBeNull();
  });

  it("makes 8-character codes without look-alike characters", () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(new RegExp(`^[2-9A-HJKMNP-Z]{${CODE_LENGTH}}$`));
  });

  it("lets the asking browser sign in with the code, once", async () => {
    const token = await issue();
    const code = (await issueLoginCode(db(), token, T0))!;
    expect(await redeemLoginCode(db(), code, "browser-b", T0)).toBe("expired");
    expect(await redeemLoginCode(db(), `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`, "browser-a", T0 + MIN)).toEqual(OWNER);
    expect(await redeemLoginCode(db(), code, "browser-a", T0 + MIN)).toBe("expired");
    expect(await consumeLoginToken(db(), token, "browser-a", T0 + MIN)).toBeNull();
  });

  it("only accepts the newest code for a link", async () => {
    const token = await issue();
    const first = (await issueLoginCode(db(), token, T0))!;
    const second = (await issueLoginCode(db(), token, T0))!;
    if (first !== second) expect(await redeemLoginCode(db(), first, "browser-a", T0)).toBe("wrong");
    expect(await redeemLoginCode(db(), second, "browser-a", T0)).toEqual(OWNER);
  });

  it("locks the link after 5 wrong codes", async () => {
    const token = await issue();
    const code = (await issueLoginCode(db(), token, T0))!;
    for (let i = 0; i < 5; i++) expect(await redeemLoginCode(db(), "ZZZZZZZZ" === code ? "YYYYYYYY" : "ZZZZZZZZ", "browser-a", T0)).toBe("wrong");
    expect(await redeemLoginCode(db(), code, "browser-a", T0)).toBe("expired");
    expect(await issueLoginCode(db(), token, T0)).toBeNull();
  });

  it("expires codes after 10 minutes and links after 15", async () => {
    const token = await issue();
    const code = (await issueLoginCode(db(), token, T0))!;
    expect(await redeemLoginCode(db(), code, "browser-a", T0 + 11 * MIN)).toBe("expired");
    const late = (await issueLoginCode(db(), token, T0 + 12 * MIN))!;
    expect(await redeemLoginCode(db(), late, "browser-a", T0 + 16 * MIN)).toBe("expired");
    expect(await issueLoginCode(db(), token, T0 + 16 * MIN)).toBeNull();
  });
});

it("removes addresses that never finished signing up after a day", async () => {
  await issue("browser-a", T0 - 25 * 60 * MIN);
  await issue("browser-b", T0 - 23 * 60 * MIN);
  await pruneLoginTokens(db(), T0);
  expect(await db().prepare("SELECT count(*) AS n FROM login_tokens").first("n")).toBe(1);
});
