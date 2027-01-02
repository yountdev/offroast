import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { resolveUserForEmail } from "../src/lib/auth/users";
import {
  notifyDeletionCancelled,
  notifyDeletionScheduled,
  notifyNewMember,
  notifyOperator,
  notifyOperatorOnce,
} from "../src/lib/notify";
import { localD1 } from "./helpers/d1";

const DEVICE_KEY = "bark_secret_test_key";
const BARK_URL = `https://api.day.app/${DEVICE_KEY}`;
const ORIGIN = "https://offroast.app";
const T0 = Date.parse("2026-12-27T12:00:00Z");

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  await d1.db.batch(
    ["DELETE FROM settings WHERE user_id = 0", "DELETE FROM users WHERE id > 1"].map((sql) => d1.db.prepare(sql)),
  );
});

describe("Bark operator alerts", () => {
  test("skips when BARK_URL is missing, blank, non-HTTPS, or missing a key path", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    for (const url of [
      undefined,
      "",
      "   ",
      "http://api.day.app/key",
      "https://api.day.app",
      "https://api.day.app/",
      "not-a-url",
    ]) {
      expect(await notifyOperator({ BARK_URL: url }, { title: "Hi", body: "Test" }, fetcher)).toBe(false);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("logs structured warnings for malformed BARK_URL without leaking secrets, and stays silent for blank values", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
      for (const blank of [undefined, "", "   ", "\t\n"]) {
        expect(await notifyOperator({ BARK_URL: blank }, { title: "Hi", body: "Test" }, fetcher)).toBe(false);
      }
      expect(warn).not.toHaveBeenCalled();

      const cases = [
        { url: `http://api.day.app/${DEVICE_KEY}`, reason: "non_https_protocol" },
        { url: "https://api.day.app", reason: "missing_key_path" },
        { url: "https://api.day.app/", reason: "missing_key_path" },
        { url: `not-a-url/${DEVICE_KEY}`, reason: "invalid_url" },
      ] as const;

      for (const { url, reason } of cases) {
        warn.mockClear();
        expect(await notifyOperator({ BARK_URL: url }, { title: "Hi", body: "Test" }, fetcher)).toBe(false);
        expect(warn).toHaveBeenCalledTimes(1);
        const rawLine = String(warn.mock.calls[0]?.[0]);
        expect(rawLine).not.toContain(DEVICE_KEY);
        expect(rawLine).not.toContain(url);
        expect(rawLine).not.toContain("api.day.app");
        expect(JSON.parse(rawLine)).toMatchObject({
          level: "warn",
          event: "notify.invalid_bark_url",
          reason,
        });
      }

      warn.mockClear();
      expect(await notifyNewMember({ BARK_URL: `http://api.day.app/${DEVICE_KEY}`, DB: d1.db }, fetcher)).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);

      warn.mockClear();
      expect(
        await notifyOperatorOnce(
          { BARK_URL: `http://api.day.app/${DEVICE_KEY}`, DB: d1.db },
          "signup_reserve",
          { title: "Hi", body: "Test" },
          T0,
          fetcher,
        ),
      ).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  test("posts single-segment device keys to /push JSON with default icon and cancels response body", async () => {
    const cancel = vi.fn(async () => {});
    const fetcher = vi.fn(
      async () => ({ ok: true, status: 200, body: { cancel } }) as unknown as Response,
    ) as unknown as typeof fetch;
    const ok = await notifyOperator(
      { BARK_URL: `  ${BARK_URL}/  `, ORIGIN },
      {
        title: "Sign-ups paused",
        body: "Hit 75% reserve.",
        group: "quota",
        level: "timeSensitive",
        url: "https://dash.cloudflare.com",
      },
      fetcher,
    );
    expect(ok).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.day.app/push",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          device_key: DEVICE_KEY,
          title: "Sign-ups paused",
          body: "Hit 75% reserve.",
          group: "quota",
          level: "timeSensitive",
          icon: "https://offroast.app/brand/touch-icon.png",
          url: "https://dash.cloudflare.com/",
        }),
      }),
    );
  });

  test("posts multi-segment or /push endpoints directly without adding device_key", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    const ok = await notifyOperator(
      { BARK_URL: "https://bark.example.com/custom/push/" },
      { title: "Ping", body: "Self-hosted" },
      fetcher,
    );
    expect(ok).toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      "https://bark.example.com/custom/push",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          title: "Ping",
          body: "Self-hosted",
          group: "offroast",
          level: "active",
        }),
      }),
    );
  });

  test("swallows failures without leaking the Bark URL or device key", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const badStatus = vi.fn(async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
    expect(await notifyOperator({ BARK_URL }, { title: "Hi", body: "Test" }, badStatus)).toBe(false);
    const network = vi.fn(async () =>
      Promise.reject(new Error(`failed for ${BARK_URL} (${DEVICE_KEY})`)),
    ) as unknown as typeof fetch;
    expect(await notifyOperator({ BARK_URL }, { title: "Hi", body: "Test" }, network)).toBe(false);
    for (const call of error.mock.calls) {
      expect(call.join(" ")).not.toContain(DEVICE_KEY);
      expect(call.join(" ")).not.toContain(BARK_URL);
    }
    error.mockRestore();
  });

  test("notifyNewMember sends total account count with zero PII", async () => {
    await d1.db
      .prepare(
        "INSERT INTO users (email, webauthn_user_id, created_at, verified_at) VALUES ('secret@example.com', X'02', '', '')",
      )
      .run();
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    expect(await notifyNewMember({ BARK_URL, ORIGIN, DB: d1.db }, fetcher)).toBe(true);
    const body = String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(JSON.parse(body)).toEqual({
      device_key: DEVICE_KEY,
      title: "New Off Roast sign-up",
      body: "Account #2 joined Off Roast.",
      group: "signups",
      level: "active",
      icon: "https://offroast.app/brand/touch-icon.png",
      url: `${ORIGIN}/`,
    });
    expect(body).not.toContain("secret@example.com");
  });

  test("notifyNewMember logs D1 count failures and still sends the fallback alert", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const brokenDb = {
        prepare: () => ({
          first: () => Promise.reject(new Error("D1 count unavailable")),
        }),
      } as unknown as D1Database;
      const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
      expect(await notifyNewMember({ BARK_URL, ORIGIN, DB: brokenDb }, fetcher)).toBe(true);
      expect(fetcher).toHaveBeenCalledTimes(1);
      const body = String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
      expect(JSON.parse(body)).toEqual({
        device_key: DEVICE_KEY,
        title: "New Off Roast sign-up",
        body: "A new account was created.",
        group: "signups",
        level: "active",
        icon: "https://offroast.app/brand/touch-icon.png",
        url: `${ORIGIN}/`,
      });
      expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
        expect.objectContaining({
          level: "error",
          event: "notify.member_count_failed",
          errorMessage: "D1 count unavailable",
        }),
      );
    } finally {
      error.mockRestore();
    }
  });

  test("notifyDeletionScheduled sends the 7-day deletion alert payload and skips when unconfigured", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    expect(await notifyDeletionScheduled({ ORIGIN }, fetcher)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();

    expect(await notifyDeletionScheduled({ BARK_URL, ORIGIN }, fetcher)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(JSON.parse(body)).toEqual({
      device_key: DEVICE_KEY,
      title: "Account deletion scheduled",
      body: "An account entered the 7-day deletion grace period.",
      group: "accounts",
      level: "active",
      icon: "https://offroast.app/brand/touch-icon.png",
      url: `${ORIGIN}/`,
    });
  });

  test("notifyDeletionCancelled sends the cancellation alert payload and skips when unconfigured", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    expect(await notifyDeletionCancelled({ ORIGIN }, fetcher)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();

    expect(await notifyDeletionCancelled({ BARK_URL, ORIGIN }, fetcher)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(JSON.parse(body)).toEqual({
      device_key: DEVICE_KEY,
      title: "Account deletion cancelled",
      body: "A member chose to keep their account.",
      group: "accounts",
      level: "active",
      icon: "https://offroast.app/brand/touch-icon.png",
      url: `${ORIGIN}/`,
    });
  });

  test("handles icon: null and comma-separated or non-HTTPS ORIGIN and url", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    await notifyOperator(
      { BARK_URL, ORIGIN: "https://offroast.app,http://localhost:4321" },
      {
        title: "Origin",
        body: "Comma-separated",
        url: "https://offroast.app,http://localhost:4321",
      },
      fetcher,
    );
    expect(JSON.parse(String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body))).toEqual({
      device_key: DEVICE_KEY,
      title: "Origin",
      body: "Comma-separated",
      group: "offroast",
      level: "active",
      icon: "https://offroast.app/brand/touch-icon.png",
      url: "https://offroast.app/",
    });

    await notifyOperator(
      { BARK_URL, ORIGIN: "http://localhost:4321" },
      { title: "Local", body: "No icon or http url", icon: null, url: "http://localhost:4321" },
      fetcher,
    );
    expect(JSON.parse(String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[1][1].body))).toEqual({
      device_key: DEVICE_KEY,
      title: "Local",
      body: "No icon or http url",
      group: "offroast",
      level: "active",
    });

    await notifyOperator(
      { BARK_URL, ORIGIN },
      { title: "Bad icon", body: "Falls back to default", icon: "http://insecure.example/icon.png" },
      fetcher,
    );
    expect(JSON.parse(String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[2][1].body))).toEqual({
      device_key: DEVICE_KEY,
      title: "Bad icon",
      body: "Falls back to default",
      group: "offroast",
      level: "active",
      icon: "https://offroast.app/brand/touch-icon.png",
    });
  });

  test("notifyOperatorOnce deduplicates per key during the cooldown window", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    const alert = { title: "Sign-ups paused", body: "75% reserve", group: "quota", level: "timeSensitive" as const };
    expect(await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "signup_reserve", alert, T0, fetcher)).toBe(true);
    expect(await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "signup_reserve", alert, T0 + 60_000, fetcher)).toBe(
      false,
    );
    expect(await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "email_daily_limit", alert, T0 + 60_000, fetcher)).toBe(
      true,
    );
    expect(
      await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "signup_reserve", alert, T0 + 7 * 3_600_000, fetcher),
    ).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  test("notifyOperatorOnce releases cooldown when delivery fails without clearing a newer stamp", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const alert = { title: "Sign-ups paused", body: "75% reserve", group: "quota", level: "timeSensitive" as const };
      const failingFetcher = vi.fn(async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
      expect(await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "signup_reserve", alert, T0, failingFetcher)).toBe(
        false,
      );

      const saved = await d1.db
        .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'operator_alert:signup_reserve'")
        .first<{ value: string }>();
      expect(saved).toBeNull();

      // Immediate retry succeeds once Bark recovers.
      const okFetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
      expect(await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "signup_reserve", alert, T0 + 1_000, okFetcher)).toBe(
        true,
      );
      expect(okFetcher).toHaveBeenCalledTimes(1);

      // Cleanup only deletes the matching stamp so a newer stamp written in flight is preserved.
      const newerStamp = new Date(T0 + 8 * 3_600_000).toISOString();
      const overwriteThenFail = vi.fn(async () => {
        await d1.db
          .prepare("UPDATE settings SET value = ? WHERE user_id = 0 AND key = 'operator_alert:signup_reserve'")
          .bind(newerStamp)
          .run();
        return new Response("nope", { status: 502 });
      }) as unknown as typeof fetch;
      expect(
        await notifyOperatorOnce(
          { BARK_URL, DB: d1.db },
          "signup_reserve",
          alert,
          T0 + 7 * 3_600_000,
          overwriteThenFail,
        ),
      ).toBe(false);
      const preserved = await d1.db
        .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'operator_alert:signup_reserve'")
        .first<{ value: string }>();
      expect(preserved?.value).toBe(newerStamp);
    } finally {
      error.mockRestore();
    }
  });

  test("notifyOperatorOnce skips delivery on D1 upsert error, and swallows cleanup D1 errors", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const alert = { title: "Sign-ups paused", body: "75% reserve" };
      const brokenUpsertDb = {
        prepare: () => ({
          bind: () => ({
            first: () => Promise.reject(new Error("D1 unavailable")),
          }),
        }),
      } as unknown as D1Database;
      const okFetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
      expect(await notifyOperatorOnce({ BARK_URL, DB: brokenUpsertDb }, "signup_reserve", alert, T0, okFetcher)).toBe(
        false,
      );
      expect(okFetcher).not.toHaveBeenCalled();
      expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
        expect.objectContaining({ event: "operator_alert_cooldown_failed", errorMessage: "D1 unavailable" }),
      );

      error.mockClear();
      const brokenCleanupDb = {
        prepare: (sql: string) => ({
          bind: () =>
            sql.startsWith("DELETE")
              ? { run: () => Promise.reject(new Error("D1 delete failed")) }
              : { first: () => Promise.resolve({ key: "operator_alert:signup_reserve" }) },
        }),
      } as unknown as D1Database;
      const failingFetcher = vi.fn(async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
      expect(
        await notifyOperatorOnce({ BARK_URL, DB: brokenCleanupDb }, "signup_reserve", alert, T0, failingFetcher),
      ).toBe(false);
      expect(vi.mocked(error).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
        expect.objectContaining({ event: "operator_alert_cooldown_cleanup_failed", errorMessage: "D1 delete failed" }),
      );
    } finally {
      error.mockRestore();
    }
  });

  test("resolveUserForEmail marks created true only on the first signup redemption", async () => {
    await d1.db.prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')").run();
    const signup = { email: "fresh@example.com", purpose: "signup" as const, inviteHash: null };
    const first = await resolveUserForEmail(d1.db, signup, undefined, T0);
    const second = await resolveUserForEmail(d1.db, signup, undefined, T0 + 1_000);
    expect(first?.created).toBe(true);
    expect(second).toEqual({ id: first!.id, created: false });
  });
});
