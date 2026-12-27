import type { APIContext } from "astro";
import { beforeEach, expect, test, vi } from "vitest";
import { LIMITS } from "../src/lib/limits";
import { storeBagImageBytes } from "../src/lib/scrape-image";

const { put, del, batch, first, run, prepare, waitUntil } = vi.hoisted(() => ({
  put: vi.fn(),
  del: vi.fn(),
  batch: vi.fn(),
  first: vi.fn(),
  run: vi.fn(),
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
    const stmt = { sql, bind: (...args: unknown[]) => ({ ...stmt, args }), first, run };
    return stmt;
  });
  return {
    env: {
      DB: { prepare, batch },
      BACKUPS: { put, delete: del },
    },
    waitUntil,
  };
});

const { POST } = await import("../src/pages/api/bags/[id]/image");

const MB = 1024 * 1024;
beforeEach(() => {
  put.mockReset().mockResolvedValue(undefined);
  del.mockReset().mockResolvedValue(undefined);
  batch.mockReset().mockImplementation(async () => defaultBatch());
  first.mockReset().mockResolvedValue({ image_key: null, n: 0 });
  run.mockReset().mockResolvedValue({ meta: { changes: 1 } });
  prepare.mockClear();
  waitUntil.mockReset();
});

function photo(size: number) {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xda]);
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

test("batches preflight D1 queries into one 4-statement batch and skips duplicate quota query", async () => {
  const res = await send(photo(1024));
  expect(res.status).toBe(200);
  expect(batch).toHaveBeenCalledTimes(1);
  expect(batch.mock.calls[0][0]).toHaveLength(4);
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
  const bucket = {
    put: vi.fn(async () => {}),
    delete: vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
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

  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 1, 2, 3, 4]).buffer;
  const res = await storeBagImageBytes(bucket, db, 1, 1, bytes, "image/jpeg", "users/1/images/bags/1-old.jpg");
  expect(res.ok).toBe(true);
  expect(deleteDone).toBe(true);
});

test("bounded 4-way concurrency uploads 20 photos with 1 preflight batch each", async () => {
  const latency = () => new Promise((r) => setTimeout(r, 5));
  batch.mockImplementation(async () => {
    await latency();
    return defaultBatch();
  });
  put.mockImplementation(async () => {
    await latency();
  });
  run.mockImplementation(async () => {
    await latency();
    return { meta: { changes: 1 } };
  });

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
