import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { definitions } from "../src/actions/definitions";
import {
  accountEmail,
  accountOverview,
  addPasskey,
  confirmEmailChange,
  GRACE_DAYS,
  keepAccount,
  notifyPasskeyChange,
  PASSKEY_SAVE_ERROR,
  prunePurgeList,
  purgeAccounts,
  requestEmailChange,
  scheduleDeletion,
  setTimeZone,
} from "../src/lib/auth/account";
import { issueLoginToken, consumeLoginToken } from "../src/lib/auth/email-link";
import { recordEvent } from "../src/lib/auth/events";
import { registrationOptions } from "../src/lib/auth/passkeys";
import { PURGED_PREFIX, purgedKey } from "../src/lib/auth/purged";
import {
  createBearerSession,
  endUserSession,
  pruneSessions,
  readBearerSession,
  type Session,
} from "../src/lib/auth/sessions";
import { findUserByEmail, OWNER_ID } from "../src/lib/auth/users";
import { createConcurrencyBarrier } from "./helpers/timing";
import { API_PREFIX, handleApi, type ApiEnv } from "../src/lib/api/v1";
import { dataContext } from "../src/lib/data-context";
import { deleteBag } from "../src/lib/db/trash";
import { deviceName } from "../src/lib/device-name";
import { storeBagImageBytes } from "../src/lib/scrape-image";
import { authenticator } from "./helpers/authenticator";
import { localD1 } from "./helpers/d1";

const T0 = Date.parse("2026-12-10T12:00:00Z");
const DAY = 86_400_000;
const OTHER = 2;
const OWNER_EMAIL = "owner@example.com";
let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;

interface Mail {
  to: string;
  subject: string;
  text: string;
}
let sent: Mail[] = [];
let env: ApiEnv;

beforeAll(async () => {
  d1 = await localD1();
  env = {
    DB: d1.db,
    BACKUPS: d1.bucket,
    MAIL_FROM: "coffee@example.com",
    ORIGIN: "https://coffee.example.com",
    RP_ID: "coffee.example.com",
    EMAIL: { send: async (mail: Mail) => void sent.push(mail) },
    SIGN_IN_LIMITER: { limit: async () => ({ success: true }) },
    EMAIL_LIMITER: { limit: async () => ({ success: true }) },
    VERIFY_LIMITER: { limit: async () => ({ success: true }) },
  } as unknown as ApiEnv;
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  sent = [];
  await d1.reset();
  await db()
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'b@example.com', X'02', '', '')",
    )
    .bind(OTHER)
    .run();
});

async function signIn(userId: number, label = "iPhone", now = T0) {
  const { token } = await createBearerSession(db(), userId, "email", label, now);
  const request = new Request("https://coffee.example.com/", { headers: { Authorization: `Bearer ${token}` } });
  return { token, session: (await readBearerSession(db(), request, now)) as Session };
}
const codeIn = (mail: Mail) => /\n([2-9A-Z]{8})\n/.exec(mail.text)![1];
const count = (sql: string, ...binds: unknown[]) =>
  db()
    .prepare(sql)
    .bind(...binds)
    .first<number>("n");

test("changing email needs the code from the new address, then signs out other devices", async () => {
  const { session } = await signIn(OWNER_ID);
  const other = await signIn(OWNER_ID, "iPad");
  await (await requestEmailChange(env, session, " New@Example.com ", T0))();
  expect(sent.map((m) => m.to)).toEqual(["new@example.com"]);
  const code = codeIn(sent[0]);

  await expect(confirmEmailChange(env, session, "WRONGWRO", T0)).rejects.toThrow("didn't match");
  await expect(confirmEmailChange(env, other.session, code, T0)).rejects.toThrow("expired");
  await expect(confirmEmailChange(env, (await signIn(OTHER)).session, code, T0)).rejects.toThrow("expired");

  const { email, notices } = await confirmEmailChange(env, session, code, T0);
  expect(email).toBe("new@example.com");
  await notices();
  expect(
    sent
      .slice(1)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["new@example.com", OWNER_EMAIL].sort());
  expect(sent.slice(1).find((m) => m.to === OWNER_EMAIL)!.text).not.toContain("new@example.com");
  expect(sent.slice(1).find((m) => m.to === OWNER_EMAIL)!.text).toContain("sign in with a passkey");
  expect((await findUserByEmail(db(), "new@example.com"))?.id).toBe(OWNER_ID);
  expect(await findUserByEmail(db(), OWNER_EMAIL)).toBeNull();
  const { devices, activity } = await accountOverview(db(), session, T0);
  expect(devices).toMatchObject([{ label: "iPhone", current: true }]);
  expect(activity[0].kind).toBe("email_changed");
  await expect(confirmEmailChange(env, session, code, T0)).rejects.toThrow("expired");
});

