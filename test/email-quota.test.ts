import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { notifyPasskeyChange } from "../src/lib/auth/account";
import { emailSignIn, MailLimitError, sendMail } from "../src/lib/auth/email-link";
import {
  claimSignupEmail,
  countMemberEmail,
  saveEmailLimits,
  signupPause,
  uncountEmail,
  type EmailLimits,
} from "../src/lib/email-quota";
import { operatorEmail } from "../src/lib/email/messages";
import { LIMITS, pruneCounters, whenEmailWorks } from "../src/lib/limits";
import { resumesAt, resumesIn } from "../src/lib/resumes";
import { readEmailLimits } from "../workers/backup/email-limits";
import { localD1 } from "./helpers/d1";

const HOUR = 3_600_000;
const T0 = Date.now();
const at = (hours: number) => new Date(T0 + hours * HOUR).toISOString();
const ORIGIN = "https://coffee.example.com";
const rp = { origins: [ORIGIN], origin: ORIGIN, rpID: "coffee.example.com", local: false };
const OWNER = "owner@example.com";
const MEMBER = "second-member@example.com";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const send = vi.fn(async (_: { to: string }) => ({}));
const env = () => ({ DB: db(), EMAIL: { send } as unknown as SendEmail, MAIL_FROM: "coffee@example.com", ORIGIN });

beforeAll(async () => {
  d1 = await localD1();
  await db()
    .prepare("INSERT INTO users (email, webauthn_user_id, created_at, verified_at) VALUES (?, X'02', '', '')")
    .bind(MEMBER)
    .run();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  send.mockReset().mockResolvedValue({});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  await db().batch(
    [
      "DELETE FROM usage_counters",
      "DELETE FROM login_tokens",
      "DELETE FROM settings WHERE user_id = 0",
      "INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')",
    ].map((sql) => db().prepare(sql)),
  );
});
afterEach(() => vi.restoreAllMocks());

const report = (
  sent: number,
  {
    quota = 200,
    unit = "day",
    resets = 14,
    over = false,
  }: { quota?: number; unit?: "day" | "hour"; resets?: number; over?: boolean } = {},
): EmailLimits => ({
  quota: { value: quota, unit },
  usage: { sent, over_quota: over, resets_at: at(resets) },
});
const save = (limits: EmailLimits, now = T0) => saveEmailLimits(db(), limits, now);
const state = async () =>
  JSON.parse(
    (await db()
      .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'email_quota'")
      .first<string>("value"))!,
  );
const ask = (email: string, extra: { invite?: string; newAccounts?: boolean } = {}, now = T0) =>
  emailSignIn(env(), rp, { email, browser: "browser", via: "link", newAccounts: true, ...extra }, now);

test("sign-ups pause at 75% of the quota, until it resets", async () => {
  await save(report(149));
  expect(await signupPause(db(), T0)).toBeNull();
  await ask("a@example.com");
  expect(send).toHaveBeenCalledOnce();
  expect(await signupPause(db(), T0)).toEqual({ until: at(14) });
  await ask("b@example.com");
  expect(send).toHaveBeenCalledOnce();

  expect(await signupPause(db(), T0 + 14 * HOUR)).toBeNull();
  await ask("b@example.com", {}, T0 + 14 * HOUR);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await state()).toMatchObject({ sent: 1, resets_at: at(38), exact: 0 });
});

test("members still get email while sign-ups are paused", async () => {
  await save(report(150));
  await ask(OWNER);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: OWNER }));
  await whenEmailWorks(db(), T0);
  expect((await state()).sent).toBe(151);
});

test("the reserve follows the quota up and down", async () => {
  await save(report(150));
  expect(await signupPause(db(), T0)).not.toBeNull();
  await save(report(150, { quota: 1000 }));
  expect(await signupPause(db(), T0)).toBeNull();
  await save(report(749, { quota: 1000 }));
  expect(await signupPause(db(), T0)).toBeNull();
  await save(report(750, { quota: 1000 }));
  expect(await signupPause(db(), T0)).not.toBeNull();
  await save(report(750, { quota: 1001 }));
  // The reserve is never less than a quarter.
  expect(await signupPause(db(), T0)).not.toBeNull();
});

