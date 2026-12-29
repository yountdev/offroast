import { DatabaseSync } from "node:sqlite";
import type { APIContext } from "astro";
import { beforeEach, expect, test, vi } from "vitest";
import { dataContext } from "../src/lib/data-context";
import { LIMITS } from "../src/lib/limits";
import {
  removeBagImage,
  scrapeAndStoreBagImage,
  storeBagImageBytes,
  storeBagImageFromUrl,
} from "../src/lib/scrape-image";
import { createConcurrencyBarrier, deferred } from "./helpers/timing";

const { get, put, del, batch, first, run, bind, prepare, waitUntil } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  batch: vi.fn(),
  first: vi.fn(),
  run: vi.fn(),
  bind: vi.fn(),
  prepare: vi.fn(),
  waitUntil: vi.fn(),
}));

const defaultBatch = () => [
  { results: [{ image_key: null }] },
  { results: [] },
  { results: [{ value: 1 }] },
  { results: [{ n: 0 }] },
];

vi.mock("cloudflare:workers", () => {
  prepare.mockImplementation((sql: string) => {
    const stmt = {
      sql,
      bind: (...args: unknown[]) => {
        bind(sql, ...args);
        return { ...stmt, args };
      },
      first,
      run,
    };
    return stmt;
  });
  return {
    env: {
      DB: { prepare, batch },
      BACKUPS: { get, put, delete: del },
    },
    waitUntil,
  };
});

const { GET, POST } = await import("../src/pages/api/bags/[id]/image");

const MB = 1024 * 1024;
beforeEach(() => {
  get.mockReset().mockResolvedValue(null);
  put.mockReset().mockResolvedValue(undefined);
  del.mockReset().mockResolvedValue(undefined);
  batch.mockReset().mockImplementation(async () => defaultBatch());
  first.mockReset().mockResolvedValue({ image_key: null, n: 0 });
  run.mockReset().mockResolvedValue({ meta: { changes: 1 } });
  bind.mockReset();
  prepare.mockClear();
  waitUntil.mockReset();
});

function photo(size: number) {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xda, 0, 2]);
  bytes.set([0xff, 0xd9], size - 2);
  const form = new FormData();
  form.set("file", new File([bytes], "a rather long photo name from a phone.jpg", { type: "image/jpeg" }));
  return new Request("https://coffee.example.com/api/bags/1/image", { method: "POST", body: form });
}

const send = (request: Request, id = "1") =>
  POST({ params: { id }, request, locals: { session: { userId: 1 } } } as unknown as APIContext) as Promise<Response>;

async function declared(request: Request) {
  const body = await request.arrayBuffer();
  return new Request(request.url, {
    method: "POST",
    body,
    headers: { "Content-Type": request.headers.get("Content-Type")!, "Content-Length": String(body.byteLength) },
  });
}

test.each([1024, 5 * MB - 1, 5 * MB])("takes a photo of %i bytes", async (size) => {
  for (const request of [photo(size), await declared(photo(size))]) {
    const res = await send(request);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { image_key: string }).image_key).toMatch(/^users\/1\/images\/bags\/1-/);
  }
  expect(put).toHaveBeenCalledTimes(2);
});

test("refuses a photo over 5 MB, with or without a declared length", async () => {
  for (const size of [5 * MB + 1, 6 * MB]) {
    for (const request of [photo(size), await declared(photo(size))]) {
      const res = await send(request);
      expect(res.status).toBe(413);
      expect(await res.text()).toBe("Image must be under 5 MB.");
    }
  }
  expect(put).not.toHaveBeenCalled();
});

test("stops reading an endless upload", async () => {
  let sent = 0;
  const body = new ReadableStream({
    pull(c) {
      sent += MB;
      c.enqueue(new Uint8Array(MB));
    },
  });
  const request = new Request("https://coffee.example.com/api/bags/1/image", {
    method: "POST",
    body,
    headers: { "Content-Type": "multipart/form-data; boundary=x" },
    duplex: "half",
  } as RequestInit);
  expect((await send(request)).status).toBe(413);
  expect(sent).toBeLessThan(10 * MB);
});

