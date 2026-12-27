import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { serviceModeQuery } from "../src/lib/limits";
import { readUsage, watchUsage, type Usage } from "../workers/backup/usage";
import { localD1 } from "./helpers/d1";
import { backupConfig, crons } from "./helpers/config";

let local: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  local = await localD1();
});
beforeEach(() => local.reset());
afterAll(() => local.dispose());

const NOW = Date.parse("2027-03-31T12:15:00Z");
const config = { accountId: "acc", token: "secret" };
const quiet: Usage = {
  "D1 rows read": 0,
  "D1 rows written": 0,
  "D1 storage": 0,
  "R2 storage": 0,
  "R2 writes and lists": 0,
  "R2 reads": 0,
  "Emails sent": 0,
};
const emails = (share: number): Usage => ({ ...quiet, "Emails sent": share * 3000 });

const account = () => {
  const groups: Record<string, object[]> = {
    d1Storage: [{ max: { databaseSizeBytes: 100 } }, { max: { databaseSizeBytes: 20 } }],
    r2Storage: [{ max: { payloadSize: 50, metadataSize: 5 } }],
  };
  for (let i = 0; i < 5; i++) {
    groups[`d1_${i}`] = [{ sum: { rowsRead: 10, rowsWritten: 2 } }];
    groups[`r2_${i}`] = ["PutObject", "SomethingNew", "GetObject", "DeleteObject"].map((actionType) => ({
      sum: { requests: 1 },
      dimensions: { actionType },
    }));
    groups[`email_${i}`] = i ? [] : [{ count: 7 }];
  }
  return groups;
};
const answer = (body: object, status = 200) =>
  vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

it("adds up 31 days with no gaps or overlaps", async () => {
  const request = answer({ data: { viewer: { accounts: [account()] } }, errors: null });
  expect(await readUsage(config, NOW, request)).toEqual({
    "D1 rows read": 50,
    "D1 rows written": 10,
    "D1 storage": 120,
    "R2 storage": 55,
    "R2 writes and lists": 10,
    "R2 reads": 5,
    "Emails sent": 7,
  });
  const { query } = JSON.parse(request.mock.calls[0]![1].body) as { query: string };
  const days = [
    ...query.matchAll(/d1_\d: \w+\(limit: 1, filter: \{ date_geq: "([^"]+)", date_leq: "([^"]+)"/g),
  ].flatMap(([, from, to]) => {
    const range = [];
    for (let t = Date.parse(from!); t <= Date.parse(to!); t += 86_400_000)
      range.push(new Date(t).toISOString().slice(0, 10));
    return range;
  });
  expect(days).toEqual(Array.from({ length: 31 }, (_, i) => `2027-03-${String(i + 1).padStart(2, "0")}`));
});

it("never mistakes missing data for no usage", async () => {
  await expect(readUsage(config, NOW, answer({}, 403))).rejects.toThrow("HTTP 403");
  await expect(readUsage(config, NOW, answer({ data: null, errors: [{ message: "not authorized" }] }))).rejects.toThrow(
    "not authorized",
  );
  await expect(readUsage(config, NOW, answer({ data: { viewer: { accounts: [] } } }))).rejects.toThrow("no usage");
  const { r2_3: _, ...partial } = account();
  await expect(readUsage(config, NOW, answer({ data: { viewer: { accounts: [partial] } } }))).rejects.toThrow(
    "left out r2",
  );
});

it("emails once at 75% and once at 100%, and never pauses the app", async () => {
  const notify = vi.fn(async () => {});
  const at = (share: number) => watchUsage(local.db, async () => emails(share), notify);

  await at(0.74);
  expect(notify).not.toHaveBeenCalled();
  for (const share of [0.8, 0.72, 0.85]) await at(share);
  expect(notify).toHaveBeenCalledTimes(1);

  for (const share of [1, 0.9, 1.5]) await at(share);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenLastCalledWith(
    "Off Roast went over its Cloudflare plan",
    expect.stringContaining("Emails sent: 100%"),
  );

  await at(0.1);
  await at(0.8);
  expect(notify).toHaveBeenCalledTimes(3);
  expect(await serviceModeQuery(local.db).first("value")).not.toBe("read_only");
});

it("sends a failed email again an hour later", async () => {
  const notify = vi.fn().mockRejectedValueOnce(new Error("mail down")).mockResolvedValue(undefined);
  const run = () => watchUsage(local.db, async () => emails(1), notify);
  await expect(run()).rejects.toThrow("mail down");
  await run();
  await run();
  expect(notify).toHaveBeenCalledTimes(2);
});

it("tells the owner when usage can't be read", async () => {
  const notify = vi.fn(async () => {});
  const fail = () =>
    watchUsage(
      local.db,
      async () => {
        throw new Error("HTTP 403");
      },
      notify,
    );
  for (let i = 0; i < 26; i++) await expect(fail()).rejects.toThrow("HTTP 403");
  expect(notify).toHaveBeenCalledTimes(1);
  await expect(fail()).rejects.toThrow();
  expect(notify).toHaveBeenCalledTimes(2);
  expect(await serviceModeQuery(local.db).first("value")).not.toBe("read_only");
  await watchUsage(local.db, async () => quiet, notify);
  await expect(fail()).rejects.toThrow();
  expect(notify).toHaveBeenCalledTimes(2);
});

it("runs on the cron the Worker is deployed with", () => {
  const cron = /USAGE_CRON = "([^"]+)"/.exec(readFileSync("workers/backup/index.ts", "utf8"))?.[1];
  expect(crons(backupConfig())).toEqual(["30 7 * * *", cron]);
});