test("an email change code never signs anyone in, and stops after 5 wrong tries", async () => {
  const { session } = await signIn(OWNER_ID);
  await (await requestEmailChange(env, session, "new@example.com", T0))();
  const row = await db().prepare("SELECT purpose, browser_hash FROM login_tokens").first();
  expect(row).toEqual({ purpose: "change_email", browser_hash: session.idHash });
  for (let i = 0; i < 5; i++)
    await expect(confirmEmailChange(env, session, "WRONGWRO", T0)).rejects.toThrow("didn't match");
  await expect(confirmEmailChange(env, session, codeIn(sent[0]), T0)).rejects.toThrow("too many tries");
});

test("asking for an address that has an account looks the same but sends nothing", async () => {
  const { session } = await signIn(OWNER_ID);
  await (await requestEmailChange(env, session, "b@example.com", T0))();
  expect(sent).toEqual([]);
  await expect(requestEmailChange(env, session, OWNER_EMAIL, T0)).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(requestEmailChange(env, session, "nope", T0)).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

test("codes for a new address are limited per account, and more so for a new one", async () => {
  const ask = async (userId: number) => {
    const { session } = await signIn(userId);
    let codes = 0;
    try {
      for (; codes < 20; codes++) await (await requestEmailChange(env, session, `a${userId}${codes}@else.com`, T0))();
    } catch (err) {
      expect(err).toMatchObject({ code: "TOO_MANY_REQUESTS" });
    }
    return codes;
  };
  expect(await ask(OTHER)).toBe(5);
  await db().prepare("DELETE FROM login_tokens").run();
  await db()
    .prepare("UPDATE users SET created_at = ? WHERE id = ?")
    .bind(new Date(T0 - DAY).toISOString(), OTHER)
    .run();
  expect(await ask(OTHER)).toBe(3);
  expect(sent).toHaveLength(8);
});

test("codes for a new address wait once only the members' share of email is left", async () => {
  const quota = { quota: 200, unit: "day", sent: 150, resets_at: new Date(T0 + DAY / 2).toISOString(), exact: 1 };
  await db()
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (0, 'email_quota', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(JSON.stringify(quota))
    .run();
  const { session } = await signIn(OTHER);
  for (const email of ["new@example.com", OWNER_EMAIL])
    await expect(requestEmailChange(env, session, email, T0)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  await (await requestEmailChange(env, (await signIn(OWNER_ID)).session, "new@example.com", T0))();
  expect(sent.map((m) => m.to)).toEqual(["new@example.com"]);
  await db().prepare("DELETE FROM settings WHERE user_id = 0 AND key = 'email_quota'").run();
});

test("warnings about a new email or a deletion get through after a run of passkey notices", async () => {
  const { session } = await signIn(OTHER);
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  await (await requestEmailChange(env, session, "thief@example.com", T0))();
  const code = codeIn(sent[0]);
  for (let i = 0; i < 12; i++) await notifyPasskeyChange(env, OTHER, "passkey_added");
  const now = Date.now();
  const quota = { quota: 200, unit: "day", sent: 190, resets_at: new Date(now + DAY / 2).toISOString(), exact: 1 };
  await db()
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (0, 'email_quota', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(JSON.stringify(quota))
    .run();
  sent = [];
  await (await confirmEmailChange(env, session, code, T0)).notices();
  expect(sent.map((m) => m.to)).toEqual(["b@example.com"]);
  await db().prepare("DELETE FROM settings WHERE user_id = 0 AND key = 'email_quota'").run();
  await (await requestEmailChange(env, session, "again@example.com", T0 + 1000))();
  const second = await confirmEmailChange(env, session, codeIn(sent[1]), T0 + 1000);
  await db()
    .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (0, 'email_quota', ?)")
    .bind(JSON.stringify(quota))
    .run();
  sent = [];
  await second.notices();
  expect(sent).toHaveLength(0);
  await (await scheduleDeletion(env, session, "again@example.com")).notice();
  expect(sent.map((m) => m.to)).toEqual(["again@example.com"]);
  await db().batch(
    ["DELETE FROM settings WHERE user_id = 0 AND key = 'email_quota'", "DELETE FROM usage_counters"].map((sql) =>
      db().prepare(sql),
    ),
  );
  quiet.mockRestore();
});

test("a failed send gives the same answer as a sent one", async () => {
  const { session } = await signIn(OWNER_ID);
  const failing = {
    ...env,
    EMAIL: {
      send: async () => {
        throw new Error("down");
      },
    },
  } as unknown as ApiEnv;
  await expect((await requestEmailChange(failing, session, "new@example.com", T0))()).resolves.toBeUndefined();
});

test("an address taken after the code was sent can't be claimed twice and leaves other sessions intact", async () => {
  const { session } = await signIn(OWNER_ID);
  const other = await signIn(OWNER_ID, "iPad");
  await db()
    .prepare(
      "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, '', '')",
    )
    .bind("dev-other", other.session.idHash)
    .run();
  await (await requestEmailChange(env, session, "new@example.com", T0))();
  await db().prepare("UPDATE users SET email = 'new@example.com' WHERE id = ?").bind(OTHER).run();
  await expect(confirmEmailChange(env, session, codeIn(sent[0]), T0)).rejects.toThrow("expired");
  await db().prepare("UPDATE users SET email = 'released@example.com' WHERE id = ?").bind(OTHER).run();
  await expect(confirmEmailChange(env, session, codeIn(sent[0]), T0 + 1000)).rejects.toThrow("expired");
  expect((await findUserByEmail(db(), OWNER_EMAIL))?.id).toBe(OWNER_ID);
  expect(await count("SELECT count(*) AS n FROM sessions WHERE id_hash = ?", other.session.idHash)).toBe(1);
  expect(await count("SELECT count(*) AS n FROM devices WHERE token = 'dev-other'")).toBe(1);
  expect(await count("SELECT count(*) AS n FROM security_events WHERE kind = 'email_changed'")).toBe(0);
});

test("confirmEmailChange rolls back users, login_tokens, devices, and sessions if db.batch fails", async () => {
  const { session } = await signIn(OWNER_ID);
  const other = await signIn(OWNER_ID, "iPad");
  await db()
    .prepare(
      "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, '', '')",
    )
    .bind("dev-other", other.session.idHash)
    .run();
  await (await requestEmailChange(env, session, "new@example.com", T0))();
  const code = codeIn(sent[0]);

  await db()
    .prepare(
      `CREATE TRIGGER fail_email_change_batch
         BEFORE UPDATE OF used_at ON login_tokens
         BEGIN SELECT RAISE(ABORT, 'simulated batch failure'); END`,
    )
    .run();
  try {
    await expect(confirmEmailChange(env, session, code, T0)).rejects.toThrow("simulated batch failure");
  } finally {
    await db().prepare("DROP TRIGGER IF EXISTS fail_email_change_batch").run();
  }

  expect((await findUserByEmail(db(), OWNER_EMAIL))?.id).toBe(OWNER_ID);
  expect(await findUserByEmail(db(), "new@example.com")).toBeNull();
  expect(await count("SELECT count(*) AS n FROM login_tokens WHERE purpose = 'change_email' AND used_at IS NULL")).toBe(
    1,
  );
  expect(await count("SELECT count(*) AS n FROM sessions WHERE id_hash = ?", other.session.idHash)).toBe(1);
  expect(await count("SELECT count(*) AS n FROM devices WHERE token = 'dev-other'")).toBe(1);
  expect(await count("SELECT count(*) AS n FROM security_events WHERE kind = 'email_changed'")).toBe(0);
});

test("a replayed or concurrently used email change code leaves other sessions and devices intact", async () => {
  const { session } = await signIn(OWNER_ID);
  const other = await signIn(OWNER_ID, "iPad");
  await db()
    .prepare(
      "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, '', '')",
    )
    .bind("dev-other", other.session.idHash)
    .run();
  await (await requestEmailChange(env, session, "new@example.com", T0))();
  const code = codeIn(sent[0]);

  // Simulate another request marking the token used right before db.batch() executes.
  const racingDb = new Proxy(db(), {
    get(target, prop) {
      if (prop === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          await target
            .prepare("UPDATE login_tokens SET used_at = ? WHERE purpose = 'change_email'")
            .bind(new Date(T0).toISOString())
            .run();
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  await expect(confirmEmailChange({ ...env, DB: racingDb }, session, code, T0)).rejects.toThrow("expired");
  expect((await findUserByEmail(db(), OWNER_EMAIL))?.id).toBe(OWNER_ID);
  expect(await findUserByEmail(db(), "new@example.com")).toBeNull();
  expect(await count("SELECT count(*) AS n FROM sessions WHERE id_hash = ?", other.session.idHash)).toBe(1);
  expect(await count("SELECT count(*) AS n FROM devices WHERE token = 'dev-other'")).toBe(1);
  expect(await count("SELECT count(*) AS n FROM security_events WHERE kind = 'email_changed'")).toBe(0);

  // A subsequent replay also fails without touching sessions or devices.
  await expect(confirmEmailChange(env, session, code, T0)).rejects.toThrow("expired");
  expect(await count("SELECT count(*) AS n FROM sessions WHERE id_hash = ?", other.session.idHash)).toBe(1);
  expect(await count("SELECT count(*) AS n FROM devices WHERE token = 'dev-other'")).toBe(1);
});

test("confirmEmailChange still returns email and notices when recordEvent fails", async () => {
  const { session } = await signIn(OWNER_ID);
  const other = await signIn(OWNER_ID, "iPad");
  await (await requestEmailChange(env, session, "new@example.com", T0))();
  const code = codeIn(sent[0]);
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});

  await db()
    .prepare(
      `CREATE TRIGGER fail_security_event
         BEFORE INSERT ON security_events
         BEGIN SELECT RAISE(ABORT, 'event log unavailable'); END`,
    )
    .run();
  try {
    const { email, notices } = await confirmEmailChange(env, session, code, T0);
    expect(email).toBe("new@example.com");
    await notices();
  } finally {
    await db().prepare("DROP TRIGGER IF EXISTS fail_security_event").run();
    quiet.mockRestore();
  }

  expect((await findUserByEmail(db(), "new@example.com"))?.id).toBe(OWNER_ID);
  expect(await count("SELECT count(*) AS n FROM sessions WHERE id_hash = ?", other.session.idHash)).toBe(0);
  expect(
    sent
      .slice(1)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["new@example.com", OWNER_EMAIL].sort());
});

test("a link sent to the old address stops working after a change", async () => {
  const { session } = await signIn(OWNER_ID);
  const link = (await issueLoginToken(
    db(),
    { email: OWNER_EMAIL, purpose: "signin", inviteHash: null },
    "browser",
    T0,
  ))!.token;
  await (await requestEmailChange(env, session, "new@example.com", T0))();
  await confirmEmailChange(env, session, codeIn(sent[0]), T0);
  const verified = await consumeLoginToken(db(), link, "browser", T0);
  expect(verified && (await findUserByEmail(db(), verified.email))).toBeNull();
});

test("devices are listed and ended only by their owner", async () => {
  const mine = await signIn(OWNER_ID, "Chrome on Mac");
  const theirs = await signIn(OTHER, "Theirs");
  const phone = await signIn(OWNER_ID, "iPhone");
  await signIn(OWNER_ID, "Expired", T0 - 100 * DAY);
  const { devices } = await accountOverview(db(), mine.session, T0);
  expect(devices.map((d) => [d.label, d.current])).toEqual([
    ["Chrome on Mac", true],
    ["iPhone", false],
  ]);
  expect(devices[0].lastUsedAt).toBe(new Date(T0).toISOString());
  expect(await endUserSession(db(), OWNER_ID, theirs.session.idHash)).toBe(false);
  expect(await endUserSession(db(), OWNER_ID, phone.session.idHash)).toBe(true);
  await pruneSessions(db(), T0);
  expect(await count("SELECT count(*) AS n FROM sessions")).toBe(2);
});

test("accountEmail returns the user's email and throws when no user row exists", async () => {
  expect(await accountEmail(db(), OWNER_ID)).toBe(OWNER_EMAIL);
  expect(await accountEmail(db(), OTHER)).toBe("b@example.com");
  await expect(accountEmail(db(), 999_999)).rejects.toThrow("No such user");
});

test("time zones are checked", async () => {
  expect(await setTimeZone(db(), OWNER_ID, "Asia/Tokyo")).toBe("Asia/Tokyo");
  await expect(setTimeZone(db(), OWNER_ID, "Mars/Olympus")).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

async function fill(userId: number) {
  const ctx = { ...dataContext({ DB: d1.db, BACKUPS: d1.bucket }, userId), today: () => "2026-12-10" };
  const make = (name: string) =>
    definitions.bags.create.handler(
      definitions.bags.create.input.parse({
        name,
        roaster: "Sey",
        origin: "Peru",
        tasting_notes: ["Plum"],
        roast_date: "2026-11-01",
        order: {
          kind: "new",
          seller: "Sey",
          subscription_id: null,
          ordered_on: "2026-11-01",
          shipping_cents: 0,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: 2000,
        },
      }),
      ctx,
    );
  const [bag, gone] = [await make("Kept"), await make("Gone")];
  for (const { id } of [bag, gone]) {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, id, 0xff, 0xd9]);
    expect(await storeBagImageBytes(d1.bucket, db(), userId, id, bytes.buffer, "image/jpeg", null)).toMatchObject({
      ok: true,
    });
  }
  await definitions.bags.freeze.handler({ id: bag.id, today: "2026-11-05" }, ctx);
  for (const { id } of [bag, gone]) await definitions.notes.add.handler({ bag_id: id, body: "Juicy" }, ctx);
  await deleteBag(db(), userId, gone.id);
  await definitions.settings.update.handler({ weekly_grams: 300 } as never, ctx);
  await recordEvent(db(), userId, "signin_email");
}

const TABLES = [
  "bags",
  "deleted_bags",
  "deleted_notes",
  "bag_tags",
  "freezes",
  "bag_notes",
  "orders",
  "sellers",
  "tags",
  "roasters",
  "origins",
  "settings",
  "tombstones",
  "sessions",
  "security_events",
];
const rowsOf = async (userId: number) =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (t) => [t, await count(`SELECT count(*) AS n FROM ${t} WHERE user_id = ?`, userId)]),
    ),
  );
const photosOf = async (userId: number) => (await d1.bucket.list({ prefix: `users/${userId}/` })).objects.length;

test("a deleted account is purged after the grace period, and nobody else's data is touched", async () => {
  await fill(OWNER_ID);
  await fill(OTHER);
  await signIn(OWNER_ID);
  const { session } = await signIn(OTHER);
  await db().prepare("UPDATE bags SET image_key = 'images/bags/old.jpg' WHERE user_id = ?").bind(OTHER).run();
  await d1.bucket.put("images/bags/old.jpg", "x");
  const [ownerRows, ownerPhotos] = [await rowsOf(OWNER_ID), await photosOf(OWNER_ID)];

  await expect(scheduleDeletion(env, session, OWNER_EMAIL, T0)).rejects.toThrow("doesn't match");
  const { notice } = await scheduleDeletion(env, session, "B@example.com", T0);
  await notice();
  expect(sent).toMatchObject([{ to: "b@example.com" }]);
  expect(sent[0]!.text).toContain("deleted on December 17, 2026.");
  expect(sent[0]!.text).toContain("https://coffee.example.com/login");
  expect(await count("SELECT count(*) AS n FROM sessions WHERE user_id = ?", OTHER)).toBe(0);

  expect(await purgeAccounts(db(), d1.bucket, T0 + GRACE_DAYS * DAY - 1)).toBe(0);
  expect(await purgeAccounts(db(), d1.bucket, T0 + GRACE_DAYS * DAY)).toBe(1);
  expect(Object.values(await rowsOf(OTHER)).every((n) => n === 0)).toBe(true);
  expect(await photosOf(OTHER)).toBe(0);
  expect(await d1.bucket.head("images/bags/old.jpg")).toBeNull();
  expect(await findUserByEmail(db(), "b@example.com")).toBeNull();
  expect(await rowsOf(OWNER_ID)).toEqual(ownerRows);
  expect(await photosOf(OWNER_ID)).toBe(ownerPhotos);
});

test("signing in during the grace period can keep the account, but not after", async () => {
  const { session } = await signIn(OTHER);
  await scheduleDeletion(env, session, "b@example.com", T0);
  expect((await signIn(OTHER)).session.deletingAt).toBeTruthy();
  expect(await keepAccount(db(), OTHER, T0 + 8 * DAY)).toBe(false);
  expect(await keepAccount(db(), OTHER, T0 + DAY)).toBe(true);
  expect((await signIn(OTHER)).session.deletingAt).toBeNull();
  expect(await purgeAccounts(db(), d1.bucket, T0 + 30 * DAY)).toBe(0);
});

test("deletion email formats the removal date in the user's time zone", async () => {
  await setTimeZone(db(), OTHER, "Asia/Tokyo");
  const { session } = await signIn(OTHER);
  const lateUtc = Date.parse("2026-12-10T23:00:00Z");
  const { notice } = await scheduleDeletion(env, session, "b@example.com", lateUtc);
  await notice();
  expect(sent).toHaveLength(1);
  expect(sent[0]!.text).toContain("deleted on December 18, 2026.");
});

test("the API needs a recent sign-in to delete, and locks a closing account", async () => {
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await handleApi(
      new Request(`https://coffee.example.com${API_PREFIX}/${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
      (userId, zone) => dataContext(env, userId, zone),
    );
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as Record<string, unknown>) };
  };
  const stale = await signIn(OTHER, "Old", Date.now() - 16 * 60_000);
  const del = { email: "b@example.com" };
  expect(await call(stale.token, "DELETE", "account", del)).toMatchObject({ status: 403 });
  expect(await call(stale.token, "POST", "account/email", { email: "x@example.com" })).toMatchObject({ status: 403 });

  const fresh = await signIn(OTHER, "New", Date.now());
  expect(await call(fresh.token, "GET", "account")).toMatchObject({
    status: 200,
    body: { email: "b@example.com", deleting_at: null },
  });
  expect(await call(fresh.token, "DELETE", "account", del)).toMatchObject({ status: 200 });
  expect(await call(fresh.token, "GET", "bags")).toMatchObject({ status: 401 });

  const back = await signIn(OTHER, "Back", Date.now());
  expect(await call(back.token, "GET", "bags")).toMatchObject({ status: 403 });
  expect(await call(back.token, "GET", "account")).toMatchObject({ status: 200 });
  expect(await call(back.token, "POST", "account/keep")).toMatchObject({ status: 204 });
  expect(await call(back.token, "GET", "bags")).toMatchObject({ status: 200 });
});

test("device names come from the browser", () => {
  expect(
    deviceName(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
    ),
  ).toBe("Safari on iPhone");
  expect(
    deviceName(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    ),
  ).toBe("Chrome on Mac");
  expect(
    deviceName(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0",
    ),
  ).toBe("Edge on Windows");
  expect(deviceName(null)).toBeNull();
});

const ledger = async () => (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects.map((o) => o.key);
const keyOf = async (userId: number) =>
  purgedKey(
    (await db().prepare("SELECT webauthn_user_id AS k FROM users WHERE id = ?").bind(userId).first<ArrayBuffer>("k"))!,
  );
/** The bucket, with some calls replaced. */
const bucketWith = (changes: Partial<R2Bucket>) =>
  new Proxy(d1.bucket, {
    get: (target, name) =>
      name in changes
        ? changes[name as keyof R2Bucket]
        : (...args: unknown[]) => (target[name as "put"] as (...a: unknown[]) => unknown)(...args),
  });
const DUE = T0 + GRACE_DAYS * DAY;
const askToDelete = (userId: number) =>
  db().prepare("UPDATE users SET deleting_at = ? WHERE id = ?").bind(new Date(DUE).toISOString(), userId).run();

test("a purged account is listed by a hash and a date, and nothing else", async () => {
  const key = await keyOf(OTHER);
  await askToDelete(OTHER);
  expect(await purgeAccounts(db(), d1.bucket, DUE)).toBe(1);
  expect(await ledger()).toEqual([key]);
  expect(key).toMatch(/^ledger\/purged\/[0-9a-f]{64}$/);
  const saved = (await d1.bucket.get(key))!;
  expect(await saved.text()).toBe("2026-12-17");
  expect(saved.customMetadata ?? {}).toEqual({});
});

test("an account that can't be listed keeps all its data and is purged on the next run", async () => {
  await fill(OTHER);
  await askToDelete(OTHER);
  const [rows, photos] = [await rowsOf(OTHER), await photosOf(OTHER)];
  const down = bucketWith({
    put: (async () => {
      throw new Error("R2 is down");
    }) as unknown as R2Bucket["put"],
  });
  await expect(purgeAccounts(db(), down, DUE)).rejects.toThrow("1 of 1 accounts");
  expect(await rowsOf(OTHER)).toEqual(rows);
  expect(await photosOf(OTHER)).toBe(photos);
  expect(await count("SELECT count(*) AS n FROM users WHERE id = ? AND deleting_at IS NOT NULL", OTHER)).toBe(1);
  expect(await ledger()).toEqual([]);

  expect(await purgeAccounts(db(), d1.bucket, DUE + DAY)).toBe(1);
  expect(await ledger()).toHaveLength(1);
  expect(await count("SELECT count(*) AS n FROM users WHERE id = ?", OTHER)).toBe(0);
});

test("a purge that fails after listing the account is finished on the next run", async () => {
  await fill(OTHER);
  await askToDelete(OTHER);
  const key = await keyOf(OTHER);
  const failing = bucketWith({
    delete: (async () => {
      throw new Error("R2 is down");
    }) as unknown as R2Bucket["delete"],
  });
  await expect(purgeAccounts(db(), failing, DUE)).rejects.toThrow("1 of 1 accounts");
  expect(await ledger()).toEqual([key]);
  expect(await count("SELECT count(*) AS n FROM bags WHERE user_id = ?", OTHER)).toBe(1);
  expect(await purgeAccounts(db(), d1.bucket, DUE + DAY)).toBe(1);
  expect(await ledger()).toEqual([key]);
  expect(await photosOf(OTHER)).toBe(0);
});

test("one account's failure doesn't hold up the others", async () => {
  await askToDelete(OWNER_ID);
  await askToDelete(OTHER);
  const ownerKey = await keyOf(OWNER_ID);
  const put = (async (key: string, value: string) => {
    if (key === ownerKey) throw new Error("R2 is down");
    return d1.bucket.put(key, value);
  }) as unknown as R2Bucket["put"];
  await expect(purgeAccounts(db(), bucketWith({ put }), DUE)).rejects.toThrow("1 of 2 accounts");
  expect((await db().prepare("SELECT id FROM users WHERE id > 0").all()).results).toEqual([{ id: OWNER_ID }]);
});

test("the purge list forgets accounts after 100 days", async () => {
  await d1.bucket.put(`${PURGED_PREFIX}${"a".repeat(64)}`, "2026-12-17");
  await d1.bucket.put("images/bags/keep.jpg", "x");
  expect(await prunePurgeList(d1.bucket, Date.now() + 99 * DAY)).toBe(0);
  expect(await prunePurgeList(d1.bucket, Date.now() + 101 * DAY)).toBe(1);
  expect(await ledger()).toEqual([]);
  expect(await d1.bucket.head("images/bags/keep.jpg")).not.toBeNull();
});

test("a purge only takes the account's own photos, from every page of the listing", async () => {
  const OTHERS = OTHER * 10;
  await db()
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'c@example.com', X'20', '', '')",
    )
    .bind(OTHERS)
    .run();
  const photo = (userId: number, n: number) => `users/${userId}/images/bags/${n}-x.jpg`;
  for (const n of [1, 2, 3]) await d1.bucket.put(photo(OTHER, n), "x");
  await d1.bucket.put(photo(OTHERS, 1), "x");
  await askToDelete(OTHER);
  const paged = bucketWith({
    list: ((options: R2ListOptions) => d1.bucket.list({ ...options, limit: 1 })) as R2Bucket["list"],
  });
  expect(await purgeAccounts(db(), paged, DUE)).toBe(1);
  expect(await photosOf(OTHER)).toBe(0);
  expect(await photosOf(OTHERS)).toBe(1);

  for (const c of ["b", "c"]) await d1.bucket.put(PURGED_PREFIX + c.repeat(64), "2026-12-17");
  expect(await prunePurgeList(paged, Date.now() + 101 * DAY)).toBe(3);
});

test("purgeAccounts processes expired users with bounded concurrency", async () => {
  const seedUsers = async (ids: number[]) => {
    await db().prepare("DELETE FROM users WHERE id > 1").run();
    for (const id of ids) {
      await db()
        .prepare(
          "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (?, ?, ?, '', '', ?)",
        )
        .bind(id, `u${id}@example.com`, new Uint8Array([id]), new Date(DUE).toISOString())
        .run();
      await d1.bucket.put(`users/${id}/images/bags/1.jpg`, "x");
    }
  };

  const makeGatedBucket = (targetInFlight: number) => {
    let inFlight = 0;
    let maxInFlight = 0;
    const barrier = createConcurrencyBarrier(targetInFlight);
    const bucket = bucketWith({
      list: (async (options: R2ListOptions) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          await barrier.wait();
          return await d1.bucket.list(options);
        } finally {
          inFlight--;
        }
      }) as R2Bucket["list"],
    });
    return { bucket, getMaxInFlight: () => maxInFlight };
  };

  // Default concurrency (4) bounds 6 users to at most 4 in flight at once.
  await seedUsers([2, 3, 4, 5, 6, 7]);
  const defaultRun = makeGatedBucket(4);
  expect(await purgeAccounts(db(), defaultRun.bucket, DUE)).toBe(6);
  expect(defaultRun.getMaxInFlight()).toBe(4);
  expect((await db().prepare("SELECT id FROM users WHERE id > 1").all()).results).toEqual([]);

  // Custom concurrency option is respected.
  await seedUsers([2, 3, 4, 5, 6]);
  const customRun = makeGatedBucket(2);
  expect(await purgeAccounts(db(), customRun.bucket, DUE, { concurrency: 2 })).toBe(5);
  expect(customRun.getMaxInFlight()).toBe(2);

  // Serial concurrency option (1) keeps only one user in flight at a time.
  await seedUsers([2, 3, 4, 5]);
  const serialRun = makeGatedBucket(1);
  expect(await purgeAccounts(db(), serialRun.bucket, DUE, { concurrency: 1 })).toBe(4);
  expect(serialRun.getMaxInFlight()).toBe(1);
}, 15_000);

test("purgeAccount queries D1 photos and scans R2 prefix in parallel while keeping ledger first and R2 deletes before D1 batch", async () => {
  await fill(OTHER);
  await db().prepare("UPDATE bags SET image_key = 'images/bags/legacy.jpg' WHERE user_id = ?").bind(OTHER).run();
  await d1.bucket.put("images/bags/legacy.jpg", "x");
  await askToDelete(OTHER);

  const order: string[] = [];
  let dbPhotosInFlight = false;
  let r2ListInFlight = false;
  let overlapped = false;
  const overlapBarrier = createConcurrencyBarrier(2);

  const trackedDb = new Proxy(db(), {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          const stmt = target.prepare(sql);
          if (!sql.includes("SELECT image_key FROM bags")) return stmt;
          const wrapStmt = (s: D1PreparedStatement): D1PreparedStatement =>
            new Proxy(s, {
              get(t, p) {
                if (p === "bind") return (...args: unknown[]) => wrapStmt(t.bind(...args));
                if (p === "all") {
                  return async () => {
                    order.push("d1:photos:start");
                    dbPhotosInFlight = true;
                    if (r2ListInFlight) overlapped = true;
                    try {
                      await overlapBarrier.wait();
                      return await t.all();
                    } finally {
                      dbPhotosInFlight = false;
                      order.push("d1:photos:done");
                    }
                  };
                }
                const v = Reflect.get(t, p);
                return typeof v === "function" ? v.bind(t) : v;
              },
            });
          return wrapStmt(stmt);
        };
      }
      if (prop === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          order.push("d1:batch:start");
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const trackedBucket = bucketWith({
    put: (async (key: string, value: unknown, options?: R2PutOptions) => {
      const res = await d1.bucket.put(key, value as never, options);
      if (key.startsWith(PURGED_PREFIX)) order.push("ledger:put:done");
      return res;
    }) as unknown as R2Bucket["put"],
    list: (async (options: R2ListOptions) => {
      if (options.prefix === `users/${OTHER}/`) {
        order.push("r2:list:start");
        r2ListInFlight = true;
        if (dbPhotosInFlight) overlapped = true;
        try {
          await overlapBarrier.wait();
          return await d1.bucket.list(options);
        } finally {
          r2ListInFlight = false;
          order.push("r2:list:done");
        }
      }
      return d1.bucket.list(options);
    }) as R2Bucket["list"],
    delete: (async (keys: string | string[]) => {
      const res = await d1.bucket.delete(keys);
      order.push("r2:delete:done");
      return res;
    }) as R2Bucket["delete"],
  });

  expect(await purgeAccounts(trackedDb, trackedBucket, DUE)).toBe(1);
  expect(overlapped).toBe(true);
  expect(order.indexOf("ledger:put:done")).toBeLessThan(order.indexOf("d1:photos:start"));
  expect(order.indexOf("ledger:put:done")).toBeLessThan(order.indexOf("r2:list:start"));
  expect(order.indexOf("r2:delete:done")).toBeLessThan(order.indexOf("d1:batch:start"));
  expect(await photosOf(OTHER)).toBe(0);
  expect(await d1.bucket.head("images/bags/legacy.jpg")).toBeNull();
  expect(await count("SELECT count(*) AS n FROM users WHERE id = ?", OTHER)).toBe(0);
});

test("notifyPasskeyChange catches account lookup failures and logs account.notice_failed without rejecting", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const failingEnv = {
      ...env,
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => {
              throw new Error("D1 read timeout for owner@example.com");
            },
          }),
        }),
      },
    } as unknown as ApiEnv;

    await expect(notifyPasskeyChange(failingEnv, OWNER_ID, "passkey_added")).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledOnce();
    const entry = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(entry).toMatchObject({
      level: "error",
      event: "account.notice_failed",
      errorName: "Error",
      errorMessage: "D1 read timeout for [address]",
    });
    expect(JSON.stringify(entry)).not.toContain("owner@example.com");
  } finally {
    errSpy.mockRestore();
  }
});

test("addPasskey saves the passkey, records passkey_added, and returns a deferred owner notice", async () => {
  const rp = {
    origins: ["https://coffee.example.com"],
    origin: "https://coffee.example.com",
    rpID: "coffee.example.com",
    local: false,
  };
  const key = authenticator(rp.rpID, rp.origin);
  const opts = await registrationOptions(db(), OWNER_ID, rp, T0);

  // Invalid challenge returns null without recording an event or sending email.
  expect(await addPasskey(env, rp, key.register("wrong-challenge"), "Bad Key", OWNER_ID, T0)).toBeNull();
  expect(await count("SELECT count(*) AS n FROM security_events WHERE kind = 'passkey_added'")).toBe(0);
  expect(sent).toHaveLength(0);

  // Valid registration saves the passkey, records passkey_added, and defers the owner email.
  const added = await addPasskey(env, rp, key.register(opts.challenge), "Desk Mac", OWNER_ID, T0);
  expect(added).not.toBeNull();
  expect(added!.passkey).toMatchObject({ id: key.id, name: "Desk Mac", lastUsedAt: null });
  const event = await db()
    .prepare("SELECT kind, label FROM security_events WHERE user_id = ? ORDER BY id DESC LIMIT 1")
    .bind(OWNER_ID)
    .first<{ kind: string; label: string | null }>();
  expect(event).toEqual({ kind: "passkey_added", label: "Desk Mac" });
  expect(sent).toHaveLength(0);

  await added!.notice();
  expect(sent.map((m) => m.to)).toEqual([OWNER_EMAIL]);
});

test("POST /api/v1/auth/passkeys returns PASSKEY_SAVE_ERROR on failure and defers notice on success", async () => {
  const { token } = await signIn(OWNER_ID, "iPhone", Date.now());
  const deferred: Promise<unknown>[] = [];
  const call = async (path: string, body?: unknown) => {
    const res = await handleApi(
      new Request(`https://coffee.example.com${API_PREFIX}/${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
      (userId, zone) => dataContext(env, userId, zone),
      (p) => {
        deferred.push(p);
      },
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const optsRes = await call("auth/passkeys/options");
  expect(optsRes.status).toBe(200);
  const challenge = String(optsRes.body.challenge);
  const key = authenticator("coffee.example.com", "https://coffee.example.com");

  const bad = await call("auth/passkeys", { name: "Bad", response: key.register("wrong-challenge") });
  expect(bad).toEqual({ status: 400, body: { error: { code: "BAD_REQUEST", message: PASSKEY_SAVE_ERROR } } });
  expect(deferred).toHaveLength(0);

  const ok = await call("auth/passkeys", { name: "iPhone", response: key.register(challenge) });
  expect(ok.status).toBe(201);
  expect(ok.body).toMatchObject({ id: key.id, name: "iPhone" });
  expect(deferred).toHaveLength(1);
  await Promise.all(deferred);
  expect(sent.map((m) => m.to)).toEqual([OWNER_EMAIL]);
});