test("a rush of sign-ups at once can't pass the threshold", async () => {
  await save(report(140));
  await Promise.all(Array.from({ length: 30 }, (_, i) => ask(`rush${i}@example.com`)));
  expect(send).toHaveBeenCalledTimes(10);
  expect((await state()).sent).toBe(150);
});

test("without any check it assumes 200 a day from the first email", async () => {
  expect(await signupPause(db(), T0)).toBeNull();
  for (let i = 0; i < 150; i++) expect(await claimSignupEmail(db(), T0)).toBe(at(24));
  expect(await claimSignupEmail(db(), T0)).toBeNull();
  // The reset time is a guess, so nobody is told it.
  expect(await signupPause(db(), T0)).toEqual({ until: null });
  expect(await signupPause(db(), T0 + 24 * HOUR)).toBeNull();
});

test("answers that leave out the quota or usage keep the last known values", async () => {
  await save(report(10, { quota: 1000 }));
  await save({ quota: null, usage: null });
  expect(await state()).toMatchObject({ quota: 1000, sent: 10, resets_at: at(14), exact: 1 });
  await save({ quota: null, usage: { sent: 760, over_quota: false, resets_at: null } });
  expect(await signupPause(db(), T0)).toEqual({ until: at(14) });
});

test("an empty first answer falls back to 200", async () => {
  await save({ quota: null, usage: null });
  expect(await state()).toMatchObject({ quota: 200, unit: "day", sent: 0, resets_at: null });
  expect(await claimSignupEmail(db(), T0)).toBe(at(24));
});

test("a check that trails our own count doesn't lower it", async () => {
  await save(report(100));
  for (let i = 0; i < 5; i++) await countMemberEmail(db(), null, T0);
  await save(report(102));
  expect((await state()).sent).toBe(105);
  await save(report(120));
  expect((await state()).sent).toBe(120);
  // After a reset, Cloudflare's count is the only one that matters.
  await save(report(3, { resets: 38 }), T0 + 15 * HOUR);
  expect((await state()).sent).toBe(3);
});

test("an hourly quota starts an hour-long window", async () => {
  await save({ quota: { value: 100, unit: "hour" }, usage: null });
  expect(await claimSignupEmail(db(), T0)).toBe(at(1));
});

test("emails that fail to send are taken back", async () => {
  await save(report(10));
  send.mockRejectedValue(Object.assign(new Error("down"), { code: "E_INTERNAL_SERVER_ERROR" }));
  await ask("a@example.com");
  await ask(OWNER);
  expect((await state()).sent).toBe(10);
  // A window that has since ended is left alone.
  await uncountEmail(db(), at(-1));
  expect((await state()).sent).toBe(10);
});

test("a member's email goes out even when it can't be counted", async () => {
  const real = db();
  const DB = {
    prepare: (sql: string) => {
      if (sql.includes("email_quota")) throw new Error("no such function");
      return real.prepare(sql);
    },
  } as unknown as D1Database;
  await sendMail({ ...env(), DB }, OWNER, operatorEmail("Hi", "Hi"));
  expect(send).toHaveBeenCalledOnce();
});

const refuse = () =>
  send.mockRejectedValueOnce(Object.assign(new Error("over quota"), { code: "E_DAILY_LIMIT_EXCEEDED" }));

test("after Cloudflare refuses an email, sign-ups wait for the reset and members can retry in 30 minutes", async () => {
  await save(report(120));
  refuse();
  await ask(OWNER);
  await expect(whenEmailWorks(db(), T0 + HOUR / 4)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  await whenEmailWorks(db(), T0 + HOUR);
  expect(await signupPause(db(), T0 + HOUR)).toEqual({ until: at(14) });
  expect(await claimSignupEmail(db(), T0 + HOUR)).toBeNull();
  expect(await signupPause(db(), T0 + 14 * HOUR)).toBeNull();
});

test("a member's email that goes through ends the pause, even when checks fail", async () => {
  await save(report(120));
  refuse();
  await ask(MEMBER);
  await ask(MEMBER, {}, T0 + HOUR);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await signupPause(db(), T0 + HOUR)).toBeNull();
});