test("returns 400 for a malformed multipart payload", async () => {
  const request = new Request("https://coffee.example.com/api/bags/1/image", {
    method: "POST",
    body: "not valid multipart data",
    headers: { "Content-Type": "multipart/form-data; boundary=missing-boundary" },
  });
  const res = await send(request);
  expect(res.status).toBe(400);
  expect(put).not.toHaveBeenCalled();
});

test("batches preflight D1 queries into one 4-statement batch and skips duplicate quota query", async () => {
  const res = await send(photo(1024));
  expect(res.status).toBe(200);
  expect(batch).toHaveBeenCalledTimes(1);
  expect(batch.mock.calls[0][0]).toHaveLength(4);
  expect(batch.mock.calls[0][0][2].sql).toContain("WHERE EXISTS (SELECT 1 FROM bags WHERE user_id = ? AND id = ?)");
  expect(batch.mock.calls[0][0][2].args.slice(1)).toEqual([1, 1]);
  expect(first).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledTimes(1);
});

test("returns 404 when the bag does not exist", async () => {
  batch.mockResolvedValueOnce([{ results: [] }, { results: [] }, { results: [{ value: 1 }] }, { results: [{ n: 0 }] }]);
  const res = await send(photo(1024));
  expect(res.status).toBe(404);
  expect(put).not.toHaveBeenCalled();
});

test("returns 503 when service mode is read_only", async () => {
  batch.mockResolvedValueOnce([
    { results: [{ image_key: null }] },
    { results: [{ value: "read_only" }] },
    { results: [{ value: 1 }] },
    { results: [{ n: 0 }] },
  ]);
  const res = await send(photo(1024));
  expect(res.status).toBe(503);
  expect(put).not.toHaveBeenCalled();
});

test("returns 429 when hourly write limit is exceeded", async () => {
  batch.mockResolvedValueOnce([
    { results: [{ image_key: null }] },
    { results: [] },
    { results: [{ value: LIMITS.writesPerHour + 1 }] },
    { results: [{ n: 0 }] },
  ]);
  const res = await send(photo(1024));
  expect(res.status).toBe(429);
  expect(put).not.toHaveBeenCalled();
});

test("enforces image byte quota using the batched sum without an extra D1 query", async () => {
  batch.mockResolvedValueOnce([
    { results: [{ image_key: null }] },
    { results: [] },
    { results: [{ value: 1 }] },
    { results: [{ n: LIMITS.imageBytes - 512 }] },
  ]);
  const res = await send(photo(1024));
  expect(res.status).toBe(400);
  expect(await res.text()).toContain("photo storage");
  expect(first).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
});

test("defers oldKey R2 deletion via waitUntil when replacing a photo", async () => {
  let resolveDelete!: () => void;
  let deleteDone = false;
  del.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resolveDelete = () => {
          deleteDone = true;
          resolve();
        };
      }),
  );
  batch.mockResolvedValueOnce([
    { results: [{ image_key: "users/1/images/bags/1-old.jpg" }] },
    { results: [] },
    { results: [{ value: 1 }] },
    { results: [{ n: 0 }] },
  ]);

  const res = await send(photo(1024));
  expect(res.status).toBe(200);
  expect(del).toHaveBeenCalledWith("users/1/images/bags/1-old.jpg");
  expect(waitUntil).toHaveBeenCalledTimes(1);
  // Response completed before the deferred R2 delete finished.
  expect(deleteDone).toBe(false);

  resolveDelete();
  await waitUntil.mock.calls[0][0];
  expect(deleteDone).toBe(true);
});

