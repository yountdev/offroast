import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { countFailedSignIn } from "../src/lib/auth/failed-signins";
import { serviceModeQuery } from "../src/lib/limits";
import { FAILED_SIGNINS_AT, FAILED_SIGNINS_SURGE_AT, watchActivity } from "../workers/backup/alerts";
import worker, { checkEmailLimits } from "../workers/backup/index";
import { readUsage, watchUsage, type Usage } from "../workers/backup/usage";
import { localD1 } from "./helpers/d1";
import { backupConfig, crons } from "./helpers/config";
import { flushMicrotasks } from "./helpers/timing";

vi.mock("cloudflare:workers", () => ({ env: {}, WorkflowEntrypoint: class {} }));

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
  "Worker requests": 0,
  "Worker CPU milliseconds": 0,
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
    groups[`workers_${i}`] = [{ sum: { requests: 3, cpuTimeUs: 2000 } }];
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
    "Worker requests": 15,
    "Worker CPU milliseconds": 10,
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

it("retries a failed usage-check failure email an hour later", async () => {
  const notify = vi.fn().mockRejectedValueOnce(new Error("mail down")).mockResolvedValue(undefined);
  const fail = () =>
    watchUsage(
      local.db,
      async () => {
        throw new Error("HTTP 403");
      },
      notify,
    );
  await expect(fail()).rejects.toThrow("HTTP 403");
  await expect(fail()).rejects.toThrow("HTTP 403");
  // Third consecutive failure tries to email; mail failure leaves failures at 2 for an hourly retry.
  await expect(fail()).rejects.toThrow("mail down");
  expect(notify).toHaveBeenCalledTimes(1);
  const savedAfterMailError = await local.db
    .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'usage_watchdog'")
    .first<string>("value");
  expect(JSON.parse(savedAfterMailError!).failures).toBe(2);

  // Next hourly run retries the failure email and then advances failures to 3.
  await expect(fail()).rejects.toThrow("HTTP 403");
  expect(notify).toHaveBeenCalledTimes(2);
  const savedAfterRetry = await local.db
    .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'usage_watchdog'")
    .first<string>("value");
  expect(JSON.parse(savedAfterRetry!).failures).toBe(3);

  // Following hour does not re-email until 24 hours later.
  await expect(fail()).rejects.toThrow("HTTP 403");
  expect(notify).toHaveBeenCalledTimes(2);
});

it("runs on the cron the Worker is deployed with", () => {
  const cron = /USAGE_CRON = "([^"]+)"/.exec(readFileSync("workers/backup/index.ts", "utf8"))?.[1];
  expect(crons(backupConfig())).toEqual(["30 7 * * *", cron]);
});

it("passes AbortSignal to the analytics API, cancels non-2xx bodies, and records timeout failures", async () => {
  const okRequest = answer({ data: { viewer: { accounts: [account()] } }, errors: null });
  await readUsage(config, NOW, okRequest);
  expect((okRequest.mock.calls[0]![1] as RequestInit | undefined)?.signal).toBeInstanceOf(AbortSignal);

  const cancel = vi.fn(async () => {});
  const errRequest = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const res = new Response("bad gateway", { status: 502 });
    vi.spyOn(res.body!, "cancel").mockImplementation(cancel);
    return res;
  }) as unknown as typeof fetch;
  await expect(readUsage(config, NOW, errRequest)).rejects.toThrow("The analytics API returned HTTP 502");
  expect(cancel).toHaveBeenCalledOnce();

  const notify = vi.fn(async (_subject: string, _text: string) => {});
  const timeoutRequest = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }) as unknown as typeof fetch;
  const run = () => watchUsage(local.db, () => readUsage(config, NOW, timeoutRequest), notify);
  for (let i = 0; i < 3; i++) {
    await expect(run()).rejects.toThrow("aborted due to timeout");
  }
  expect(notify).toHaveBeenCalledOnce();
  expect(notify.mock.calls[0]![1]).toContain("failed 3 times in a row");
  const saved = await local.db
    .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'usage_watchdog'")
    .first<string>("value");
  expect(JSON.parse(saved!).failures).toBe(3);
});