test("the owner's email going through doesn't end the pause, since it may not use the quota", async () => {
  await save(report(120));
  refuse();
  await ask(MEMBER);
  await ask(OWNER, {}, T0 + HOUR);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await signupPause(db(), T0 + HOUR)).not.toBeNull();
});

test.each([
  ["no checks at all", async () => {}],
  ["a check that found no room, then none", () => save(report(200, { over: true }))],
])("a stranger asking every 30 minutes can't keep members from trying again: %s", async (_, check) => {
  await check();
  refuse();
  await ask(MEMBER);
  // The form turns people away during the pause, so nothing is asked then.
  const tryAsking = async (email: string, now: number) => {
    if (
      await whenEmailWorks(db(), now).then(
        () => true,
        () => false,
      )
    )
      await ask(email, {}, now);
  };
  for (let hours = 0.5; hours < 4; hours += 0.5) {
    await tryAsking("stranger@example.com", T0 + hours * HOUR);
    await tryAsking(MEMBER, T0 + hours * HOUR + 60_000);
  }
  expect(send.mock.calls.filter(([mail]) => mail.to === MEMBER).length).toBeGreaterThan(1);
  expect((await state()).refused).toBe(0);
});

test("the pause ends at the reset if that comes first", async () => {
  await save(report(120, { resets: 0.25 }));
  refuse();
  await ask(MEMBER);
  await expect(whenEmailWorks(db(), T0 + 0.2 * HOUR)).rejects.toThrow();
  await whenEmailWorks(db(), T0 + 0.25 * HOUR);
});

test("a check that shows room ends the pause for everyone", async () => {
  await save(report(120));
  refuse();
  await ask(OWNER);
  await save(report(120, { over: true }));
  expect(await signupPause(db(), T0)).not.toBeNull();
  await save(report(120));
  expect(await signupPause(db(), T0)).toBeNull();
  await whenEmailWorks(db(), T0);
});

test("a guessed window's count isn't carried into Cloudflare's own", async () => {
  for (let i = 0; i < 150; i++) await claimSignupEmail(db(), T0);
  expect(await signupPause(db(), T0)).not.toBeNull();
  await save(report(3, { resets: 20 }));
  expect(await state()).toMatchObject({ sent: 3, resets_at: at(20), exact: 1 });
  expect(await signupPause(db(), T0)).toBeNull();
});

test("a guess that turns out to be Cloudflare's window keeps the higher count", async () => {
  for (let i = 0; i < 10; i++) await claimSignupEmail(db(), T0);
  await save(report(8, { resets: 24 + 1 / 60 }));
  expect((await state()).sent).toBe(10);
});

test("asking again and again counts the same for a member and a stranger", async () => {
  const counted = async (email: string) => {
    await db().batch(
      ["DELETE FROM login_tokens", "DELETE FROM usage_counters", "DELETE FROM settings WHERE key = 'email_quota'"].map(
        (sql) => db().prepare(sql),
      ),
    );
    await save(report(0));
    // Five a minute, the most one network can ask.
    for (let i = 0; i < 30; i++) await ask(email, {}, T0 + i * 12_000);
    expect(await signupPause(db(), T0)).toBeNull();
    return (await state()).sent;
  };
  expect([await counted(OWNER), await counted("stranger@example.com")]).toEqual([5, 5]);
});

test("the moment sign-ups pause doesn't show who has an account", async () => {
  for (const email of [OWNER, "stranger@example.com"]) {
    await db().prepare("DELETE FROM settings WHERE key = 'email_quota'").run();
    await save(report(149));
    await ask(email);
    expect(await signupPause(db(), T0)).toEqual({ until: at(14) });
  }
});