test("falls back to awaiting oldKey R2 deletion when defer is omitted", async () => {
  let deleteDone = false;
  const deleteStarted = deferred();
  const deleteGate = deferred();
  const bucket = {
    put: vi.fn(async () => {}),
    delete: vi.fn(async () => {
      deleteStarted.resolve();
      await deleteGate.promise;
      deleteDone = true;
    }),
  } as unknown as R2Bucket;
  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => ({ n: 0 }),
        run: async () => ({ meta: { changes: 1 } }),
      }),
    }),
  } as unknown as D1Database;

  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]).buffer;
  const pending = storeBagImageBytes(bucket, db, 1, 1, bytes, "image/jpeg", "users/1/images/bags/1-old.jpg");
  await deleteStarted.promise;
  expect(bucket.delete).toHaveBeenCalledWith("users/1/images/bags/1-old.jpg");
  expect(deleteDone).toBe(false);
  deleteGate.resolve();
  const res = await pending;
  expect(res.ok).toBe(true);
  expect(deleteDone).toBe(true);
});

test("bounded 4-way concurrency uploads 20 photos with 1 preflight batch each", async () => {
  const barrier = createConcurrencyBarrier(4);
  batch.mockImplementation(async () => {
    await barrier.wait();
    return defaultBatch();
  });
  put.mockImplementation(async () => {});
  run.mockImplementation(async () => ({ meta: { changes: 1 } }));

  const ids = Array.from({ length: 20 }, (_, i) => String(i + 1));
  let inFlight = 0;
  let maxInFlight = 0;
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        const res = await send(photo(1024), id);
        expect(res.status).toBe(200);
      } finally {
        inFlight--;
      }
    }
  };

  await Promise.all(Array.from({ length: 4 }, worker));
  expect(maxInFlight).toBe(4);
  expect(batch).toHaveBeenCalledTimes(20);
  expect(first).not.toHaveBeenCalled();
  expect(put).toHaveBeenCalledTimes(20);
});

const SAMPLE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);

function mockStorageDb() {
  return {
    prepare: () => ({
      bind: () => ({
        first: async () => ({ n: 0, value: 1 }),
        run: async () => ({ meta: { changes: 1 } }),
      }),
    }),
  } as unknown as D1Database;
}

