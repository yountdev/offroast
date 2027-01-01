import { recordEvent } from "../src/lib/auth/events";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { networkOf, passesTurnstile, withinSignInLimit } from "../src/lib/auth/abuse";
import { sha256 } from "../src/lib/auth/crypto";
import {
  checkLoginToken,
  consumeLoginToken,
  emailSignIn,
  issueLoginToken,
  redeemLoginCode,
} from "../src/lib/auth/email-link";
import {
  authenticationOptions,
  deletePasskey,
  NAMED_SINCE,
  passkeyAccount,
  passkeyRenameCodeFromId,
  passkeyRenameQuery,
  registerPasskey,
  registrationOptions,
  renameCode,
  verifyPasskey,
} from "../src/lib/auth/passkeys";
import { createBearerSession, endOtherSessions, readBearerSession } from "../src/lib/auth/sessions";
import { signedInRecently } from "../src/lib/auth/step-up";
import { withFakeDate } from "./helpers/timing";
import { LIMITS, whenEmailWorks } from "../src/lib/limits";
import { emailPurpose, hashInvite, OWNER_ID, resolveUserForEmail, type VerifiedEmail } from "../src/lib/auth/users";
import { getSettings } from "../src/lib/db/stats";
import { loadQueue } from "../src/views/Queue";
import { loadStats } from "../src/views/Stats";
import { authenticator } from "./helpers/authenticator";
import { localD1 } from "./helpers/d1";
import { appConfig } from "./helpers/config";

const T0 = Date.parse("2026-12-10T12:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const ORIGIN = "https://coffee.example.com";
const rp = { origins: [ORIGIN], origin: ORIGIN, rpID: "coffee.example.com", local: false };
const NEW = "new@example.com";
const OWNER = "owner@example.com";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const send = vi.fn(async (_: { to: string; subject: string; text: string }) => ({}));
const env = () => ({
  DB: db(),
  EMAIL: { send } as unknown as SendEmail,
  MAIL_FROM: "coffee@example.com",
  ORIGIN: "https://coffee.example.com",
});

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  send.mockReset().mockResolvedValue({});
  await d1.reset();
});

const mode = (value: string) =>
  db()
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(value)
    .run();
const invite = async (code: string, uses = 1, expires: string | null = null) =>
  db()
    .prepare("INSERT INTO invites (code_hash, max_uses, expires_at, created_at) VALUES (?, ?, ?, '')")
    .bind(await hashInvite(code), uses, expires)
    .run();
const users = async () =>
  (await db().prepare("SELECT count(*) AS n FROM users WHERE id > 0").first<{ n: number }>())!.n;
const ask = (email: string, extra: { invite?: string; newAccounts?: boolean } = {}, now = T0) =>
  emailSignIn(env(), rp, { email, browser: "browser", via: "link", newAccounts: true, ...extra }, now);
