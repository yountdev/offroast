import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { PURGED_PREFIX, purgedKey } from "../src/lib/auth/purged";
import worker from "../src/worker";
import { localD1 } from "./helpers/d1";

vi.mock("@astrojs/cloudflare/handler", () => ({ handle: vi.fn() }));

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());

test("the nightly job purges accounts and forgets old purge list entries", async () => {
  await d1.db.prepare("INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at, deleting_at) VALUES (2, 'b@example.com', X'02', '', '', '2026-12-20')").run();
  await d1.bucket.put(PURGED_PREFIX + "a".repeat(64), "2026-12-17");
  const waits: Promise<unknown>[] = [];
  // Far enough ahead that the entry above has expired.
  const scheduledTime = Date.now() + 101 * 86_400_000;
  await worker.scheduled({ cron: "0 8 * * *", scheduledTime } as never, { DB: d1.db, BACKUPS: d1.bucket } as never, { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never);
  await Promise.all(waits);
  expect(await d1.db.prepare("SELECT id FROM users WHERE id = 2").first()).toBeNull();
  const keys = (await d1.bucket.list({ prefix: PURGED_PREFIX })).objects.map((o) => o.key);
  expect(keys).toEqual([await purgedKey(new Uint8Array([2]))]);
});

test("the nightly job checks the off-site backup, and the hourly one doesn't", async () => {
  const send = vi.fn(async () => ({}));
  const run = async (cron: string, night: number) => {
    const waits: Promise<unknown>[] = [];
    const env = { DB: d1.db, BACKUPS: d1.bucket, EMAIL: { send }, MAIL_FROM: "a@example.com", ORIGIN: "https://a.example", OFFSITE: "1" };
    await worker.scheduled({ cron, scheduledTime: Date.now() + night * 86_400_000 } as never, env as never, { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never);
    await Promise.all(waits);
  };
  const failures = () => d1.db.prepare("SELECT json_extract(value, '$.failures') AS n FROM settings WHERE key = 'offsite_watchdog'").first<number>("n");
  await run("0 * * * *", 0);
  expect(await failures()).toBeNull();
  // No key is set, so the check fails. The second night in a row emails the owner.
  await run("0 8 * * *", 0);
  expect(await failures()).toBe(1);
  await run("0 8 * * *", 1);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ subject: "Off Roast's off-site backup needs attention" }));
});