test("storeBagImageFromUrl defers oldKey R2 deletion when options.defer is provided and awaits when omitted", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(SAMPLE_JPEG, { headers: { "Content-Type": "image/jpeg" } })),
  );
  try {
    let resolveDelete!: () => void;
    let deleteDone = false;
    const defer = vi.fn();
    const bucket = {
      put: vi.fn(async () => {}),
      delete: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveDelete = () => {
              deleteDone = true;
              resolve();
            };
          }),
      ),
    } as unknown as R2Bucket;

    const deferredRes = await storeBagImageFromUrl(
      bucket,
      mockStorageDb(),
      1,
      1,
      "https://roaster.example/photo.jpg",
      "users/1/images/bags/1-old.jpg",
      undefined,
      { defer },
    );
    expect(deferredRes.ok).toBe(true);
    expect(bucket.delete).toHaveBeenCalledWith("users/1/images/bags/1-old.jpg");
    expect(defer).toHaveBeenCalledTimes(1);
    expect(deleteDone).toBe(false);

    resolveDelete();
    await defer.mock.calls[0][0];
    expect(deleteDone).toBe(true);

    let awaitedDone = false;
    const syncDeleteStarted = deferred();
    const syncDeleteGate = deferred();
    const syncBucket = {
      put: vi.fn(async () => {}),
      delete: vi.fn(async () => {
        syncDeleteStarted.resolve();
        await syncDeleteGate.promise;
        awaitedDone = true;
      }),
    } as unknown as R2Bucket;
    const pendingSync = storeBagImageFromUrl(
      syncBucket,
      mockStorageDb(),
      1,
      1,
      "https://roaster.example/photo.jpg",
      "users/1/images/bags/1-old.jpg",
    );
    await syncDeleteStarted.promise;
    expect(syncBucket.delete).toHaveBeenCalledWith("users/1/images/bags/1-old.jpg");
    expect(awaitedDone).toBe(false);
    syncDeleteGate.resolve();
    const syncRes = await pendingSync;
    expect(syncRes.ok).toBe(true);
    expect(awaitedDone).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("scrapeAndStoreBagImage defers oldKey R2 deletion when options.defer is provided and awaits when omitted", async () => {
  const pageUrl = "https://roaster.example/products/coffee";
  const imageUrl = "https://roaster.example/photo.jpg";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === pageUrl) {
        return new Response(`<meta property="og:image" content="${imageUrl}">`, {
          headers: { "Content-Type": "text/html" },
        });
      }
      return new Response(SAMPLE_JPEG, { headers: { "Content-Type": "image/jpeg" } });
    }),
  );
  try {
    let resolveDelete!: () => void;
    let deleteDone = false;
    const defer = vi.fn();
    const bucket = {
      put: vi.fn(async () => {}),
      delete: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveDelete = () => {
              deleteDone = true;
              resolve();
            };
          }),
      ),
    } as unknown as R2Bucket;

    const deferredRes = await scrapeAndStoreBagImage(
      bucket,
      mockStorageDb(),
      1,
      1,
      pageUrl,
      "users/1/images/bags/1-old.jpg",
      undefined,
      { defer },
    );
    expect(deferredRes.ok).toBe(true);
    expect(bucket.delete).toHaveBeenCalledWith("users/1/images/bags/1-old.jpg");
    expect(defer).toHaveBeenCalledTimes(1);
    expect(deleteDone).toBe(false);

    resolveDelete();
    await defer.mock.calls[0][0];
    expect(deleteDone).toBe(true);

    let awaitedDone = false;
    const syncDeleteStarted = deferred();
    const syncDeleteGate = deferred();
    const syncBucket = {
      put: vi.fn(async () => {}),
      delete: vi.fn(async () => {
        syncDeleteStarted.resolve();
        await syncDeleteGate.promise;
        awaitedDone = true;
      }),
    } as unknown as R2Bucket;
    const pendingSync = scrapeAndStoreBagImage(
      syncBucket,
      mockStorageDb(),
      1,
      1,
      pageUrl,
      "users/1/images/bags/1-old.jpg",
    );
    await syncDeleteStarted.promise;
    expect(syncBucket.delete).toHaveBeenCalledWith("users/1/images/bags/1-old.jpg");
    expect(awaitedDone).toBe(false);
    syncDeleteGate.resolve();
    const syncRes = await pendingSync;
    expect(syncRes.ok).toBe(true);
    expect(awaitedDone).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("dataContext forwards defer to images.storeFromUrl and images.scrape without shifting oldKey or guard", async () => {
  const pageUrl = "https://roaster.example/products/coffee";
  const imageUrl = "https://roaster.example/photo.jpg";
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === pageUrl) {
        return new Response(`<meta property="og:image" content="${imageUrl}">`, {
          headers: { "Content-Type": "text/html" },
        });
      }
      return new Response(SAMPLE_JPEG, { headers: { "Content-Type": "image/jpeg" } });
    }),
  );
  try {
    const resolvers: Array<() => void> = [];
    const deleted: string[] = [];
    const defer = vi.fn();
    const bucket = {
      put: vi.fn(async () => {}),
      delete: vi.fn(
        (key: string) =>
          new Promise<void>((resolve) => {
            resolvers.push(() => {
              deleted.push(key);
              resolve();
            });
          }),
      ),
    } as unknown as R2Bucket;
    const db = mockStorageDb();
    const ctx = dataContext({ DB: db, BACKUPS: bucket }, 1, undefined, defer);

    const fromUrl = await ctx.images.storeFromUrl(db, 1, 1, imageUrl, "users/1/images/bags/1-old-a.jpg");
    expect(fromUrl.ok).toBe(true);
    expect(bucket.delete).toHaveBeenCalledWith("users/1/images/bags/1-old-a.jpg");
    expect(defer).toHaveBeenCalledTimes(1);
    expect(deleted).toEqual([]);

    const scraped = await ctx.images.scrape(db, 1, 1, pageUrl, "users/1/images/bags/1-old-b.jpg", {
      productUrl: pageUrl,
      imageKey: "users/1/images/bags/1-old-b.jpg",
    });
    expect(scraped.ok).toBe(true);
    expect(bucket.delete).toHaveBeenCalledWith("users/1/images/bags/1-old-b.jpg");
    expect(defer).toHaveBeenCalledTimes(2);
    expect(deleted).toEqual([]);

    for (const resolve of resolvers) resolve();
    await Promise.all(defer.mock.calls.map(([p]) => p));
    expect(deleted).toEqual(["users/1/images/bags/1-old-a.jpg", "users/1/images/bags/1-old-b.jpg"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each(["live", "trash", "unreadable"])("keeps a photo after a lost D1 acknowledgement (%s)", async (state) => {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(`CREATE TABLE bags (id INTEGER, user_id INTEGER, image_key TEXT, image_bytes INTEGER, image_scrape_error TEXT, updated_at TEXT);
      CREATE TABLE deleted_bags (user_id INTEGER, image_key TEXT, image_bytes INTEGER);
      INSERT INTO bags VALUES (1, 7, NULL, 0, NULL, NULL);`);
    const lost = new Error("lost acknowledgement");
    let checked = false;
    const db = {
      prepare: (query: string) => ({
        bind: (...args: (string | number | null)[]) => ({
          first: async () => {
            if (state === "unreadable") throw new Error("read failed");
            const row = sql.prepare(query).get({ "?1": args[0], "?2": args[1] });
            checked = row?.n === 1;
            return row;
          },
          run: async () => {
            expect(
              sql.prepare(query).run(Object.fromEntries(args.map((value, i) => ["?" + (i + 1), value]))).changes,
            ).toBe(1);
            if (state === "trash")
              sql.exec("INSERT INTO deleted_bags SELECT user_id, image_key, image_bytes FROM bags; DELETE FROM bags;");
            throw lost;
          },
        }),
      }),
    } as unknown as D1Database;
    const bucket = { put, delete: del } as unknown as R2Bucket;
    await expect(
      storeBagImageBytes(bucket, db, 7, 1, SAMPLE_JPEG.buffer, "image/jpeg", null, undefined, { usedBytes: 0 }),
    ).rejects.toBe(lost);
    if (state !== "unreadable") expect(checked).toBe(true);
    expect(del).not.toHaveBeenCalled();
  } finally {
    sql.close();
  }
});

test("storeBagImageBytes deletes the uploaded R2 object and rethrows when D1 UPDATE throws", async () => {
  const uploadedKeys: string[] = [];
  const deletedKeys: string[] = [];
  const bucket = {
    put: vi.fn(async (key: string) => {
      uploadedKeys.push(key);
    }),
    delete: vi.fn(async (key: string) => {
      deletedKeys.push(key);
    }),
  } as unknown as R2Bucket;
  const d1Error = new Error("D1 write timeout");
  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => ({ n: 0 }),
        run: async () => {
          throw d1Error;
        },
      }),
    }),
  } as unknown as D1Database;

  await expect(storeBagImageBytes(bucket, db, 1, 1, SAMPLE_JPEG.buffer, "image/jpeg", null)).rejects.toThrow(d1Error);
  expect(uploadedKeys).toHaveLength(1);
  expect(deletedKeys).toEqual(uploadedKeys);
});