test("while checks show no room, asking for any address looks the same", async () => {
  await save(report(200, { over: true }));
  refuse();
  await ask(OWNER);
  for (const [hours, email] of [
    [0.6, OWNER],
    [1.2, "stranger@example.com"],
  ] as const) {
    const later = T0 + hours * HOUR;
    await whenEmailWorks(db(), later);
    if (email === OWNER) refuse();
    await ask(email, {}, later);
    await expect(whenEmailWorks(db(), later + HOUR / 4)).rejects.toThrow();
  }
});

test("an email over the hourly limit doesn't use up the quota", async () => {
  await save(report(10));
  await db()
    .prepare("INSERT INTO usage_counters (key, value) VALUES (?, ?)")
    .bind(`email:0:${new Date(T0).toISOString().slice(0, 13)}`, LIMITS.emailsPerHour)
    .run();
  await ask(OWNER);
  expect(send).not.toHaveBeenCalled();
  expect((await state()).sent).toBe(10);
});

describe("one person can't use up everyone's email", () => {
  const DAY = 24 * HOUR;
  const addMember = async (email: string, created: number) => {
    await db()
      .prepare("INSERT INTO users (email, webauthn_user_id, created_at, verified_at) VALUES (?, randomblob(16), ?, '')")
      .bind(email, new Date(created).toISOString())
      .run();
    return (await db().prepare("SELECT id FROM users WHERE email = ?").bind(email).first<number>("id"))!;
  };
  afterEach(() => db().prepare("DELETE FROM users WHERE email LIKE '%@burst.example'").run());
  const sentTo = (email: string) => send.mock.calls.filter(([mail]) => mail.to === email).length;

  test("after an account's first 3 sign-in emails of the day, the rest stay out of the reserve", async () => {
    await save(report(150));
    for (let i = 0; i < 5; i++) await ask(MEMBER);
    expect(sentTo(MEMBER)).toBe(3);
    expect((await state()).sent).toBe(153);
    for (let i = 0; i < 5; i++) await ask(OWNER);
    expect(sentTo(OWNER)).toBe(5);
  });

  test("many new accounts leave room for other new members, and the last tenth for older ones", async () => {
    const emails = Array.from({ length: 12 }, (_, i) => `m${i}@burst.example`);
    const ids = await Promise.all(emails.map((email) => addMember(email, T0 - DAY)));
    await addMember("new@burst.example", T0 - DAY);
    await save(report(150));
    for (let i = 0; i < 4; i++) await Promise.all(emails.map((email) => ask(email)));
    await Promise.all(ids.map((id) => notifyPasskeyChange(env(), id, "passkey_added")));
    expect((await state()).sent).toBe(162);
    await ask("new@burst.example");
    expect(sentTo("new@burst.example")).toBe(1);

    await addMember("late@burst.example", T0 - DAY);
    await save(report(180));
    await ask("late@burst.example");
    expect(sentTo("late@burst.example")).toBe(0);
    await ask(MEMBER);
    expect(sentTo(MEMBER)).toBe(1);
  });

  test("adding and removing a passkey over and over stops emailing after 10 a day", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: T0 });
    try {
      const id = await addMember("loop@burst.example", T0 - 31 * DAY);
      await save(report(0));
      for (let i = 0; i < 14; i++) await notifyPasskeyChange(env(), id, i % 2 ? "passkey_removed" : "passkey_added");
      expect(sentTo("loop@burst.example")).toBe(10);
      expect((await state()).sent).toBe(10);
      await pruneCounters(db(), T0);
      await notifyPasskeyChange(env(), id, "passkey_added");
      expect(sentTo("loop@burst.example")).toBe(10);
      vi.setSystemTime(T0 + DAY);
      await notifyPasskeyChange(env(), id, "passkey_added");
      expect(sentTo("loop@burst.example")).toBe(11);
    } finally {
      vi.useRealTimers();
    }
  });

  test("refused emails don't use up the hour for everyone else", async () => {
    await save(report(0, { quota: 10_000 }));
    const key = `email:0:${new Date(T0).toISOString().slice(0, 13)}`;
    await db().prepare("INSERT INTO usage_counters (key, value) VALUES (?, 195)").bind(key).run();
    for (let i = 0; i < 10; i++)
      await expect(sendMail(env(), MEMBER, operatorEmail("Hi", "Hi"), 0.75, T0)).rejects.toThrow(MailLimitError);
    expect((await state()).sent).toBe(0);
    await ask(MEMBER);
    expect(sentTo(MEMBER)).toBe(1);
  });

  test("D1 failures in beforeEmail propagate the D1 error instead of MailLimitError and log rollback failures", async () => {
    const error = console.error as unknown as ReturnType<typeof vi.spyOn>;
    await save(report(10));
    const real = db();
    const d1Err = new Error("D1_ERROR: database is locked");
    const rollbackErr = new Error("D1_ERROR: rollback failed");
    const DB = {
      prepare: (sql: string) => {
        if (sql.includes("usage_counters")) {
          return {
            bind: () => ({
              first: async () => {
                throw d1Err;
              },
            }),
          };
        }
        if (sql.includes("max(json_extract(value, '$.sent') - 1, 0)")) {
          return {
            bind: () => ({
              run: async () => {
                throw rollbackErr;
              },
            }),
          };
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;

    const thrown = await sendMail({ ...env(), DB }, MEMBER, operatorEmail("Hi", "Hi"), null, T0).catch((e) => e);
    expect(thrown).toBe(d1Err);
    expect(thrown).not.toBeInstanceOf(MailLimitError);
    expect(send).not.toHaveBeenCalled();
    expect(vi.mocked(error).mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "failed_to_uncount_email", errorMessage: rollbackErr.message }),
    );
  });

  test("post-delivery owner lookup and clearRefused D1 failures are logged without failing sendMail", async () => {
    const error = console.error as unknown as ReturnType<typeof vi.spyOn>;
    const real = db();

    const ownerErr = new Error("D1_ERROR: owner query failed");
    const ownerFailDb = {
      prepare: (sql: string) => {
        if (sql.includes("SELECT email FROM users WHERE id = ?")) {
          return {
            bind: () => ({
              first: async () => {
                throw ownerErr;
              },
            }),
          };
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;

    await expect(
      sendMail({ ...env(), DB: ownerFailDb }, MEMBER, operatorEmail("Hi", "Hi"), null, T0),
    ).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.mocked(error).mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        event: "failed_to_look_up_owner_email_after_delivery",
        errorMessage: ownerErr.message,
      }),
    );

    error.mockClear();
    const clearErr = new Error("D1_ERROR: clearRefused failed");
    const clearFailDb = {
      prepare: (sql: string) => {
        if (sql.includes("'$.refused', 0")) {
          return {
            run: async () => {
              throw clearErr;
            },
          };
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;

    await expect(
      sendMail({ ...env(), DB: clearFailDb }, MEMBER, operatorEmail("Hi", "Hi"), null, T0),
    ).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
    expect(vi.mocked(error).mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        event: "failed_to_clear_refused_email_state_after_delivery",
        errorMessage: clearErr.message,
      }),
    );
  });

  test("deliver logs pauseEmail D1 failures, still runs notifyOperatorOnce, and rethrows E_DAILY_LIMIT_EXCEEDED", async () => {
    const error = console.error as unknown as ReturnType<typeof vi.spyOn>;
    await save(report(10));
    const quotaErr = Object.assign(new Error("over quota"), { code: "E_DAILY_LIMIT_EXCEEDED" });
    const pauseErr = new Error("D1_ERROR: pause failed");
    send.mockRejectedValueOnce(quotaErr);

    const real = db();
    const DB = {
      prepare: (sql: string) => {
        if (sql.includes("'$.refused', 1")) {
          return {
            bind: () => ({
              first: async () => {
                throw pauseErr;
              },
            }),
          };
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const thrown = await sendMail(
      { ...env(), DB, BARK_URL: "https://api.day.app/test_bark_key" },
      MEMBER,
      operatorEmail("Hi", "Hi"),
      null,
      T0,
    ).catch((e) => e);

    expect(thrown).toBe(quotaErr);
    expect(vi.mocked(error).mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        event: "failed_to_pause_email",
        errorMessage: pauseErr.message,
      }),
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.day.app/push",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining("Daily email limit reached"),
      }),
    );
  });

  test("deliver logs uncountEmail D1 failures and rethrows the original send error", async () => {
    const error = console.error as unknown as ReturnType<typeof vi.spyOn>;
    await save(report(10));
    const sendErr = Object.assign(new Error("SMTP down"), { code: "E_INTERNAL_SERVER_ERROR" });
    const uncountErr = new Error("D1_ERROR: uncount failed");
    send.mockRejectedValueOnce(sendErr);

    const real = db();
    const DB = {
      prepare: (sql: string) => {
        if (sql.includes("max(json_extract(value, '$.sent') - 1, 0)")) {
          return {
            bind: () => ({
              run: async () => {
                throw uncountErr;
              },
            }),
          };
        }
        return real.prepare(sql);
      },
    } as unknown as D1Database;

    const thrown = await sendMail({ ...env(), DB }, MEMBER, operatorEmail("Hi", "Hi"), null, T0).catch((e) => e);

    expect(thrown).toBe(sendErr);
    expect(vi.mocked(error).mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        event: "failed_to_uncount_email",
        errorMessage: uncountErr.message,
      }),
    );
  });
});

