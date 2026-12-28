import { gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { reorderDump, splitStatements } from "../scripts/restore/reorder-dump.mjs";
import { dumpKeys, saveDump } from "../workers/backup/dump";
import backupWorker, { BackupWorkflow } from "../workers/backup/index";
import { appConfig, backupConfig, text } from "./helpers/config";
import { localD1 } from "./helpers/d1";
import { deferred } from "./helpers/timing";

vi.mock("cloudflare:workers", () => ({ env: {}, WorkflowEntrypoint: class {} }));

const config = { accountId: "acc", databaseId: "db", token: "secret" };
const DUMP = "PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE a (id INTEGER);\n";

function toBytes(value: ArrayBuffer | ArrayBufferView): Uint8Array {
  return value instanceof ArrayBuffer
    ? new Uint8Array(value.slice(0))
    : new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
}

function fakeBucket(existing: string[] = []) {
  const objects = new Map<string, Uint8Array>(existing.map((k) => [k, new Uint8Array(0)]));
  const metadata = new Map<string, R2HTTPMetadata | Headers | undefined>();
  const multipart: {
    key: string;
    uploadId: string;
    parts: Map<number, Uint8Array>;
    aborted: boolean;
    completed: boolean;
    httpMetadata?: R2HTTPMetadata | Headers;
  }[] = [];
  let nextUploadId = 1;
  let putCalls = 0;

  const bucket = {
    head: async (key: string) => (objects.has(key) ? {} : null),
    put: async (key: string, value: ArrayBuffer | ArrayBufferView, options?: R2PutOptions) => {
      putCalls++;
      if (objects.has(key)) throw new Error("ObjectLockedByBucketPolicy");
      objects.set(key, toBytes(value));
      metadata.set(key, options?.httpMetadata);
    },
    createMultipartUpload: async (key: string, options?: R2MultipartOptions) => {
      const record = {
        key,
        uploadId: `upload-${nextUploadId++}`,
        parts: new Map<number, Uint8Array>(),
        aborted: false,
        completed: false,
        httpMetadata: options?.httpMetadata,
      };
      multipart.push(record);
      return {
        key,
        uploadId: record.uploadId,
        uploadPart: async (partNumber: number, value: ArrayBuffer | ArrayBufferView) => {
          if (record.aborted || record.completed) throw new Error("UploadAlreadyClosed");
          record.parts.set(partNumber, toBytes(value));
          return { partNumber, etag: `etag-${partNumber}` };
        },
        complete: async (uploadedParts: R2UploadedPart[]) => {
          if (record.aborted || record.completed) throw new Error("UploadAlreadyClosed");
          if (objects.has(key)) throw new Error("ObjectLockedByBucketPolicy");
          const chunks = uploadedParts.map((part) => {
            const data = record.parts.get(part.partNumber);
            if (!data) throw new Error(`Missing part ${part.partNumber}`);
            return data;
          });
          const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
          const combined = new Uint8Array(total);
          let offset = 0;
          for (const chunk of chunks) {
            combined.set(chunk, offset);
            offset += chunk.byteLength;
          }
          record.completed = true;
          objects.set(key, combined);
          metadata.set(key, record.httpMetadata);
        },
        abort: async () => {
          record.aborted = true;
          record.parts.clear();
        },
      } as unknown as R2MultipartUpload;
    },
  } as unknown as R2Bucket;
  return { bucket, objects, metadata, multipart, getPutCalls: () => putCalls };
}

/** Answers export calls with each state in turn, repeating the last one. */
const api = (states: object[], dump = DUMP) => {
  const queue = [...states];
  return vi.fn(async (url: string | URL | Request) =>
    String(url).startsWith("https://api.cloudflare.com/")
      ? Response.json({ result: queue.length > 1 ? queue.shift() : queue[0] })
      : new Response(dump),
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
};
const READY = { status: "complete", result: { signed_url: "https://dump.test/x" } };
const save = (bucket: R2Bucket, keys: string[], request: typeof fetch) => saveDump(config, bucket, keys, request, 0);

it("offers the monthly dump every night, so a failed run on the 1st is made up later", () => {
  expect(dumpKeys(new Date("2027-02-02T07:30:00Z"))).toEqual(["daily/2027-02-02.sql.gz", "monthly/2027-02.sql.gz"]);
});

it("follows the newest bookmark and saves a gzipped dump under every key", async () => {
  const { bucket, objects } = fakeBucket();
  const request = api([{ at_bookmark: "b1" }, { at_bookmark: "b2" }, READY]);
  const keys = ["daily/2027-02-01.sql.gz", "monthly/2027-02.sql.gz"];
  expect(await save(bucket, keys, request)).toEqual(keys);
  for (const key of keys) expect(gunzipSync(Buffer.from(objects.get(key)!)).toString()).toBe(DUMP);
  const bookmarks = request.mock.calls.slice(0, 3).map((call) => JSON.parse(call[1].body).current_bookmark);
  expect(bookmarks).toEqual([undefined, "b1", "b2"]);
  // The API token must never go to the download host.
  expect(request.mock.calls[3]![1]?.headers).toBeUndefined();
  expect(request.mock.calls[3]![1]?.signal).toBeInstanceOf(AbortSignal);
});

it("starts a new export when retried after a failure", async () => {
  const { bucket } = fakeBucket();
  const request = api([{ at_bookmark: "b1" }, { status: "error", error: "cancelled" }, READY]);
  await expect(save(bucket, ["daily/x"], request)).rejects.toThrow("cancelled");
  expect(await save(bucket, ["daily/x"], request)).toEqual(["daily/x"]);
  expect(JSON.parse(request.mock.calls[2]![1].body).current_bookmark).toBeUndefined();
});

it("saves nothing when the export fails, stalls or isn't SQL", async () => {
  const { bucket, objects } = fakeBucket();
  await expect(
    save(bucket, ["daily/x"], (async () => new Response("", { status: 403 })) as typeof fetch),
  ).rejects.toThrow("HTTP 403");
  await expect(save(bucket, ["daily/x"], api([{ at_bookmark: "b1" }]))).rejects.toThrow("too long");
  await expect(save(bucket, ["daily/x"], api([READY], "<html>"))).rejects.toThrow("isn't SQL");
  expect(objects.size).toBe(0);
});

it("passes AbortSignal to export polling and dump download and cancels non-2xx response bodies", async () => {
  const { bucket } = fakeBucket();
  const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
  try {
    const okRequest = api([{ at_bookmark: "b1" }, READY]);
    await save(bucket, ["daily/sig"], okRequest);
    for (const call of okRequest.mock.calls) {
      expect(call[1]?.signal).toBeInstanceOf(AbortSignal);
    }
    const timeouts = timeoutSpy.mock.calls.map(([ms]) => ms);
    expect(timeouts).toEqual([15_000, 15_000, 180_000]);

    const exportCancel = vi.fn(async () => {});
    const exportErrRes = new Response("denied", { status: 403 });
    vi.spyOn(exportErrRes.body!, "cancel").mockImplementation(exportCancel);
    await expect(save(bucket, ["daily/export-err"], vi.fn(async () => exportErrRes) as typeof fetch)).rejects.toThrow(
      "D1 export returned HTTP 403",
    );
    expect(exportCancel).toHaveBeenCalledOnce();

    const downloadCancel = vi.fn(async () => {});
    const downloadErrRes = new Response("missing", { status: 502 });
    vi.spyOn(downloadErrRes.body!, "cancel").mockImplementation(downloadCancel);
    await expect(
      save(
        bucket,
        ["daily/dl-err"],
        apiWithResponse(() => downloadErrRes),
      ),
    ).rejects.toThrow("Dump download returned HTTP 502");
    expect(downloadCancel).toHaveBeenCalledOnce();
  } finally {
    timeoutSpy.mockRestore();
  }
});

it("skips dumps that are already saved, since the bucket is locked", async () => {
  const { bucket } = fakeBucket(["daily/x"]);
  expect(await save(bucket, ["daily/x", "monthly/x"], api([READY]))).toEqual(["monthly/x"]);
  const request = api([READY]);
  expect(await save(bucket, ["daily/x", "monthly/x"], request)).toEqual([]);
  expect(request).not.toHaveBeenCalled();
});

it("throws the dump away when maintenance starts during the export", async () => {
  const { bucket, objects } = fakeBucket();
  let paused = false;
  const request = (async (url: string) => {
    paused = true;
    return String(url).startsWith("https://api.cloudflare.com/")
      ? Response.json({ result: READY })
      : new Response(DUMP);
  }) as unknown as typeof fetch;
  await expect(saveDump({ ...config, paused: () => paused }, bucket, ["daily/x"], request, 0)).rejects.toThrow(
    "Maintenance started",
  );
  expect(objects.size).toBe(0);
});

const streamOf = (chunks: string[]) => {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
};

const apiWithResponse = (makeResponse: () => Response) =>
  vi.fn(async (url: string | URL | Request) =>
    String(url).startsWith("https://api.cloudflare.com/") ? Response.json({ result: READY }) : makeResponse(),
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

/** Builds a SQL dump whose gzip output spans multiple small test parts. */
function largeDump(rows = 200): string {
  const lines = ["PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE t (id INTEGER, v TEXT);\n"];
  let x = 0x12345678;
  for (let i = 0; i < rows; i++) {
    let payload = "";
    for (let j = 0; j < 24; j++) {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      payload += (x % 36).toString(36);
    }
    lines.push(`INSERT INTO t VALUES(${i},'${payload}');\n`);
  }
  return lines.join("");
}

it("validates PRAGMA across split chunks and rejects short or null bodies", async () => {
  const { bucket, objects } = fakeBucket();
  const splitValid = apiWithResponse(
    () => new Response(streamOf(["P", "R", "AG", "MA", " defer_foreign_keys=TRUE;\nCREATE TABLE a (id INTEGER);\n"])),
  );
  expect(await save(bucket, ["daily/ok"], splitValid)).toEqual(["daily/ok"]);
  expect(gunzipSync(Buffer.from(objects.get("daily/ok")!)).toString()).toBe(DUMP);

  const splitBad = apiWithResponse(() => new Response(streamOf(["PR", "AG", "XX", ";\n"])));
  await expect(save(bucket, ["daily/bad"], splitBad)).rejects.toThrow("isn't SQL");

  const shortStream = apiWithResponse(() => new Response(streamOf(["PR", "AGM"])));
  await expect(save(bucket, ["daily/short"], shortStream)).rejects.toThrow("isn't SQL");

  const nullBody = apiWithResponse(() => new Response(null));
  await expect(save(bucket, ["daily/null"], nullBody)).rejects.toThrow("isn't SQL");

  expect([...objects.keys()]).toEqual(["daily/ok"]);
});

it("streams res.body without calling res.arrayBuffer()", async () => {
  const { bucket, objects } = fakeBucket();
  let arrayBufferSpy: ReturnType<typeof vi.spyOn> | undefined;
  const request = apiWithResponse(() => {
    const res = new Response(streamOf([DUMP]));
    arrayBufferSpy = vi.spyOn(res, "arrayBuffer");
    return res;
  });
  expect(await save(bucket, ["daily/streamed"], request)).toEqual(["daily/streamed"]);
  expect(arrayBufferSpy).not.toHaveBeenCalled();
  expect(gunzipSync(Buffer.from(objects.get("daily/streamed")!)).toString()).toBe(DUMP);
});

it("chunks dumps larger than the part threshold into uniform multipart uploads", async () => {
  const sql = largeDump();
  const { bucket, objects, metadata, multipart, getPutCalls } = fakeBucket();
  const keys = ["daily/2027-02-01.sql.gz", "monthly/2027-02.sql.gz"];
  const partBytes = 256;

  expect(await saveDump(config, bucket, keys, api([READY], sql), 0, partBytes)).toEqual(keys);
  expect(getPutCalls()).toBe(0);
  expect(multipart).toHaveLength(2);

  for (const upload of multipart) {
    expect(upload.completed).toBe(true);
    expect(upload.aborted).toBe(false);
    expect(upload.httpMetadata).toEqual({ contentType: "application/gzip" });
    const partSizes = [...upload.parts.entries()].sort((a, b) => a[0] - b[0]).map(([, bytes]) => bytes.byteLength);
    expect(partSizes.length).toBeGreaterThanOrEqual(3);
    for (const size of partSizes.slice(0, -1)) expect(size).toBe(partBytes);
    expect(partSizes.at(-1)!).toBeGreaterThan(0);
    expect(partSizes.at(-1)!).toBeLessThanOrEqual(partBytes);
  }

  for (const key of keys) {
    expect(metadata.get(key)).toEqual({ contentType: "application/gzip" });
    expect(gunzipSync(Buffer.from(objects.get(key)!)).toString()).toBe(sql);
  }

  // At or below the exact threshold, saveDump uses a single put instead of multipart.
  const exactSize = objects.get(keys[0]!)!.byteLength;
  const small = fakeBucket();
  expect(await saveDump(config, small.bucket, ["daily/exact"], api([READY], sql), 0, exactSize)).toEqual([
    "daily/exact",
  ]);
  expect(small.getPutCalls()).toBe(1);
  expect(small.multipart).toHaveLength(0);
  expect(small.metadata.get("daily/exact")).toEqual({ contentType: "application/gzip" });
});

it("aborts all open multipart uploads when maintenance starts or an error occurs", async () => {
  const sql = largeDump();
  const keys = ["daily/a", "monthly/a"];
  const partBytes = 256;

  // 1. Maintenance starts after part 1 has been uploaded.
  {
    const { bucket, objects, multipart } = fakeBucket();
    let paused = false;
    const origCreate = bucket.createMultipartUpload.bind(bucket);
    bucket.createMultipartUpload = async (key, options) => {
      const upload = await origCreate(key, options);
      const origUploadPart = upload.uploadPart.bind(upload);
      upload.uploadPart = async (partNumber, value) => {
        const res = await origUploadPart(partNumber, value);
        if (partNumber === 1) paused = true;
        return res;
      };
      return upload;
    };
    await expect(
      saveDump({ ...config, paused: () => paused }, bucket, keys, api([READY], sql), 0, partBytes),
    ).rejects.toThrow("Maintenance started");
    expect(multipart).toHaveLength(2);
    expect(multipart.every((u) => u.aborted && !u.completed)).toBe(true);
    expect(objects.size).toBe(0);
  }

  // 2. Stream fails after part 1 has been uploaded.
  {
    const { bucket, objects, multipart } = fakeBucket();
    const part1Uploaded = deferred();
    const origCreate = bucket.createMultipartUpload.bind(bucket);
    bucket.createMultipartUpload = async (key, options) => {
      const upload = await origCreate(key, options);
      const origUploadPart = upload.uploadPart.bind(upload);
      upload.uploadPart = async (partNumber, value) => {
        const res = await origUploadPart(partNumber, value);
        if (partNumber === 1) part1Uploaded.resolve();
        return res;
      };
      return upload;
    };
    const encoder = new TextEncoder();
    const bigChunk = encoder.encode(largeDump(1500));
    let sent = false;
    const failingStream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(bigChunk);
          return;
        }
        await part1Uploaded.promise;
        controller.error(new Error("stream broke"));
      },
    });
    await expect(
      saveDump(
        config,
        bucket,
        keys,
        apiWithResponse(() => new Response(failingStream)),
        0,
        partBytes,
      ),
    ).rejects.toThrow("stream broke");
    expect(multipart).toHaveLength(2);
    expect(multipart.every((u) => u.aborted && !u.completed)).toBe(true);
    expect(objects.size).toBe(0);
  }

  // 3. uploadPart fails for one key on part 2.
  {
    const { bucket, objects, multipart } = fakeBucket();
    const origCreate = bucket.createMultipartUpload.bind(bucket);
    bucket.createMultipartUpload = async (key, options) => {
      const upload = await origCreate(key, options);
      const origUploadPart = upload.uploadPart.bind(upload);
      upload.uploadPart = async (partNumber, value) => {
        if (key === keys[1] && partNumber === 2) throw new Error("part upload failed");
        return origUploadPart(partNumber, value);
      };
      return upload;
    };
    await expect(saveDump(config, bucket, keys, api([READY], sql), 0, partBytes)).rejects.toThrow("part upload failed");
    expect(multipart).toHaveLength(2);
    expect(multipart.every((u) => u.aborted && !u.completed)).toBe(true);
    expect(objects.size).toBe(0);
  }
});