test("storeBagImageBytes logs rollback delete failure via console.error without masking D1 error", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const uploadedKeys: string[] = [];
    const bucket = {
      put: vi.fn(async (key: string) => {
        uploadedKeys.push(key);
      }),
      delete: vi.fn(async () => {
        throw new Error("R2 delete outage");
      }),
    } as unknown as R2Bucket;
    const d1Error = new Error("D1 constraint failure");
    const db = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ n: 0 }),
          run: async () => {
            throw d1Error;
          },
        }),
      }),
    } as unknown as D1Database;

    await expect(storeBagImageBytes(bucket, db, 1, 1, SAMPLE_JPEG.buffer, "image/jpeg", null)).rejects.toThrow(d1Error);
    expect(vi.mocked(errSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "r2_delete_failed", context: "rollback", errorMessage: "R2 delete outage" }),
    );
  } finally {
    errSpy.mockRestore();
  }
});

test("storeBagImageBytes logs bucket.put errors via console.error and returns typed storage_unavailable failure", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const bucket = {
      put: vi.fn(async () => {
        throw new Error("R2 unavailable");
      }),
      delete: vi.fn(async () => {}),
    } as unknown as R2Bucket;

    const res = await storeBagImageBytes(bucket, mockStorageDb(), 1, 1, SAMPLE_JPEG.buffer, "image/jpeg", null);
    expect(res).toEqual({
      ok: false,
      kind: "storage_unavailable",
      reason: "Photo storage is temporarily unavailable. Try again.",
    });
    expect(vi.mocked(errSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "r2_store_failed", errorMessage: "R2 unavailable" }),
    );
  } finally {
    errSpy.mockRestore();
  }
});