it("runs checkEmailLimits and watchUsage concurrently on USAGE_CRON and rethrows watchUsage errors", async () => {
  let arrived = 0;
  let release!: () => void;
  const bothStarted = new Promise<void>((resolve) => {
    release = resolve;
  });
  let emailFinished = false;
  let usageStatus = 200;

  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    if (++arrived === 2) release();
    await bothStarted;
    if (String(url).includes("/email/sending/limits")) {
      emailFinished = true;
      return Response.json({
        result: {
          quota: { unit: "day", value: 200 },
          usage: { sent: 1, over_quota: false, resets_at: "2027-04-01T00:00:00Z" },
        },
      });
    }
    if (usageStatus !== 200) return new Response("unavailable", { status: usageStatus });
    return Response.json({ data: { viewer: { accounts: [account()] } }, errors: null });
  });

  vi.stubGlobal("fetch", fetchMock);
  try {
    const baseEnv = {
      DB: local.db,
      DUMPS: { head: async () => ({}) },
      ACCOUNT_ID: "acc",
      D1_EXPORT_TOKEN: "secret",
      EMAIL_LIMITS_TOKEN: "limits-secret",
      EMAIL: { send: vi.fn(async () => ({})) },
      OWNER_EMAIL: "owner@example.com",
      MAIL_FROM: "coffee@example.com",
      ORIGIN: "https://coffee.example.com",
    };
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(arrived).toBe(2);
    expect(emailFinished).toBe(true);

    // When watchUsage fails, checkEmailLimits still settles and watchUsage's error is rethrown.
    arrived = 0;
    emailFinished = false;
    usageStatus = 503;
    const secondBarrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      if (++arrived === 2) release();
      await secondBarrier;
      if (String(url).includes("/email/sending/limits")) {
        await flushMicrotasks();
        emailFinished = true;
        return Response.json({ result: { quota: null, usage: null } });
      }
      return new Response("unavailable", { status: 503 });
    });
    await expect(
      worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never),
    ).rejects.toThrow("The analytics API returned HTTP 503");
    expect(emailFinished).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("rejects from checkEmailLimits on API or D1 errors", async () => {
  const baseEnv = {
    DB: local.db,
    DUMPS: { head: async () => ({}) },
    ACCOUNT_ID: "acc",
    D1_EXPORT_TOKEN: "secret",
    EMAIL_LIMITS_TOKEN: "limits-secret",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("upstream error", { status: 503 })),
  );
  try {
    await expect(checkEmailLimits(baseEnv as never)).rejects.toThrow("The email limits API returned HTTP 503");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          result: {
            quota: { unit: "day", value: 200 },
            usage: { sent: 10, over_quota: false, resets_at: "2027-04-01T00:00:00Z" },
          },
        }),
      ),
    );
    const brokenDb = {
      prepare: () => {
        throw new Error("D1 write failed");
      },
    } as unknown as D1Database;
    await expect(checkEmailLimits({ ...baseEnv, DB: brokenDb } as never)).rejects.toThrow("D1 write failed");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("tracks consecutive checkEmailLimits failures in scheduled, alerts at 3 and daily, resets on success, and never blocks watchUsage", async () => {
  const send = vi.fn(async (_msg: { subject: string; text: string }) => ({}));
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  let emailStatus = 503;

  const pushes: string[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/push")) {
      pushes.push(String(init?.body));
      return Response.json({});
    }
    if (String(url).includes("/email/sending/limits")) {
      if (emailStatus !== 200) throw new Error("private quota failure");
      return Response.json({
        result: {
          quota: { unit: "day", value: 200 },
          usage: { sent: 5, over_quota: false, resets_at: "2027-04-01T00:00:00Z" },
        },
      });
    }
    return Response.json({ data: { viewer: { accounts: [account()] } }, errors: null });
  });

  const baseEnv = {
    DB: local.db,
    DUMPS: { head: async () => ({}) },
    BARK_URL: "https://api.day.app/test-key",
    ACCOUNT_ID: "acc",
    D1_EXPORT_TOKEN: "secret",
    EMAIL_LIMITS_TOKEN: "limits-secret",
    EMAIL: { send },
    OWNER_EMAIL: "owner@example.com",
    MAIL_FROM: "coffee@example.com",
    ORIGIN: "https://coffee.example.com",
  };
  const readFailures = async () => {
    const raw = await local.db
      .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'email_limits_watchdog'")
      .first<string>("value");
    return raw ? (JSON.parse(raw) as { failures: number }).failures : null;
  };

  vi.stubGlobal("fetch", fetchMock);
  try {
    // 1st and 2nd failures increment counter, still log Usage, and do not alert yet.
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(await readFailures()).toBe(1);
    expect(send).not.toHaveBeenCalled();
    expect(vi.mocked(logSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "usage", usage: expect.objectContaining({ "Emails sent": 7 }) }),
    );

    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(await readFailures()).toBe(2);
    expect(send).not.toHaveBeenCalled();

    // 3rd consecutive failure fires emailOwner.
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(await readFailures()).toBe(3);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].subject).toBe("Off Roast can't check its email quota");
    expect(send.mock.calls[0]![0].text).toContain("failed 3 times in a row");

    expect(send.mock.calls[0]![0].text).not.toContain("private quota failure");
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toContain("failed 3 times in a row");
    expect(pushes[0]).not.toContain("private quota failure");

    // 4th through 26th failures do not re-alert; 27th (24 hours later) alerts again.
    for (let i = 4; i <= 26; i++) {
      await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    }
    expect(await readFailures()).toBe(26);
    expect(send).toHaveBeenCalledTimes(1);

    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(await readFailures()).toBe(27);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0].text).toContain("failed 27 times in a row");

    // A successful check resets the failure counter to 0.
    emailStatus = 200;
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(await readFailures()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    logSpy.mockRestore();
    errSpy.mockRestore();
  }
});