const linkToken = () => decodeURIComponent(/#t=(\S+)/.exec(send.mock.calls.at(-1)![0].text)![1]);
const follow = async (now = T0) => (await consumeLoginToken(db(), linkToken(), "browser", now))!;

describe("who gets an email", () => {
  test("a known address, however it's typed, and at its own address", async () => {
    await ask("  Owner@Example.COM ");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toMatchObject({ to: OWNER, subject: "Sign in to Off Roast" });
    expect(send.mock.calls[0][0].text).toContain(`${ORIGIN}/login/email#t=`);
    expect((await resolveUserForEmail(db(), await follow()))?.id).toBe(OWNER_ID);
  });

  test.each(["closed", "invite"])("not a stranger while signup is %s", async (value) => {
    await mode(value);
    await ask(NEW);
    await ask(NEW, { invite: "WRONG" });
    expect(send).not.toHaveBeenCalled();
  });

  test("not the system account or something that isn't an address", async () => {
    await mode("open");
    for (const email of ["system", "", "a@b", "x@example.com\nBcc: y@example.com"]) await ask(email);
    expect(send).not.toHaveBeenCalled();
  });

  test("not a stranger who asks from the sign-in form, even while sign-ups are open", async () => {
    await mode("open");
    await ask(NEW, { newAccounts: false });
    expect(send).not.toHaveBeenCalled();
    await ask(OWNER, { newAccounts: false });
    expect(send).toHaveBeenCalledOnce();
  });

  test("a failed send is only logged, so it can't reveal an account", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValueOnce(Object.assign(new Error("550 <someone@example.com> refused"), { code: "E_X" }));
    await expect(ask(OWNER)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    const entry = JSON.parse(String(error.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(entry).toMatchObject({
      level: "error",
      event: "auth.signin_email_failed",
      worker: "offroast",
      errorCode: "E_X",
      errorMessage: "550 <[address]> refused",
    });
    error.mockRestore();
  });

  test("at most 5 an hour and 20 a day per address, without affecting anyone else", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await mode("open");
    for (let i = 0; i < 7; i++) await ask(OWNER);
    expect(send).toHaveBeenCalledTimes(5);
    await ask(NEW);
    expect(send).toHaveBeenCalledTimes(6);
    for (let hour = 1; hour < 6; hour++) for (let i = 0; i < 5; i++) await ask(OWNER, {}, T0 + hour * (HOUR + MIN));
    expect(send.mock.calls.filter(([m]) => m.to === OWNER)).toHaveLength(20);
    warn.mockRestore();
  });
});

describe("creating an account", () => {
  test("only when the link is used, with nothing of anyone else's", async () => {
    await mode("open");
    await ask("New@Example.com");
    expect(send.mock.calls[0][0]).toMatchObject({ to: NEW, subject: "Finish creating your Off Roast account" });
    expect(send.mock.calls[0][0].text).toContain(`${ORIGIN}/signup/email#t=`);
    expect(await users()).toBe(1);
    const id = (await resolveUserForEmail(db(), await follow(), "Europe/Paris"))!.id;
    expect(id).toBeGreaterThan(OWNER_ID);
    const row = await db()
      .prepare("SELECT time_zone, length(webauthn_user_id) AS n FROM users WHERE id = ?")
      .bind(id)
      .first();
    expect(row).toEqual({ time_zone: "Europe/Paris", n: 32 });
    expect((await getSettings(db(), id)).price_tracking).toBe(false);
    expect(await loadQueue(db(), id, "2026-12-10")).toMatchObject({ onHand: [], isNew: true });
    await expect(loadStats(db(), id, "2026-12-10")).resolves.toBeTruthy();

    await ask(NEW);
    expect(send.mock.calls.at(-1)![0].subject).toBe("Sign in to Off Roast");
    expect(send.mock.calls.at(-1)![0].text).toContain(`${ORIGIN}/login/email#t=`);
    expect((await resolveUserForEmail(db(), await follow()))?.id).toBe(id);
  });

  test("not if signup closed after the email went out", async () => {
    await mode("open");
    await ask(NEW);
    await mode("closed");
    expect(await resolveUserForEmail(db(), await follow())).toBeNull();
    expect(await users()).toBe(1);
  });

  test("a sign-in token can't create one", async () => {
    await mode("open");
    expect(await resolveUserForEmail(db(), { email: NEW, purpose: "signin", inviteHash: null })).toBeNull();
  });

  test("an invite is spent once, when the account is made", async () => {
    await mode("invite");
    await invite("ABCD-2345");
    await ask(NEW, { invite: "abcd2345" });
    await ask("second@example.com", { invite: "ABCD-2345" });
    expect(send).toHaveBeenCalledTimes(2);
    const inviteHash = await hashInvite("ABCD-2345");
    const signup = (email: string): VerifiedEmail => ({ email, purpose: "signup", inviteHash });
    const made = await Promise.all([
      resolveUserForEmail(db(), signup(NEW), undefined, T0),
      resolveUserForEmail(db(), signup("second@example.com"), undefined, T0),
    ]);
    expect(made.filter(Boolean)).toHaveLength(1);
    expect(await db().prepare("SELECT uses FROM invites").first("uses")).toBe(1);
    expect(await emailPurpose(db(), "third@example.com", "ABCD-2345", true, T0)).toBeNull();
  });

  test("not with an expired invite", async () => {
    await mode("invite");
    await invite("OLD1", 1, new Date(T0 - MIN).toISOString());
    expect(await emailPurpose(db(), NEW, "OLD1", true, T0)).toBeNull();
  });
});

test("a token made for something else never signs anyone in", async () => {
  const { token, code } = (await issueLoginToken(
    db(),
    { email: OWNER, purpose: "signin", inviteHash: null },
    "browser",
    T0,
  ))!;
  await db()
    .prepare("UPDATE login_tokens SET purpose = 'change_email' WHERE token_hash = ?")
    .bind(await sha256(token))
    .run();
  expect(await checkLoginToken(db(), token, "browser", T0)).toBe("expired");
  expect(await consumeLoginToken(db(), token, "browser", T0)).toBeNull();
  expect(await redeemLoginCode(db(), code, "browser", T0)).toBe("expired");
});

test("parallel guesses still lock a code after 5 tries", async () => {
  await issueLoginToken(db(), { email: OWNER, purpose: "signin", inviteHash: null }, "browser", T0);
  const results = await Promise.all(Array.from({ length: 12 }, () => redeemLoginCode(db(), "ZZZZZZZ", "browser", T0)));
  expect(results.filter((r) => r === "wrong")).toHaveLength(5);
});

describe("passkeys", () => {
  const addUser = async () => {
    await mode("open");
    return (await resolveUserForEmail(db(), { email: NEW, purpose: "signup", inviteHash: null }))!.id;
  };

  test("sign in only the user who added them", async () => {
    const other = await addUser();
    const mine = authenticator(rp.rpID, ORIGIN);
    const theirs = authenticator(rp.rpID, ORIGIN);
    const options = await registrationOptions(db(), OWNER_ID, rp);
    expect(options.user).toMatchObject({ id: Buffer.from("owner").toString("base64url") });
    expect(await registerPasskey(db(), rp, mine.register(options.challenge), "Mac", OWNER_ID)).toMatchObject({
      name: "Mac",
    });
    const second = await registrationOptions(db(), other, rp);
    expect(second.excludeCredentials).toEqual([]);
    expect(await registerPasskey(db(), rp, theirs.register(second.challenge), "Phone", other)).not.toBeNull();

    const signIn = async (key: typeof mine) =>
      verifyPasskey(db(), rp, key.signIn((await authenticationOptions(db(), rp)).challenge));
    expect(await signIn(mine)).toBe(OWNER_ID);
    expect(await signIn(theirs)).toBe(other);

    const read = (token: string) =>
      readBearerSession(db(), new Request(ORIGIN, { headers: { Authorization: `Bearer ${token}` } }));
    const [here, there] = await Promise.all([1, 2].map(() => createBearerSession(db(), OWNER_ID, "email", null)));
    const keep = (await read(here.token))!.idHash;
    expect(await deletePasskey(db(), other, mine.id, "")).toBeNull();
    expect(await deletePasskey(db(), OWNER_ID, "missing", keep)).toBeNull();
    expect(await read(there.token)).not.toBeNull();
    expect(await deletePasskey(db(), OWNER_ID, mine.id, keep)).toBe("Mac");
    expect(await read(there.token)).toBeNull();
    expect(await read(here.token)).not.toBeNull();
    expect(await signIn(mine)).toBeNull();
  });

  test("a registration started by one user can't be finished by another", async () => {
    const other = await addUser();
    const key = authenticator(rp.rpID, ORIGIN);
    const { challenge } = await registrationOptions(db(), OWNER_ID, rp);
    expect(await registerPasskey(db(), rp, key.register(challenge), "x", other)).toBeNull();
    expect(await registerPasskey(db(), rp, key.register(challenge), "x", OWNER_ID)).not.toBeNull();
    const again = await registrationOptions(db(), other, rp);
    expect(await registerPasskey(db(), rp, key.register(again.challenge), "stolen", other)).toBeNull();
    expect(await db().prepare("SELECT user_id FROM passkeys").first("user_id")).toBe(OWNER_ID);
  });

  test("are named after the account, never its email, and keep that name when the email changes", async () => {
    const other = await addUser();
    const before = await registrationOptions(db(), other, rp);
    expect(before.user.name).toMatch(/^Off Roast [2-9B-DF-HJKMNP-TV-Z]{4}$/);
    expect(before.user.displayName).toBe(before.user.name);
    expect(await passkeyAccount(db(), other)).toMatchObject({ userId: before.user.id, name: before.user.name });

    await db().prepare("UPDATE users SET email = 'moved@example.com' WHERE id = ?").bind(other).run();
    const after = await registrationOptions(db(), other, rp);
    expect(after.user).toEqual(before.user);
    expect(JSON.stringify(after)).not.toMatch(/moved|new@/);
    expect(await passkeyAccount(db(), other)).toMatchObject({ userId: before.user.id, name: before.user.name });
  });

  test("each account gets its own id and name to rename with", async () => {
    const mine = await passkeyAccount(db(), OWNER_ID);
    const theirs = await passkeyAccount(db(), await addUser());
    // The owner's first passkeys were made under this id, so renaming has to use it.
    expect(mine.userId).toBe(Buffer.from("owner").toString("base64url"));
    expect(theirs.userId).not.toBe(mine.userId);
    await expect(passkeyAccount(db(), 999)).rejects.toThrow("No such user");
  });

  test("only an account with a passkey from before permanent names is asked to rename", async () => {
    const other = await addUser();
    const add = async (user: number, at: string) => {
      const now = Date.parse(at);
      const { challenge } = await registrationOptions(db(), user, rp, now);
      expect(
        await registerPasskey(db(), rp, authenticator(rp.rpID, ORIGIN).register(challenge), "x", user, now),
      ).not.toBeNull();
    };
    const renameCodeFor = async (user: number) => {
      const row = await passkeyRenameQuery(db(), user).first<{ webauthn_user_id: ArrayBuffer }>();
      return passkeyRenameCodeFromId(row?.webauthn_user_id);
    };
    expect(await renameCodeFor(OWNER_ID)).toBeNull();
    await add(OWNER_ID, NAMED_SINCE);
    expect(await renameCodeFor(OWNER_ID)).toBeNull();
    await add(OWNER_ID, "2026-12-23T11:00:00.000Z");
    const { code, name, userId } = await passkeyAccount(db(), OWNER_ID);
    expect(await renameCodeFor(OWNER_ID)).toBe(code);
    expect(code).toMatch(/^[\w-]{16}$/);
    expect(code).not.toContain(userId);
    expect(code).not.toContain(name.slice(-4));
    expect(await renameCodeFor(other)).toBeNull();
    expect((await passkeyAccount(db(), other)).code).not.toBe(code);
  });

  test("the rename code depends on both the account and its name", async () => {
    const code = await renameCode("QQ", "Off Roast 7KQ2");
    expect(await renameCode("QQ", "Off Roast 7KQ2")).toBe(code);
    expect(await renameCode("Qg", "Off Roast 7KQ2")).not.toBe(code);
    expect(await renameCode("QQ", "Off Roast M4TX")).not.toBe(code);
  });

  test("a sign-in challenge works once", async () => {
    const key = authenticator(rp.rpID, ORIGIN);
    await registerPasskey(
      db(),
      rp,
      key.register((await registrationOptions(db(), OWNER_ID, rp)).challenge),
      "x",
      OWNER_ID,
    );
    const { challenge } = await authenticationOptions(db(), rp);
    expect(await verifyPasskey(db(), rp, key.signIn(challenge))).toBe(OWNER_ID);
    expect(await verifyPasskey(db(), rp, key.signIn(challenge))).toBeNull();
  });

  test("D1 errors during challenge consumption propagate instead of returning null", async () => {
    const key = authenticator(rp.rpID, ORIGIN);
    const regChallenge = (await registrationOptions(db(), OWNER_ID, rp)).challenge;
    const regResponse = key.register(regChallenge);
    const failingDb = {
      prepare: (sql: string) => {
        if (sql.includes("DELETE FROM auth_challenges")) {
          return {
            bind: () => ({
              run: async () => {
                throw new Error("D1_ERROR: database unavailable");
              },
            }),
          };
        }
        return db().prepare(sql);
      },
    } as unknown as D1Database;

    await expect(registerPasskey(failingDb, rp, regResponse, "Mac", OWNER_ID)).rejects.toThrow("D1_ERROR");

    expect(await registerPasskey(db(), rp, regResponse, "Mac", OWNER_ID)).not.toBeNull();
    const authChallenge = (await authenticationOptions(db(), rp)).challenge;
    await expect(verifyPasskey(failingDb, rp, key.signIn(authChallenge))).rejects.toThrow("D1_ERROR");
  });

  test("malformed clientDataJSON returns null without throwing", async () => {
    const key = authenticator(rp.rpID, ORIGIN);
    const regChallenge = (await registrationOptions(db(), OWNER_ID, rp)).challenge;
    const validReg = key.register(regChallenge);

    for (const bad of [
      "",
      "!!!not-base64!!!",
      Buffer.from("not json").toString("base64url"),
      Buffer.from("{}").toString("base64url"),
    ]) {
      const malformedReg = { ...validReg, response: { ...validReg.response, clientDataJSON: bad } };
      expect(await registerPasskey(db(), rp, malformedReg, "Mac", OWNER_ID)).toBeNull();
    }

    expect(await registerPasskey(db(), rp, validReg, "Mac", OWNER_ID)).not.toBeNull();
    const authChallenge = (await authenticationOptions(db(), rp)).challenge;
    const validAuth = key.signIn(authChallenge);
    for (const bad of [
      "",
      "!!!not-base64!!!",
      Buffer.from("not json").toString("base64url"),
      Buffer.from("{}").toString("base64url"),
    ]) {
      const malformedAuth = { ...validAuth, response: { ...validAuth.response, clientDataJSON: bad } };
      expect(await verifyPasskey(db(), rp, malformedAuth)).toBeNull();
    }
  });

  test("WebAuthn verification failures log a warning and return null", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const wrongOriginKey = authenticator(rp.rpID, "https://wrong.example.com");
      const regChallenge = (await registrationOptions(db(), OWNER_ID, rp)).challenge;
      expect(await registerPasskey(db(), rp, wrongOriginKey.register(regChallenge), "Mac", OWNER_ID)).toBeNull();
      expect(vi.mocked(warn).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
        expect.objectContaining({ event: "passkey_registration_verification_failed", errorName: expect.any(String) }),
      );

      warn.mockClear();
      const goodKey = authenticator(rp.rpID, ORIGIN);
      const goodReg = (await registrationOptions(db(), OWNER_ID, rp)).challenge;
      expect(await registerPasskey(db(), rp, goodKey.register(goodReg), "Mac", OWNER_ID)).not.toBeNull();

      const authChallenge = (await authenticationOptions(db(), rp)).challenge;
      const badAuth = goodKey.signIn(authChallenge);
      badAuth.response.signature = Buffer.from("invalid-signature").toString("base64url");
      expect(await verifyPasskey(db(), rp, badAuth)).toBeNull();
      expect(vi.mocked(warn).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
        expect.objectContaining({ event: "passkey_authentication_verification_failed", errorName: expect.any(String) }),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

test("signing out other devices leaves this one and other users alone", async () => {
  await mode("open");
  const other = (await resolveUserForEmail(db(), { email: NEW, purpose: "signup", inviteHash: null }))!.id;
  const read = (token: string) =>
    readBearerSession(db(), new Request(ORIGIN, { headers: { Authorization: `Bearer ${token}` } }));
  const [here, there, theirs] = await Promise.all(
    [OWNER_ID, OWNER_ID, other].map((id) => createBearerSession(db(), id, "email", null)),
  );
  await endOtherSessions(db(), OWNER_ID, (await read(here.token))!.idHash);
  expect(await read(here.token)).toMatchObject({ userId: OWNER_ID });
  expect(await read(there.token)).toBeNull();
  expect(await read(theirs.token)).toMatchObject({ userId: other });
});

test("only a recent sign-in counts for sensitive actions", () => {
  const session = {
    idHash: "",
    userId: 1,
    timeZone: "UTC",
    method: "email" as const,
    createdAt: new Date(T0).toISOString(),
    expiresAt: "",
  };
  expect(signedInRecently(session, T0 + 14 * MIN)).toBe(true);
  expect(signedInRecently(session, T0 + 16 * MIN)).toBe(false);
});

test("the network limit uses a hashed address", async () => {
  const limit = vi.fn(async (_: { key: string }) => ({ success: false }));
  const passkeys = vi.fn(async () => ({ success: true }));
  const verify = vi.fn(async () => ({ success: true }));
  const limiters = {
    EMAIL_LIMITER: { limit } as unknown as RateLimit,
    SIGN_IN_LIMITER: { limit: passkeys } as unknown as RateLimit,
    VERIFY_LIMITER: { limit: verify } as unknown as RateLimit,
  };
  const request = new Request(ORIGIN, { headers: { "cf-connecting-ip": "203.0.113.9" } });
  expect(await withinSignInLimit(limiters, request, "email")).toBe(false);
  expect(passkeys).not.toHaveBeenCalled();
  expect(await withinSignInLimit(limiters, request, "passkey")).toBe(true);
  expect(await withinSignInLimit(limiters, request, "verify")).toBe(true);
  expect(verify).toHaveBeenCalledOnce();
  expect(limit.mock.calls[0][0].key).toMatch(/^email:/);
  expect(limit.mock.calls[0][0].key).not.toContain("203.0.113.9");
});

describe("Turnstile", () => {
  const answer = (body: object) => vi.fn(async () => Response.json(body)) as unknown as typeof fetch;
  const good = { success: true, hostname: "coffee.example.com", action: "sign-in" };
  const local = { origins: ["http://localhost:4321"], local: true };
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  test("without a secret, only local development gets through", async () => {
    const fetcher = answer(good);
    expect(await passesTurnstile(undefined, undefined, local, fetcher)).toBe(true);
    expect(await passesTurnstile(undefined, "t", rp, fetcher)).toBe(false);
    expect(await passesTurnstile("", "t", rp, fetcher)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("TURNSTILE_SECRET_KEY"));
  });

  test("needs a token that passes", async () => {
    expect(await passesTurnstile("s", undefined, rp, answer(good))).toBe(false);
    expect(await passesTurnstile("s", "t", rp, answer(good))).toBe(true);
    expect(await passesTurnstile("s", "t", rp, answer({ ...good, success: false }))).toBe(false);
    expect(await passesTurnstile("s", "t", rp, (async () => Promise.reject(new Error("down"))) as typeof fetch)).toBe(
      false,
    );
  });

  test("refuses a token from another site or form", async () => {
    for (const wrong of [
      { hostname: "evil.example.com" },
      { hostname: undefined },
      { action: "comment" },
      { action: undefined },
    ]) {
      expect(await passesTurnstile("s", "t", rp, answer({ ...good, ...wrong }))).toBe(false);
    }
    const two = { ...rp, origins: ["https://other.example.com", ORIGIN] };
    expect(await passesTurnstile("s", "t", two, answer(good))).toBe(true);
  });

  test("logs HTTP status and skips JSON parsing on non-2xx responses", async () => {
    const json = vi.fn();
    const fetcher = vi.fn(async () => ({ ok: false, status: 502, json })) as unknown as typeof fetch;
    expect(await passesTurnstile("s", "t", rp, fetcher)).toBe(false);
    expect(json).not.toHaveBeenCalled();
    expect(vi.mocked(console.error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "turnstile_check_failed_http", status: 502 }),
    );
  });

  test("logs Turnstile error-codes with error for server/secret issues and warn for client token issues", async () => {
    expect(
      await passesTurnstile("s", "t", rp, answer({ success: false, "error-codes": ["invalid-input-secret"] })),
    ).toBe(false);
    expect(vi.mocked(console.error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "turnstile_check_failed", codes: ["invalid-input-secret"] }),
    );

    vi.mocked(console.error).mockClear();
    vi.mocked(console.warn).mockClear();

    expect(
      await passesTurnstile("s", "t", rp, answer({ success: false, "error-codes": ["timeout-or-duplicate"] })),
    ).toBe(false);
    expect(vi.mocked(console.warn).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "turnstile_token_rejected", codes: ["timeout-or-duplicate"] }),
    );
    expect(console.error).not.toHaveBeenCalled();
  });
});

test("IPv6 addresses are limited by network", () => {
  expect(networkOf("203.0.113.9")).toBe("203.0.113.9");
  expect(networkOf("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2");
  expect(networkOf("2001:0DB8:0001:0002::ffff")).toBe("2001:db8:1:2");
  expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0");
  expect(networkOf("::1")).toBe("0:0:0:0");
});

test("sign-up emails have no overall cap, and don't use up members' sign-in emails", async () => {
  await withFakeDate("2026-12-28T23:59:59.900Z", async () => {
    await mode("open");
    // One email short of the limit members share.
    await db()
      .prepare("INSERT OR REPLACE INTO usage_counters (key, value) VALUES (?, ?)")
      .bind(`email:0:${new Date().toISOString().slice(0, 13)}`, LIMITS.emailsPerHour - 1)
      .run();
    for (let i = 0; i < 25; i++) await ask(`s${i}@example.com`);
    expect(send).toHaveBeenCalledTimes(25);
    await ask(OWNER);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ to: OWNER }));
  });
});