test("bucket.delete failures during concurrency rollback, replacement cleanup, and removeBagImage log via console.error", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const uploadedKeys: string[] = [];
    const rollbackBucket = {
      put: vi.fn(async (key: string) => {
        uploadedKeys.push(key);
      }),
      delete: vi.fn(async () => {
        throw new Error("rollback delete failed");
      }),
    } as unknown as R2Bucket;
    const staleDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ n: 0 }),
          run: async () => ({ meta: { changes: 0 } }),
        }),
      }),
    } as unknown as D1Database;

    const staleRes = await storeBagImageBytes(rollbackBucket, staleDb, 1, 1, SAMPLE_JPEG.buffer, "image/jpeg", null);
    expect(staleRes.ok).toBe(false);
    expect(vi.mocked(errSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        event: "r2_delete_failed",
        context: "rollback",
        errorMessage: "rollback delete failed",
      }),
    );

    errSpy.mockClear();
    const replaceBucket = {
      put: vi.fn(async () => {}),
      delete: vi.fn(async () => {
        throw new Error("replace delete failed");
      }),
    } as unknown as R2Bucket;
    const replaceRes = await storeBagImageBytes(
      replaceBucket,
      mockStorageDb(),
      1,
      1,
      SAMPLE_JPEG.buffer,
      "image/jpeg",
      "users/1/images/bags/1-old.jpg",
    );
    expect(replaceRes.ok).toBe(true);
    expect(vi.mocked(errSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "r2_delete_failed", context: "replace", errorMessage: "replace delete failed" }),
    );

    errSpy.mockClear();
    const removeBucket = {
      delete: vi.fn(async () => {
        throw new Error("remove delete failed");
      }),
    } as unknown as R2Bucket;
    await removeBagImage(removeBucket, mockStorageDb(), 1, 1, "users/1/images/bags/1-removed.jpg");
    expect(vi.mocked(errSpy).mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: "r2_delete_failed", context: "remove", errorMessage: "remove delete failed" }),
    );
  } finally {
    errSpy.mockRestore();
  }
});

test("POST /api/bags/:id/image returns 503 on R2 write outage and keeps 400 and 415 for client errors", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    put.mockRejectedValueOnce(new Error("R2 down"));
    const outage = await send(photo(1024));
    expect(outage.status).toBe(503);
    expect(await outage.text()).toContain("temporarily unavailable");

    const heicBytes = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypheic"), 0, 0, 0, 0]);
    const heicForm = new FormData();
    heicForm.set("file", new File([heicBytes], "phone.heic", { type: "image/heic" }));
    const heicRes = await send(
      new Request("https://coffee.example.com/api/bags/1/image", { method: "POST", body: heicForm }),
    );
    expect(heicRes.status).toBe(415);

    const badForm = new FormData();
    badForm.set("file", new File([new TextEncoder().encode("not a jpeg")], "bad.jpg", { type: "image/jpeg" }));
    const badRes = await send(
      new Request("https://coffee.example.com/api/bags/1/image", { method: "POST", body: badForm }),
    );
    expect(badRes.status).toBe(400);
  } finally {
    errSpy.mockRestore();
  }
});