it("leaves email_limits_watchdog at 2 when alert email fails on failure 3 and retries on the next hourly tick", async () => {
  let failSend = true;
  const send = vi.fn(async (_msg: { subject: string; text: string }) => {
    if (failSend) throw new Error("mail transport down");
    return {};
  });
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const fetchMock = vi.fn(async (url: string | URL | Request) => {
    if (String(url).endsWith("/push")) return Response.json({});
    if (String(url).includes("/email/sending/limits")) throw new Error("private quota failure");
    return Response.json({ data: { viewer: { accounts: [account()] } }, errors: null });
  });

  const baseEnv = {
    DB: local.db,
    DUMPS: { head: async () => ({}) },
    BARK_URL: "https://api.day.app/test-key",
    ACCOUNT_ID: "acc",
    D1_EXPORT_TOKEN: "secret",
    EMAIL_LIMITS_TOKEN: "limits-secret",
    EMAIL: { send },
    OWNER_EMAIL: "owner@example.com",
    MAIL_FROM: "coffee@example.com",
    ORIGIN: "https://coffee.example.com",
  };
  const readFailures = async () => {
    const raw = await local.db
      .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'email_limits_watchdog'")
      .first<string>("value");
    return raw ? (JSON.parse(raw) as { failures: number }).failures : null;
  };

  vi.stubGlobal("fetch", fetchMock);
  try {
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(await readFailures()).toBe(2);
    expect(send).not.toHaveBeenCalled();

    // 3rd failure attempts alert delivery, fails to send email, keeps D1 counter at 2, and still logs usage.
    logSpy.mockClear();
    errSpy.mockClear();
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await readFailures()).toBe(2);
    expect(vi.mocked(logSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "usage", usage: expect.objectContaining({ "Emails sent": 7 }) }),
    );
    expect(vi.mocked(errSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "email_limits_failure_tracking_failed" }),
    );

    // Next hourly tick retries the alert and persists failures=3 once EMAIL.send succeeds.
    failSend = false;
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0].subject).toBe("Off Roast can't check its email quota");
    expect(send.mock.calls[1]![0].text).toContain("failed 3 times in a row");
    expect(await readFailures()).toBe(3);

    // Following tick advances to 4 without re-alerting.
    await worker.scheduled({ cron: "15 * * * *", scheduledTime: NOW } as ScheduledController, baseEnv as never);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await readFailures()).toBe(4);
  } finally {
    vi.unstubAllGlobals();
    logSpy.mockRestore();
    errSpy.mockRestore();
  }
});