it("runs head and put calls concurrently across keys", async () => {
  const { bucket, objects } = fakeBucket();
  const keys = ["daily/concurrent", "monthly/concurrent"];

  const barrier = (count: number) => {
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return async () => {
      if (++arrived === count) release();
      await gate;
    };
  };

  const headGate = barrier(2);
  const putGate = barrier(2);
  const origHead = bucket.head.bind(bucket);
  const origPut = bucket.put.bind(bucket);

  bucket.head = async (key) => {
    await headGate();
    return origHead(key);
  };
  bucket.put = (async (key: string, value: ArrayBuffer | ArrayBufferView, options?: R2PutOptions) => {
    await putGate();
    return origPut(key, value, options);
  }) as typeof bucket.put;

  expect(await save(bucket, keys, api([READY]))).toEqual(keys);
  for (const key of keys) expect(gunzipSync(Buffer.from(objects.get(key)!)).toString()).toBe(DUMP);
});

it("backs up the database the app uses", () => {
  const appDatabase = appConfig().env.DB?.id;
  expect(appDatabase).toBeTruthy();
  expect(text(backupConfig(), "DATABASE_ID")).toBe(appDatabase);
  expect(backupConfig().env.DB?.id).toBe(appDatabase);
  expect(backupConfig().env.DB?.name).toBe(appConfig().env.DB?.name);
});