test("reads the limits with the token in a header, and refuses bad answers", async () => {
  const answer = (body: object, status = 200) =>
    vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json(body, { status }));
  const config = { accountId: "acc", token: "secret" };
  const good = answer({
    success: true,
    result: {
      quota: { unit: "day", value: 200 },
      usage: { sent: 1, over_quota: false, resets_at: "2026-12-23T15:44:00Z" },
      recipient_mode: "arbitrary",
    },
  });
  expect(await readEmailLimits(config, good as typeof fetch)).toEqual({
    quota: { value: 200, unit: "day" },
    usage: { sent: 1, over_quota: false, resets_at: "2026-12-23T15:44:00Z" },
  });
  expect(good.mock.calls[0]![0]).toBe("https://api.cloudflare.com/client/v4/accounts/acc/email/sending/limits");
  expect(good.mock.calls[0]![1]!.headers).toEqual({ Authorization: "Bearer secret" });
  expect(good.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);

  expect(await readEmailLimits(config, answer({ result: { quota: null, usage: null } }) as typeof fetch)).toEqual({
    quota: null,
    usage: null,
  });
  expect(
    await readEmailLimits(
      config,
      answer({ result: { quota: { value: "lots" }, usage: { sent: -1 } } }) as typeof fetch,
    ),
  ).toEqual({ quota: null, usage: null });
  const cancel = vi.fn(async () => {});
  const forbidden = vi.fn(async () => {
    const res = new Response("forbidden", { status: 403 });
    vi.spyOn(res.body!, "cancel").mockImplementation(cancel);
    return res;
  });
  await expect(readEmailLimits(config, forbidden as typeof fetch)).rejects.toThrow("HTTP 403");
  expect(cancel).toHaveBeenCalledOnce();
  await expect(readEmailLimits(config, answer({ result: null }) as typeof fetch)).rejects.toThrow("no result");
});

test("the public Worker never sees the token", () => {
  expect(readFileSync("src/worker.ts", "utf8") + readFileSync("cloudflare.config.ts", "utf8")).not.toContain(
    "EMAIL_LIMITS_TOKEN",
  );
});

test("says when to come back", () => {
  const now = Date.parse("2026-12-23T01:30:00Z");
  expect(resumesIn("2026-12-23T15:44:00Z", now)).toBe("in about 15 hours");
  expect(resumesIn("2026-12-23T01:40:00Z", now)).toBe("in about an hour");
  expect(resumesAt("2026-12-23T15:43:20Z", now, "America/New_York")).toMatch(/^after 10:44\sAM tomorrow$/);
  expect(resumesAt("2026-12-23T15:43:20Z", now, "UTC")).toMatch(/^after 3:44\sPM today$/);
});