it("recovers cleanly from malformed JSON or wrong-typed state in usage_watchdog", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const bad of [
      "{not valid json",
      "null",
      "[]",
      JSON.stringify({ levels: [], failures: 0 }),
      JSON.stringify({ levels: {}, failures: "three" }),
      JSON.stringify({ levels: { "Emails sent": "high" }, failures: 0 }),
    ]) {
      errSpy.mockClear();
      await local.db
        .prepare(
          "INSERT INTO settings (user_id, key, value) VALUES (0, 'usage_watchdog', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
        )
        .bind(bad)
        .run();
      const notify = vi.fn(async () => {});
      await expect(watchUsage(local.db, async () => emails(0.8), notify)).resolves.toEqual(emails(0.8));
      expect(errSpy).toHaveBeenCalled();
      expect(notify).toHaveBeenCalledOnce();
      const saved = await local.db
        .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'usage_watchdog'")
        .first<string>("value");
      expect(JSON.parse(saved!)).toEqual({ levels: { "Emails sent": 1 }, failures: 0 });
    }
  } finally {
    errSpy.mockRestore();
  }
});

it("warns about Workers at 25% and 50%, without saying the plan was exceeded", async () => {
  const notify = vi.fn(async (_subject: string, _text: string) => {});
  const at = (share: number) =>
    watchUsage(local.db, async () => ({ ...quiet, "Worker CPU milliseconds": share * 30e6 }), notify);
  for (const share of [0.24, 0.25, 0.21, 0.3]) await at(share);
  expect(notify).toHaveBeenCalledTimes(1);
  await at(0.5);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.calls[1]![0]).toBe("Off Roast is using a lot of its Cloudflare plan");
  expect(notify.mock.calls[1]![1]).toContain("Worker CPU milliseconds: 50%");
});

const dumps = (saved: boolean) => ({ head: async () => (saved ? {} : null) }) as unknown as R2Bucket;
const activity = (now: number, notify: (subject: string, text: string) => Promise<unknown>, saved = true) =>
  watchActivity({ DB: local.db, DUMPS: dumps(saved) }, now, notify);
const subjects = (notify: ReturnType<typeof vi.fn>) => notify.mock.calls.map(([subject]) => subject);

it("expects today's dump from 09:00 UTC, and alerts once for each missing one", async () => {
  const notify = vi.fn(async (_subject: string, _text: string) => {});
  await activity(Date.parse("2027-03-31T08:15:00Z"), notify, false);
  expect(notify.mock.calls[0]![1]).toContain("daily/2027-03-30.sql.gz");
  await activity(Date.parse("2027-03-31T09:15:00Z"), notify, false);
  expect(notify.mock.calls[1]![1]).toContain("daily/2027-03-31.sql.gz");
  // The next morning still looks at the same dump.
  await activity(Date.parse("2027-04-01T08:15:00Z"), notify, false);
  expect(notify).toHaveBeenCalledTimes(2);
  await activity(Date.parse("2027-04-01T09:15:00Z"), notify, false);
  expect(notify.mock.calls[2]![1]).toContain("daily/2027-04-01.sql.gz");
});