test("a failed activity log doesn't fail the sign-in", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(recordEvent(db(), 999, "signin_email")).resolves.toBeUndefined();
  expect(error).toHaveBeenCalledOnce();
  error.mockRestore();
});

test("people are told when the day's emails have run out, whoever they are", async () => {
  await whenEmailWorks(db(), T0);
  send.mockRejectedValueOnce(Object.assign(new Error("over quota"), { code: "E_DAILY_LIMIT_EXCEEDED" }));
  await ask(OWNER);
  await expect(whenEmailWorks(db(), T0)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  await whenEmailWorks(db(), T0 + HOUR);
  await db().prepare("DELETE FROM settings WHERE key = 'email_paused_until'").run();

  send.mockRejectedValueOnce(Object.assign(new Error("bad address"), { code: "E_RECIPIENT_NOT_ALLOWED" }));
  await ask(OWNER);
  await whenEmailWorks(db(), T0);
});

test("sign-in and invite codes in links stay out of Worker logs", () => {
  expect(appConfig().observability?.redactQueryString).toBe(true);
});

test("counts refused passkeys and codes, but not successful sign-ins", async () => {
  const failures = async () =>
    (await db()
      .prepare("SELECT sum(value) AS n FROM settings WHERE user_id = 0 AND key LIKE 'failed_signins:%'")
      .first<number>("n")) ?? 0;
  expect(await redeemLoginCode(db(), "ZZZZZZZZ", "no-such-browser")).toBe("expired");
  expect(await failures()).toBe(1);
  const issued = await issueLoginToken(
    db(),
    { email: "counted@example.com", purpose: "signin", inviteHash: null },
    "counted",
  );
  expect(await redeemLoginCode(db(), "ZZZZZZZZ", "counted")).toBe("wrong");
  expect(await failures()).toBe(2);
  expect(await redeemLoginCode(db(), issued!.code, "counted")).toMatchObject({ email: "counted@example.com" });
  expect(await failures()).toBe(2);
  expect(await verifyPasskey(db(), rp, { id: "no-such-passkey" } as never)).toBeNull();
  expect(await failures()).toBe(3);
});