const EXPORT = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE bags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, order_id INTEGER REFERENCES orders(id)); -- it's late
INSERT INTO "bags" ("id","name","order_id") VALUES(7,'Sey; "it''s"
-- not a comment',3);
CREATE TABLE sellers (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, seller_id INTEGER REFERENCES sellers(id));
INSERT INTO "orders" ("id","seller_id") VALUES(3,1);
INSERT INTO "sellers" ("id","name") VALUES(1,'Sey');
CREATE TABLE log (note TEXT);
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('bags',42);
CREATE TRIGGER bags_log AFTER INSERT ON bags BEGIN INSERT INTO log VALUES('a'); INSERT INTO log VALUES('b'); END;
`;

it("reorders a dump so parent rows load first", () => {
  const load = (sql: string) => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    for (const statement of splitStatements(sql)) db.exec(statement);
    return db;
  };
  expect(() => load(EXPORT)).toThrow(/no such table/);

  const db = load(reorderDump(EXPORT));
  expect(db.prepare("SELECT name, order_id FROM bags").get()).toEqual({
    name: 'Sey; "it\'s"\n-- not a comment',
    order_id: 3,
  });
  expect(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'bags'").get()).toEqual({ seq: 42 });
  expect(db.prepare("SELECT count(*) n FROM log").get()).toEqual({ n: 0 });
  db.exec("INSERT INTO bags (name) VALUES ('new')");
  expect(db.prepare("SELECT count(*) n FROM log").get()).toEqual({ n: 2 });
});

it("refuses a truncated dump", () => {
  expect(() => reorderDump(EXPORT.slice(0, -10))).toThrow();
});

describe("backup worker cron and workflow", () => {
  let d1: Awaited<ReturnType<typeof localD1>>;
  beforeAll(async () => {
    d1 = await localD1();
  }, 60_000);
  afterAll(() => d1?.dispose());

  const usageGraphql = (emailsSent = 10) => {
    const account: Record<string, unknown> = {
      d1Storage: [{ max: { databaseSizeBytes: 1024 } }],
      r2Storage: [{ max: { payloadSize: 1024, metadataSize: 128 } }],
    };
    for (let i = 0; i < 5; i++) {
      account[`d1_${i}`] = [{ sum: { rowsRead: 100, rowsWritten: 10 } }];
      account[`r2_${i}`] = [{ sum: { requests: 10 }, dimensions: { actionType: "GetObject" } }];
      account[`email_${i}`] = [{ count: i === 0 ? emailsSent : 0 }];
    }
    return Response.json({ data: { viewer: { accounts: [account] } } });
  };

  it("fetch returns 404 and scheduled() starts the backup workflow for non-usage crons", async () => {
    const res = backupWorker.fetch();
    expect(res.status).toBe(404);

    const create = vi.fn(async () => ({ id: "run-1" }));
    const fetchMock = vi.fn(async () => {
      throw new Error("should not fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      await backupWorker.scheduled(
        { cron: "30 7 * * *", scheduledTime: Date.parse("2027-02-01T07:30:00Z") } as never,
        { BACKUP: { create } } as never,
      );
      expect(create).toHaveBeenCalledOnce();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("usage cron stays silent about email limits when EMAIL_LIMITS_TOKEN is unset", async () => {
    await d1.reset();
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      urls.push(href);
      if (href === "https://api.cloudflare.com/client/v4/graphql") return usageGraphql();
      throw new Error(`Unexpected fetch: ${href}`);
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetchMock);
    try {
      await backupWorker.scheduled(
        { cron: "15 * * * *", scheduledTime: Date.parse("2027-02-01T07:15:00Z") } as never,
        {
          DB: d1.db,
          ACCOUNT_ID: "acc",
          D1_EXPORT_TOKEN: "tok",
          EMAIL: { send: vi.fn() },
          OWNER_EMAIL: "owner@example.com",
          MAIL_FROM: "no-reply@example.com",
          ORIGIN: "https://a.example",
          ACTIVITYSMITH_API_KEY: "test-key",
        } as never,
      );
      expect(urls).toEqual(["https://api.cloudflare.com/client/v4/graphql"]);
      const entries = logSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            level: "info",
            event: "backup.email_limits_skipped",
            worker: "offroast-backup",
          }),
        ]),
      );
    } finally {
      vi.unstubAllGlobals();
      logSpy.mockRestore();
    }
  });

  it("checkEmailLimits() starts, updates, and ends the quota Live Activity across alert and recovery", async () => {
    await d1.reset();
    const liveCalls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
    let currentLimits = {
      quota: { value: 100, unit: "day" },
      usage: { sent: 80, over_quota: false, resets_at: "2027-02-02T00:00:00Z" },
    };

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const href = String(url);
      if (href === "https://api.cloudflare.com/client/v4/graphql") return usageGraphql();
      if (href === "https://api.cloudflare.com/client/v4/accounts/acc/email/sending/limits") {
        return Response.json({ result: currentLimits });
      }
      if (href.startsWith("https://activitysmith.com/api/live-activity/stream/")) {
        liveCalls.push({
          method: init?.method ?? "GET",
          url: href,
          body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined,
        });
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${href}`);
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetchMock);
    const runUsageCron = () =>
      backupWorker.scheduled(
        { cron: "15 * * * *", scheduledTime: Date.parse("2027-02-01T07:15:00Z") } as never,
        {
          DB: d1.db,
          ACCOUNT_ID: "acc",
          D1_EXPORT_TOKEN: "tok",
          EMAIL_LIMITS_TOKEN: "limits-tok",
          EMAIL: { send: vi.fn() },
          OWNER_EMAIL: "owner@example.com",
          MAIL_FROM: "no-reply@example.com",
          ORIGIN: "https://a.example",
          ACTIVITYSMITH_API_KEY: "test-key",
        } as never,
      );
    const activeSetting = () =>
      d1.db
        .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'live_activity:offroast-email-quota'")
        .first<string>("value");

    try {
      // 1. At >= 75% reserve threshold: starts Live Activity and marks it active in D1.
      await runUsageCron();
      expect(liveCalls).toHaveLength(1);
      expect(liveCalls[0]).toMatchObject({
        method: "PUT",
        url: "https://activitysmith.com/api/live-activity/stream/offroast-email-quota",
        body: {
          content_state: {
            title: "Off Roast Email Quota",
            subtitle: "Sign-ups paused at 75% reserve",
            type: "metrics",
            metrics: [
              { label: "Used", value: 80, unit: "%" },
              { label: "Sent", value: 80 },
            ],
          },
          metadata: { sent: 80, quota: 100, over_quota: false },
        },
      });
      expect(await activeSetting()).toBe("1");

      // 2. Over quota: updates Live Activity with limit reached subtitle.
      currentLimits = {
        quota: { value: 100, unit: "day" },
        usage: { sent: 100, over_quota: true, resets_at: "2027-02-02T00:00:00Z" },
      };
      await runUsageCron();
      expect(liveCalls).toHaveLength(2);
      expect(liveCalls[1]).toMatchObject({
        method: "PUT",
        body: {
          content_state: { subtitle: "Limit reached" },
          metadata: { sent: 100, quota: 100, over_quota: true },
        },
      });
      expect(await activeSetting()).toBe("1");

      // 3. Recovery below 75%: ends Live Activity and removes active marker.
      currentLimits = {
        quota: { value: 100, unit: "day" },
        usage: { sent: 20, over_quota: false, resets_at: "2027-02-02T00:00:00Z" },
      };
      await runUsageCron();
      expect(liveCalls).toHaveLength(3);
      expect(liveCalls[2]).toEqual({
        method: "DELETE",
        url: "https://activitysmith.com/api/live-activity/stream/offroast-email-quota",
        body: undefined,
      });
      expect(await activeSetting()).toBeNull();

      // 4. Staying below 75% when already inactive does not call DELETE again.
      await runUsageCron();
      expect(liveCalls).toHaveLength(3);
    } finally {
      vi.unstubAllGlobals();
      logSpy.mockRestore();
    }
  });

  it("usage cron isolates email-limits failures and emailOwner ignores notifyOperator errors while throwing on email failure", async () => {
    await d1.reset();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    let limitsStatus = 500;
    let notifyStatus = 200;
    let emailsSent = 10;
    const notifications: Record<string, unknown>[] = [];

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const href = String(url);
      if (href === "https://api.cloudflare.com/client/v4/graphql") return usageGraphql(emailsSent);
      if (href === "https://api.cloudflare.com/client/v4/accounts/acc/email/sending/limits") {
        return new Response("upstream error", { status: limitsStatus });
      }
      if (href === "https://activitysmith.com/api/push-notification") {
        if (init?.body) notifications.push(JSON.parse(init.body as string) as Record<string, unknown>);
        return new Response(null, { status: notifyStatus });
      }
      throw new Error(`Unexpected fetch: ${href}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const runUsageCron = (send: ReturnType<typeof vi.fn>) =>
      backupWorker.scheduled(
        { cron: "15 * * * *", scheduledTime: Date.parse("2027-02-01T07:15:00Z") } as never,
        {
          DB: d1.db,
          ACCOUNT_ID: "acc",
          D1_EXPORT_TOKEN: "tok",
          EMAIL_LIMITS_TOKEN: "limits-tok",
          EMAIL: { send },
          OWNER_EMAIL: "owner@example.com",
          MAIL_FROM: "no-reply@example.com",
          ORIGIN: "https://a.example",
          ACTIVITYSMITH_API_KEY: "test-key",
        } as never,
      );

    try {
      // 1. Failing email-limits API is caught and logged without aborting the usage cron.
      await runUsageCron(vi.fn(async () => ({})));
      const errEntries = errSpy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      expect(errEntries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            level: "error",
            event: "email_limits_check_failed",
            worker: "offroast-backup",
            reason: "The email limits API returned HTTP 500",
          }),
        ]),
      );

      // 2. Usage over plan triggers emailOwner: notifyOperator errors are ignored when EMAIL.send succeeds.
      limitsStatus = 500;
      notifyStatus = 500;
      emailsSent = 3500;
      const sendOk = vi.fn(async () => ({}));
      await runUsageCron(sendOk);
      expect(sendOk).toHaveBeenCalledOnce();
      expect(notifications).toHaveLength(1);
      expect(notifications[0]).toMatchObject({
        title: "Off Roast went over its Cloudflare plan",
        metadata: { category: "usage" },
      });

      // 3. When EMAIL.send fails, emailOwner throws even if notifyOperator succeeds.
      await d1.reset();
      notifyStatus = 200;
      const sendFail = vi.fn(async () => {
        throw new Error("mail transport down");
      });
      await expect(runUsageCron(sendFail)).rejects.toThrow("mail transport down");
    } finally {
      vi.unstubAllGlobals();
      errSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("BackupWorkflow.run() reports Live Activity steps on success and skips them when ACTIVITYSMITH_API_KEY is unset", async () => {
    const runWorkflow = async (apiKey?: string) => {
      const { bucket, objects } = fakeBucket();
      const steps: string[] = [];
      const activityCalls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
      const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const href = String(url);
        if (href.startsWith("https://api.cloudflare.com/")) return Response.json({ result: READY });
        if (href === "https://dump.test/x") return new Response(DUMP);
        if (href.startsWith("https://activitysmith.com/api/")) {
          activityCalls.push({
            method: init?.method ?? "GET",
            url: href,
            body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined,
          });
          return new Response(null, { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${href}`);
      });
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      vi.stubGlobal("fetch", fetchMock);
      try {
        const env = {
          ACCOUNT_ID: "acc",
          DATABASE_ID: "db",
          D1_EXPORT_TOKEN: "tok",
          DUMPS: bucket,
          OFFSITE: "0",
          EMAIL: { send: vi.fn() },
          OWNER_EMAIL: "owner@example.com",
          MAIL_FROM: "no-reply@example.com",
          ORIGIN: "https://a.example",
          ...(apiKey !== undefined ? { ACTIVITYSMITH_API_KEY: apiKey } : {}),
        };
        const flow = Object.assign(new (BackupWorkflow as unknown as new () => BackupWorkflow)(), { env });
        const step = {
          do: async (name: string, ...rest: unknown[]) => {
            steps.push(name);
            return (rest.at(-1) as () => unknown)();
          },
        };
        await flow.run({ timestamp: new Date("2027-02-01T07:30:00Z") } as never, step as never);
        return { steps, activityCalls, objects };
      } finally {
        vi.unstubAllGlobals();
        logSpy.mockRestore();
      }
    };

    const withAlerts = await runWorkflow("test-key");
    expect(withAlerts.steps).toEqual([
      "Notify backup step 1",
      "Save the dump",
      "Notify backup step 2",
      "Notify backup step 3",
      "Finish backup Live Activity",
    ]);
    expect(withAlerts.activityCalls.map((c) => [c.method, c.body?.content_state])).toEqual([
      [
        "PUT",
        {
          title: "Off Roast Backup",
          subtitle: "Exporting D1 database",
          type: "segmented_progress",
          current_step: 1,
          number_of_steps: 4,
          color: "orange",
        },
      ],
      [
        "PUT",
        {
          title: "Off Roast Backup",
          subtitle: "Saving removal list",
          type: "segmented_progress",
          current_step: 2,
          number_of_steps: 4,
          color: "orange",
        },
      ],
      [
        "PUT",
        {
          title: "Off Roast Backup",
          subtitle: "Checking off-site copy",
          type: "segmented_progress",
          current_step: 3,
          number_of_steps: 4,
          color: "orange",
        },
      ],
      [
        "PUT",
        {
          title: "Off Roast Backup",
          subtitle: "Backup complete",
          type: "segmented_progress",
          current_step: 4,
          number_of_steps: 4,
          color: "orange",
        },
      ],
      ["DELETE", undefined],
    ]);
    expect([...withAlerts.objects.keys()]).toEqual(["daily/2027-02-01.sql.gz", "monthly/2027-02.sql.gz"]);

    const withoutAlerts = await runWorkflow("   ");
    expect(withoutAlerts.steps).toEqual(["Save the dump"]);
    expect(withoutAlerts.activityCalls).toEqual([]);
  });

  it("BackupWorkflow.run() ends Live Activity and alerts the owner on dump failure and off-site copy failure", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      // 1. D1 dump failure ends Live Activity, sends failure email + push alert, and rethrows.
      {
        const { bucket } = fakeBucket();
        const steps: string[] = [];
        const activityCalls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
        const send = vi.fn(async () => ({}));
        vi.stubGlobal(
          "fetch",
          vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
            const href = String(url);
            if (href.startsWith("https://api.cloudflare.com/")) return new Response("fail", { status: 500 });
            if (href.startsWith("https://activitysmith.com/api/")) {
              activityCalls.push({
                method: init?.method ?? "GET",
                url: href,
                body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined,
              });
              return new Response(null, { status: 200 });
            }
            throw new Error(`Unexpected fetch: ${href}`);
          }),
        );
        const env = {
          ACCOUNT_ID: "acc",
          DATABASE_ID: "db",
          D1_EXPORT_TOKEN: "tok",
          DUMPS: bucket,
          OFFSITE: "0",
          EMAIL: { send },
          OWNER_EMAIL: "owner@example.com",
          MAIL_FROM: "no-reply@example.com",
          ORIGIN: "https://a.example",
          ACTIVITYSMITH_API_KEY: "test-key",
        };
        const flow = Object.assign(new (BackupWorkflow as unknown as new () => BackupWorkflow)(), { env });
        const step = {
          do: async (name: string, ...rest: unknown[]) => {
            steps.push(name);
            return (rest.at(-1) as () => unknown)();
          },
        };
        await expect(flow.run({ timestamp: new Date("2027-02-01T07:30:00Z") } as never, step as never)).rejects.toThrow(
          "D1 export returned HTTP 500",
        );

        expect(steps).toEqual([
          "Notify backup step 1",
          "Save the dump",
          "Notify backup step 2",
          "End backup Live Activity after dump failure",
          "Email the owner",
        ]);
        expect(send).toHaveBeenCalledOnce();
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ subject: "Off Roast backup failed" }));
        expect(activityCalls.at(-2)).toEqual({
          method: "DELETE",
          url: "https://activitysmith.com/api/live-activity/stream/offroast-backup",
          body: undefined,
        });
        expect(activityCalls.at(-1)).toMatchObject({
          method: "POST",
          url: "https://activitysmith.com/api/push-notification",
          body: {
            title: "Off Roast backup failed",
            metadata: { category: "backups", dump_key: "daily/2027-02-01.sql.gz", stage: "d1_dump" },
          },
        });
      }

      // 2. Off-site failure (missing B2_UPLOAD_KEY) ends Live Activity, sends off-site alert, and rethrows.
      {
        const { bucket } = fakeBucket();
        const steps: string[] = [];
        const activityCalls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
        const send = vi.fn(async () => ({}));
        vi.stubGlobal(
          "fetch",
          vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
            const href = String(url);
            if (href.startsWith("https://api.cloudflare.com/")) return Response.json({ result: READY });
            if (href === "https://dump.test/x") return new Response(DUMP);
            if (href.startsWith("https://activitysmith.com/api/")) {
              activityCalls.push({
                method: init?.method ?? "GET",
                url: href,
                body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined,
              });
              return new Response(null, { status: 200 });
            }
            throw new Error(`Unexpected fetch: ${href}`);
          }),
        );
        const env = {
          ACCOUNT_ID: "acc",
          DATABASE_ID: "db",
          D1_EXPORT_TOKEN: "tok",
          DUMPS: bucket,
          OFFSITE: "1",
          EMAIL: { send },
          OWNER_EMAIL: "owner@example.com",
          MAIL_FROM: "no-reply@example.com",
          ORIGIN: "https://a.example",
          ACTIVITYSMITH_API_KEY: "test-key",
        };
        const flow = Object.assign(new (BackupWorkflow as unknown as new () => BackupWorkflow)(), { env });
        const step = {
          do: async (name: string, ...rest: unknown[]) => {
            steps.push(name);
            return (rest.at(-1) as () => unknown)();
          },
        };
        await expect(flow.run({ timestamp: new Date("2027-02-01T07:30:00Z") } as never, step as never)).rejects.toThrow(
          "B2_UPLOAD_KEY isn't set",
        );

        expect(steps).toEqual([
          "Notify backup step 1",
          "Save the dump",
          "Notify backup step 2",
          "Notify backup step 3",
          "End backup Live Activity after off-site failure",
          "Email the owner about the off-site copy",
        ]);
        expect(send).toHaveBeenCalledOnce();
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ subject: "Off Roast's off-site backup failed" }));
        expect(activityCalls.at(-2)).toEqual({
          method: "DELETE",
          url: "https://activitysmith.com/api/live-activity/stream/offroast-backup",
          body: undefined,
        });
        expect(activityCalls.at(-1)).toMatchObject({
          method: "POST",
          url: "https://activitysmith.com/api/push-notification",
          body: {
            title: "Off Roast's off-site backup failed",
            metadata: { category: "backups", dump_key: "daily/2027-02-01.sql.gz", stage: "offsite_copy" },
          },
        });
      }
    } finally {
      vi.unstubAllGlobals();
      errSpy.mockRestore();
      logSpy.mockRestore();
    }
  });
});
