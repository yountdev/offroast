import { gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { reorderDump, splitStatements } from "../scripts/restore/reorder-dump.mjs";
import { dumpKeys, saveDump } from "../workers/backup/dump";
import { appConfig, backupConfig, text } from "./helpers/config";
import { deferred } from "./helpers/timing";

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
