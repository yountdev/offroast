import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { isReadOnly } from "../src/lib/limits";
import { readUsage, watchUsage, type Usage } from "../workers/backup/usage";
import { localD1 } from "./helpers/d1";

let local: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => { local = await localD1(); });
beforeEach(() => local.reset());
afterAll(() => local.dispose());

const NOW = Date.parse("2027-03-31T12:15:00Z");
const config = { accountId: "acc", token: "secret" };
const quiet: Usage = {
  "D1 rows read": 0, "D1 rows written": 0, "D1 storage": 0, "R2 storage": 0,
  "R2 writes and lists": 0, "R2 reads": 0, "Emails sent": 0,
};
const emails = (share: number): Usage => ({ ...quiet, "Emails sent": share * 3000 });

const account = () => {
  const groups: Record<string, object[]> = {
    d1Storage: [{ max: { databaseSizeBytes: 100 } }, { max: { databaseSizeBytes: 20 } }],
    r2Storage: [{ max: { payloadSize: 50, metadataSize: 5 } }],
  };
  for (let i = 0; i < 5; i++) {
    groups[`d1_${i}`] = [{ sum: { rowsRead: 10, rowsWritten: 2 } }];
    groups[`r2_${i}`] = ["PutObject", "SomethingNew", "GetObject", "DeleteObject"].map((actionType) => ({ sum: { requests: 1 }, dimensions: { actionType } }));
    groups[`email_${i}`] = i ? [] : [{ count: 7 }];
  }
  return groups;
};
const answer = (body: object, status = 200) =>
  vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

it("adds up 31 days with no gaps or overlaps", async () => {
  const request = answer({ data: { viewer: { accounts: [account()] } }, errors: null });
  expect(await readUsage(config, NOW, request)).toEqual({
    "D1 rows read": 50, "D1 rows written": 10, "D1 storage": 120, "R2 storage": 55,
    "R2 writes and lists": 10, "R2 reads": 5, "Emails sent": 7,
  });
  const { query } = JSON.parse(request.mock.calls[0]![1].body) as { query: string };
  const days = [...query.matchAll(/d1_\d: \w+\(limit: 1, filter: \{ date_geq: "([^"]+)", date_leq: "([^"]+)"/g)].flatMap(([, from, to]) => {
    const range = [];
    for (let t = Date.parse(from!); t <= Date.parse(to!); t += 86_400_000) range.push(new Date(t).toISOString().slice(0, 10));
    return range;
  });
  expect(days).toEqual(Array.from({ length: 31 }, (_, i) => `2027-03-${String(i + 1).padStart(2, "0")}`));
});

it("never mistakes missing data for no usage", async () => {
  await expect(readUsage(config, NOW, answer({}, 403))).rejects.toThrow("HTTP 403");
  await expect(readUsage(config, NOW, answer({ data: null, errors: [{ message: "not authorized" }] }))).rejects.toThrow("not authorized");
  await expect(readUsage(config, NOW, answer({ data: { viewer: { accounts: [] } } }))).rejects.toThrow("no usage");
  const { r2_3: _, ...partial } = account();
  await expect(readUsage(config, NOW, answer({ data: { viewer: { accounts: [partial] } } }))).rejects.toThrow("left out r2");
});

it("warns at 75%, pauses at 95% and does each once", async () => {
  const notify = vi.fn(async () => {});
  const at = (share: number) => watchUsage(local.db, async () => emails(share), notify);

  await at(0.74);
  expect(notify).not.toHaveBeenCalled();
  await at(0.8);
  await at(0.85);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(await isReadOnly(local.db)).toBe(false);

  await at(0.95);
  await at(0.99);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenLastCalledWith("Off Roast is now read-only", expect.stringContaining("Emails sent: 95%"));
  expect(await isReadOnly(local.db)).toBe(true);
});

it("leaves changes on after the owner turns them back on, until usage drops and climbs again", async () => {
  const notify = vi.fn(async () => {});
  const at = (share: number) => watchUsage(local.db, async () => emails(share), notify);
  await at(1.2);
  await local.db.prepare("DELETE FROM settings WHERE user_id = 0 AND key = 'service_mode'").run();
  await at(1.3);
  await at(0.9);
  await at(0.96);
  expect(await isReadOnly(local.db)).toBe(false);
  await at(0.1);
  await at(0.96);
  expect(await isReadOnly(local.db)).toBe(true);
});

it("pauses even when the email fails, and sends it an hour later", async () => {
  const notify = vi.fn().mockRejectedValueOnce(new Error("mail down")).mockResolvedValue(undefined);
  const run = () => watchUsage(local.db, async () => emails(1), notify);
  await expect(run()).rejects.toThrow("mail down");
  expect(await isReadOnly(local.db)).toBe(true);
  await run();
  await run();
  expect(notify).toHaveBeenCalledTimes(2);
});

it("tells the owner when usage can't be read, without pausing", async () => {
  const notify = vi.fn(async () => {});
  const fail = () => watchUsage(local.db, async () => { throw new Error("HTTP 403"); }, notify);
  for (let i = 0; i < 26; i++) await expect(fail()).rejects.toThrow("HTTP 403");
  expect(notify).toHaveBeenCalledTimes(1);
  await expect(fail()).rejects.toThrow();
  expect(notify).toHaveBeenCalledTimes(2);
  expect(await isReadOnly(local.db)).toBe(false);
  await watchUsage(local.db, async () => quiet, notify);
  await expect(fail()).rejects.toThrow();
  expect(notify).toHaveBeenCalledTimes(2);
});

it("runs on the cron the Worker is deployed with", () => {
  const cron = /USAGE_CRON = "([^"]+)"/.exec(readFileSync("workers/backup/index.ts", "utf8"))?.[1];
  expect(readFileSync("workers/backup/wrangler.jsonc", "utf8")).toContain(`"30 7 * * *", "${cron}"`);
});