it("alerts when failed sign-ins in the last full hour reach the threshold, and drops finished hours", async () => {
  const notify = vi.fn(async (_subject: string, _text: string) => {});
  await countFailedSignIn(local.db, NOW);
  for (let i = 1; i < FAILED_SIGNINS_AT; i++) await countFailedSignIn(local.db, NOW - 3_600_000);
  await activity(NOW, notify);
  expect(notify).not.toHaveBeenCalled();
  for (let i = 0; i < FAILED_SIGNINS_AT; i++) await countFailedSignIn(local.db, NOW - 3_600_000);
  await expect(activity(NOW, async () => Promise.reject(new Error("mail down")))).rejects.toThrow("mail down");
  await activity(NOW + 3_600_000, notify);
  expect(subjects(notify)).toEqual(["Off Roast has many failed sign-ins"]);
  const kept = await local.db.prepare("SELECT key FROM settings WHERE key LIKE 'failed_signins:%'").all();
  expect(kept.results).toEqual([]);
});

it("alerts at half the email quota, and retries a failed alert", async () => {
  await local.db
    .prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'email_quota', ?)")
    .bind(JSON.stringify({ quota: 200, sent: 100, resets_at: new Date(NOW + 3_600_000).toISOString() }))
    .run();
  const failing = vi.fn(async () => {
    throw new Error("mail down");
  });
  await expect(activity(NOW, failing)).rejects.toThrow("mail down");
  const notify = vi.fn(async (_subject: string, _text: string) => {});
  await activity(NOW, notify);
  await activity(NOW + 60_000, notify);
  expect(subjects(notify)).toEqual(["Off Roast is sending a lot of email"]);
});

it("skips the wait for the first surge, and holds other hours until the day is over", async () => {
  const notify = vi.fn(async (_subject: string, _text: string) => {});
  const hour = 3_600_000;
  const run = async (times: number, after: number) => {
    for (let i = 0; i < times; i++) await countFailedSignIn(local.db, NOW + (after - 1) * hour);
    await activity(NOW + after * hour, notify);
  };
  await run(FAILED_SIGNINS_AT, 0);
  await run(FAILED_SIGNINS_SURGE_AT - 1, 1);
  expect(notify).toHaveBeenCalledTimes(1);
  await run(FAILED_SIGNINS_SURGE_AT, 2);
  expect(notify).toHaveBeenCalledTimes(2);
  await run(50, 3);
  expect(notify).toHaveBeenCalledTimes(2);
  await activity(NOW + 25 * hour, notify);
  expect(notify.mock.calls[2]![1]).toContain("50 sign-ins failed in the hour from 2027-03-31T14:00 UTC");
});

