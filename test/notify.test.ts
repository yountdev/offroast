import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { resolveUserForEmail } from "../src/lib/auth/users";
import {
  endLiveActivity,
  notifyNewMember,
  notifyOperator,
  notifyOperatorOnce,
  updateLiveActivity,
} from "../src/lib/notify";
import { localD1 } from "./helpers/d1";

const API_KEY = "ask_secret_test_key";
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

describe("ActivitySmith operator alerts", () => {
  test("skips when ACTIVITYSMITH_API_KEY is missing or blank", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    for (const key of [undefined, "", "   "]) {
      expect(await notifyOperator({ ACTIVITYSMITH_API_KEY: key }, { title: "Hi", body: "Test" }, fetcher)).toBe(false);
      expect(
        await updateLiveActivity(
          { ACTIVITYSMITH_API_KEY: key },
          "s",
          { title: "Hi", type: "progress", percentage: 50 },
          undefined,
          fetcher,
        ),
      ).toBe(false);
      expect(await endLiveActivity({ ACTIVITYSMITH_API_KEY: key }, "s", fetcher)).toBe(false);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("posts push notification with default Off Roast icon, actions, channels, metadata, and cancels response body", async () => {
    const cancel = vi.fn(async () => {});
    const fetcher = vi.fn(
      async () => ({ ok: true, status: 200, body: { cancel } }) as unknown as Response,
    ) as unknown as typeof fetch;
    const ok = await notifyOperator(
      { ACTIVITYSMITH_API_KEY: `  ${API_KEY}  `, ORIGIN },
      {
        title: "Sign-ups paused",
        body: "Hit 75% reserve.",
        sound: "bell",
        media: "https://offroast.app/brand/preview.png",
        actions: [{ title: "Open Cloudflare", type: "open_url", url: "https://dash.cloudflare.com" }],
        channels: ["offroast-ops"],
        metadata: { event: "signup_reserve", threshold_pct: 75 },
      },
      fetcher,
    );
    expect(ok).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(
      "https://activitysmith.com/api/push-notification",
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          title: "Sign-ups paused",
          message: "Hit 75% reserve.",
          icon: "https://offroast.app/brand/touch-icon.png",
          sound: "bell",
          actions: [{ title: "Open Cloudflare", type: "open_url", url: "https://dash.cloudflare.com" }],
          target: { channels: ["offroast-ops"] },
          metadata: { event: "signup_reserve", threshold_pct: 75 },
        }),
      }),
    );
  });

  test("starts, updates, and ends Live Activity streams", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    expect(
      await updateLiveActivity(
        { ACTIVITYSMITH_API_KEY: API_KEY },
        "offroast-backup",
        {
          title: "Off Roast Backup",
          subtitle: "Step 1",
          type: "segmented_progress",
          current_step: 1,
          number_of_steps: 4,
        },
        { dump_key: "daily/2026-12-27.sql.gz" },
        fetcher,
      ),
    ).toBe(true);
    expect(fetcher).toHaveBeenLastCalledWith(
      "https://activitysmith.com/api/live-activity/stream/offroast-backup",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          content_state: {
            title: "Off Roast Backup",
            subtitle: "Step 1",
            type: "segmented_progress",
            current_step: 1,
            number_of_steps: 4,
          },
          metadata: { dump_key: "daily/2026-12-27.sql.gz" },
        }),
      }),
    );

    expect(await endLiveActivity({ ACTIVITYSMITH_API_KEY: API_KEY }, "offroast-backup", fetcher)).toBe(true);
    expect(fetcher).toHaveBeenLastCalledWith(
      "https://activitysmith.com/api/live-activity/stream/offroast-backup",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  test("swallows failures without leaking the API key", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const badStatus = vi.fn(async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
    expect(await notifyOperator({ ACTIVITYSMITH_API_KEY: API_KEY }, { title: "Hi", body: "Test" }, badStatus)).toBe(
      false,
    );
    const network = vi.fn(async () => Promise.reject(new Error(`failed for ${API_KEY}`))) as unknown as typeof fetch;
    expect(await notifyOperator({ ACTIVITYSMITH_API_KEY: API_KEY }, { title: "Hi", body: "Test" }, network)).toBe(
      false,
    );
    for (const call of error.mock.calls) expect(call.join(" ")).not.toContain(API_KEY);
    error.mockRestore();
  });

  test("notifyNewMember sends total account count and signup mode with zero PII", async () => {
    await d1.db.prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open')").run();
    await d1.db
      .prepare(
        "INSERT INTO users (email, webauthn_user_id, created_at, verified_at) VALUES ('secret@example.com', X'02', '', '')",
      )
      .run();
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    expect(await notifyNewMember({ ACTIVITYSMITH_API_KEY: API_KEY, ORIGIN, DB: d1.db }, fetcher)).toBe(true);
    const body = String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(JSON.parse(body)).toEqual({
      title: "New Off Roast sign-up",
      message: "Account #2 joined Off Roast.",
      icon: "https://offroast.app/brand/touch-icon.png",
      sound: "pop",
      redirection: `${ORIGIN}/`,
      metadata: { total_accounts: 2, signup_mode: "open" },
    });
    expect(body).not.toContain("secret@example.com");
  });

  test("handles media without actions, icon: null, and comma-separated or non-HTTPS ORIGIN", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    await notifyOperator(
      { ACTIVITYSMITH_API_KEY: API_KEY, ORIGIN: "https://offroast.app,http://localhost:4321" },
      {
        title: "Media",
        body: "With preview",
        media: "https://offroast.app/brand/preview.png",
        redirection: "https://offroast.app,http://localhost:4321",
      },
      fetcher,
    );
    expect(JSON.parse(String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body))).toEqual({
      title: "Media",
      message: "With preview",
      icon: "https://offroast.app/brand/touch-icon.png",
      redirection: "https://offroast.app/",
      media: "https://offroast.app/brand/preview.png",
    });

    await notifyOperator(
      { ACTIVITYSMITH_API_KEY: API_KEY, ORIGIN: "http://localhost:4321" },
      { title: "Local", body: "No icon or http redirect", icon: null, redirection: "http://localhost:4321" },
      fetcher,
    );
    expect(JSON.parse(String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[1][1].body))).toEqual({
      title: "Local",
      message: "No icon or http redirect",
    });
  });

  test("notifyOperatorOnce deduplicates per key during the cooldown window", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    const alert = { title: "Sign-ups paused", body: "75% reserve", sound: "bell" };
    expect(
      await notifyOperatorOnce({ ACTIVITYSMITH_API_KEY: API_KEY, DB: d1.db }, "signup_reserve", alert, T0, fetcher),
    ).toBe(true);
    expect(
      await notifyOperatorOnce(
        { ACTIVITYSMITH_API_KEY: API_KEY, DB: d1.db },
        "signup_reserve",
        alert,
        T0 + 60_000,
        fetcher,
      ),
    ).toBe(false);
    expect(
      await notifyOperatorOnce(
        { ACTIVITYSMITH_API_KEY: API_KEY, DB: d1.db },
        "email_daily_limit",
        alert,
        T0 + 60_000,
        fetcher,
      ),
    ).toBe(true);
    expect(
      await notifyOperatorOnce(
        { ACTIVITYSMITH_API_KEY: API_KEY, DB: d1.db },
        "signup_reserve",
        alert,
        T0 + 7 * 3_600_000,
        fetcher,
      ),
    ).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  test("notifyOperatorOnce releases cooldown when delivery fails without clearing a newer stamp", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const alert = { title: "Sign-ups paused", body: "75% reserve", sound: "bell" };
      const failingFetcher = vi.fn(async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
      expect(
        await notifyOperatorOnce(
          { ACTIVITYSMITH_API_KEY: API_KEY, DB: d1.db },
          "signup_reserve",
          alert,
          T0,
          failingFetcher,
        ),
      ).toBe(false);

      const saved = await d1.db
        .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'operator_alert:signup_reserve'")
        .first<{ value: string }>();
      expect(saved).toBeNull();

      // Immediate retry succeeds once ActivitySmith recovers.
      const okFetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
      expect(
        await notifyOperatorOnce(
          { ACTIVITYSMITH_API_KEY: API_KEY, DB: d1.db },
          "signup_reserve",
          alert,
          T0 + 1_000,
          okFetcher,
        ),
      ).toBe(true);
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
          { ACTIVITYSMITH_API_KEY: API_KEY, DB: d1.db },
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
      expect(
        await notifyOperatorOnce(
          { ACTIVITYSMITH_API_KEY: API_KEY, DB: brokenUpsertDb },
          "signup_reserve",
          alert,
          T0,
          okFetcher,
        ),
      ).toBe(false);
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
        await notifyOperatorOnce(
          { ACTIVITYSMITH_API_KEY: API_KEY, DB: brokenCleanupDb },
          "signup_reserve",
          alert,
          T0,
          failingFetcher,
        ),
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