test("rejects malformed JPEG, PNG, and WebP photos without writing to R2", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const cases = [
      ["malformed.jpg", "image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 50, 0x45, 0x78, 0x69, 0x66])],
      ["malformed.png", "image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 99])],
      [
        "malformed.webp",
        "image/webp",
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x20, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x45, 0x58, 0x49, 0x46, 99, 0, 0, 0,
        ]),
      ],
    ] as const;

    for (const [name, type, bytes] of cases) {
      const direct = await storeBagImageBytes(
        { put, delete: del } as unknown as R2Bucket,
        mockStorageDb(),
        1,
        1,
        bytes.buffer,
        type,
      );
      expect(direct).toEqual({
        ok: false,
        reason: "Couldn't read that photo's metadata. Upload a valid JPEG, PNG, or WebP photo.",
      });

      const form = new FormData();
      form.set("file", new File([bytes], name, { type }));
      const res = await send(
        new Request("https://coffee.example.com/api/bags/1/image", { method: "POST", body: form }),
      );
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("valid JPEG, PNG, or WebP");
    }
    expect(put).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  } finally {
    error.mockRestore();
  }
});

const fetchImage = (id = "1", userId = 1) =>
  GET({
    request: new Request("https://example.com/"),
    params: { id },
    locals: { session: { userId } },
  } as unknown as APIContext) as Promise<Response>;

test.each(["0", "-1", "abc", "1.5", ""])(
  "GET returns 404 for invalid bag id %j without querying D1 or R2",
  async (id) => {
    const res = await fetchImage(id);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
    expect(prepare).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  },
);

test("GET scopes bag lookup to locals.session.userId and returns 404 for another user's or imageless bag", async () => {
  first.mockResolvedValueOnce(null);
  const crossUser = await fetchImage("42", 7);
  expect(crossUser.status).toBe(404);
  expect(bind).toHaveBeenCalledWith("SELECT image_key FROM bags WHERE user_id = ? AND id = ?", 7, 42);
  expect(get).not.toHaveBeenCalled();

  first.mockResolvedValueOnce({ image_key: null });
  const noImage = await fetchImage("42", 7);
  expect(noImage.status).toBe(404);
  expect(get).not.toHaveBeenCalled();
});

test("GET clears stale image_key in D1 and returns 404 when the R2 object is missing", async () => {
  const staleKey = "users/7/images/bags/42-missing.jpg";
  first.mockResolvedValueOnce({ image_key: staleKey });
  get.mockResolvedValueOnce(null);

  const res = await fetchImage("42", 7);

  expect(res.status).toBe(404);
  expect(get).toHaveBeenCalledWith(staleKey);
  expect(bind).toHaveBeenCalledWith(
    "UPDATE bags SET image_key = NULL, image_bytes = 0 WHERE user_id = ? AND id = ? AND image_key = ?",
    7,
    42,
    staleKey,
  );
  expect(run).toHaveBeenCalledTimes(1);
});

test("GET streams stored image bytes with Content-Type, Cache-Control, and ETag headers", async () => {
  const key = "users/3/images/bags/12-photo.webp";
  first.mockResolvedValueOnce({ image_key: key });
  get.mockResolvedValueOnce({
    body: new Uint8Array(SAMPLE_JPEG),
    httpMetadata: { contentType: "image/webp" },
    httpEtag: '"etag-webp-12"',
  });

  const res = await fetchImage("12", 3);

  expect(res.status).toBe(200);
  expect(get).toHaveBeenCalledWith(key);
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(SAMPLE_JPEG);
  expect(res.headers.get("Content-Type")).toBe("image/webp");
  expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
  expect(res.headers.get("ETag")).toBe('"etag-webp-12"');
  expect(run).not.toHaveBeenCalled();
});

test("GET falls back to image/jpeg Content-Type when R2 httpMetadata.contentType is missing", async () => {
  const key = "users/3/images/bags/12-legacy.jpg";
  first.mockResolvedValueOnce({ image_key: key });
  get.mockResolvedValueOnce({
    body: new Uint8Array(SAMPLE_JPEG),
    httpMetadata: {},
    httpEtag: '"etag-legacy-12"',
  });

  const res = await fetchImage("12", 3);

  expect(res.status).toBe(200);
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(SAMPLE_JPEG);
  expect(res.headers.get("Content-Type")).toBe("image/jpeg");
  expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
  expect(res.headers.get("ETag")).toBe('"etag-legacy-12"');
});