it("checks for activity on the hourly cron", async () => {
  const send = vi.fn(async (_message: { subject: string }) => ({}));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ data: { viewer: { accounts: [account()] } }, errors: null })),
  );
  try {
    await worker.scheduled(
      { cron: "15 * * * *", scheduledTime: NOW } as ScheduledController,
      {
        DB: local.db,
        DUMPS: dumps(false),
        ACCOUNT_ID: "acc",
        D1_EXPORT_TOKEN: "secret",
        EMAIL: { send },
        OWNER_EMAIL: "owner@example.com",
        MAIL_FROM: "coffee@example.com",
        ORIGIN: "https://coffee.example.com",
      } as never,
    );
    expect(send.mock.calls.map(([message]) => message.subject)).toEqual(["Off Roast is missing a nightly backup"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("logs every failed activity check with its name and throws AggregateError when multiple checks fail", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (let i = 0; i < FAILED_SIGNINS_AT; i++) await countFailedSignIn(local.db, NOW - 3_600_000);
    await local.db
      .prepare("INSERT INTO settings (user_id, key, value) VALUES (0, 'email_quota', ?)")
      .bind(JSON.stringify({ quota: 200, sent: 100, resets_at: new Date(NOW + 3_600_000).toISOString() }))
      .run();

    const syncThrowingBucket = {
      head: () => {
        throw new Error("r2 unavailable");
      },
    } as unknown as R2Bucket;
    const notify = vi.fn(async () => {
      throw new Error("mail down for owner@example.com");
    });

    let caught: unknown;
    try {
      await watchActivity({ DB: local.db, DUMPS: syncThrowingBucket }, NOW, notify, { cron: "15 * * * *" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toHaveLength(3);

    const entries = errSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(entries).toHaveLength(3);
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "error",
          event: "activity.check_failed",
          check: "missing_dump",
          cron: "15 * * * *",
          errorName: "Error",
          errorMessage: "r2 unavailable",
        }),
        expect.objectContaining({
          level: "error",
          event: "activity.check_failed",
          check: "failed_signins",
          cron: "15 * * * *",
          errorName: "Error",
          errorMessage: "mail down for [address]",
        }),
        expect.objectContaining({
          level: "error",
          event: "activity.check_failed",
          check: "email_use",
          cron: "15 * * * *",
          errorName: "Error",
          errorMessage: "mail down for [address]",
        }),
      ]),
    );
  } finally {
    errSpy.mockRestore();
  }
});

it("logs corrupt or invalid email_quota state without throwing and ignores inactive windows", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const notify = vi.fn(async (_subject: string, _text: string) => {});
  const setQuota = (value: string) =>
    local.db
      .prepare(
        "INSERT INTO settings (user_id, key, value) VALUES (0, 'email_quota', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
      )
      .bind(value)
      .run();
  try {
    // Missing row is an inactive window without errors.
    await expect(activity(NOW, notify)).resolves.toBeUndefined();
    expect(errSpy).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();

    // Corrupt JSON logs corrupt_email_quota_state with errorFields and does not throw.
    await setQuota("{not valid json");
    await expect(activity(NOW, notify)).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledOnce();
    expect(JSON.parse(String(errSpy.mock.calls[0]?.[0]))).toMatchObject({
      level: "error",
      event: "corrupt_email_quota_state",
      errorName: "SyntaxError",
    });
    expect(notify).not.toHaveBeenCalled();

    // Invalid shapes log invalid_email_quota_state and do not throw.
    const future = new Date(NOW + 3_600_000).toISOString();
    for (const bad of [
      "null",
      "[]",
      JSON.stringify({ sent: "100", quota: 200, resets_at: future }),
      JSON.stringify({ sent: -1, quota: 200, resets_at: future }),
      JSON.stringify({ sent: 100, quota: -10, resets_at: future }),
      JSON.stringify({ sent: 100, quota: 200, resets_at: 12345 }),
      JSON.stringify({ sent: 100, quota: 200, resets_at: "not-a-date" }),
    ]) {
      errSpy.mockClear();
      await setQuota(bad);
      await expect(activity(NOW, notify)).resolves.toBeUndefined();
      expect(errSpy).toHaveBeenCalledOnce();
      expect(JSON.parse(String(errSpy.mock.calls[0]?.[0]))).toMatchObject({
        level: "error",
        event: "invalid_email_quota_state",
      });
      expect(notify).not.toHaveBeenCalled();
    }

    // Inactive windows (resets_at: null, expired resets_at) and zero quota neither alert nor log errors.
    for (const inactive of [
      JSON.stringify({ sent: 0, quota: 200, resets_at: null }),
      JSON.stringify({ sent: 150, quota: 200, resets_at: new Date(NOW - 1000).toISOString() }),
      JSON.stringify({ sent: 0, quota: 0, resets_at: future }),
    ]) {
      errSpy.mockClear();
      await setQuota(inactive);
      await expect(activity(NOW, notify)).resolves.toBeUndefined();
      expect(errSpy).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    }
  } finally {
    errSpy.mockRestore();
  }
});
