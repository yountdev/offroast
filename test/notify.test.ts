import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { notifyNewMember, notifyOperator, notifyOperatorOnce } from "../src/lib/notify";
import { localD1 } from "./helpers/d1";

const BARK_URL = "https://api.day.app/secret-device-key";
const T0 = Date.parse("2026-12-27T12:00:00Z");

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => void (d1 = await localD1()), 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  await d1.db.batch(["DELETE FROM settings WHERE user_id = 0", "DELETE FROM users WHERE id > 1"].map((sql) => d1.db.prepare(sql)));
});

describe("Bark operator alerts", () => {
  test("skips when BARK_URL is missing or not HTTPS", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    expect(await notifyOperator({}, { title: "Hi", body: "Test" }, fetcher)).toBe(false);
    expect(await notifyOperator({ BARK_URL: "http://api.day.app/key" }, { title: "Hi", body: "Test" }, fetcher)).toBe(false);
    expect(await notifyOperator({ BARK_URL: "not-a-url" }, { title: "Hi", body: "Test" }, fetcher)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("posts JSON payload with group and level to BARK_URL", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    const ok = await notifyOperator(
      { BARK_URL },
      { title: "Sign-ups paused", body: "Hit 75% reserve.", group: "quota", level: "timeSensitive", url: "https://offroast.app" },
      fetcher,
    );
    expect(ok).toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      BARK_URL,
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          title: "Sign-ups paused",
          body: "Hit 75% reserve.",
          group: "quota",
          level: "timeSensitive",
          url: "https://offroast.app",
        }),
      }),
    );
  });

  test("swallows failures without leaking the Bark URL or key", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const badStatus = vi.fn(async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
    expect(await notifyOperator({ BARK_URL }, { title: "Hi", body: "Test" }, badStatus)).toBe(false);
    const network = vi.fn(async () => Promise.reject(new Error(`failed for ${BARK_URL}`))) as unknown as typeof fetch;
    expect(await notifyOperator({ BARK_URL }, { title: "Hi", body: "Test" }, network)).toBe(false);
    for (const call of error.mock.calls) expect(call.join(" ")).not.toContain("secret-device-key");
    error.mockRestore();
  });

  test("notifyNewMember sends total account count with zero PII", async () => {
    await d1.db.prepare("INSERT INTO users (email, webauthn_user_id, created_at, verified_at) VALUES ('secret@example.com', X'02', '', '')").run();
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    expect(await notifyNewMember({ BARK_URL, DB: d1.db }, fetcher)).toBe(true);
    const body = String((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(JSON.parse(body)).toEqual({ title: "New Off Roast sign-up", body: "Total accounts: 2", group: "signups", level: "active" });
    expect(body).not.toContain("secret@example.com");
  });

  test("notifyOperatorOnce deduplicates alerts during the cooldown window", async () => {
    const fetcher = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    const alert = { title: "Sign-ups paused", body: "75% reserve", group: "quota", level: "timeSensitive" as const };
    expect(await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "signup_reserve", alert, T0, fetcher)).toBe(true);
    expect(await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "signup_reserve", alert, T0 + 60_000, fetcher)).toBe(false);
    expect(await notifyOperatorOnce({ BARK_URL, DB: d1.db }, "signup_reserve", alert, T0 + 7 * 3_600_000, fetcher)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
