import type { APIContext } from "astro";
import { beforeEach, expect, test, vi } from "vitest";

const { put } = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock("cloudflare:workers", () => {
  const statement = { bind: () => statement, first: async () => ({ image_key: null, n: 0 }), run: async () => ({}) };
  return {
    env: {
      DB: { prepare: () => statement, batch: async () => [{ results: [] }, { results: [{ value: 1 }] }] },
      BACKUPS: { put, delete: async () => {} },
    },
  };
});
const { POST } = await import("../src/pages/api/bags/[id]/image");

const MB = 1024 * 1024;
beforeEach(() => void put.mockReset());

function photo(size: number) {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xda]);
  const form = new FormData();
  form.set("file", new File([bytes], "a rather long photo name from a phone.jpg", { type: "image/jpeg" }));
  return new Request("https://coffee.example.com/api/bags/1/image", { method: "POST", body: form });
}

const send = (request: Request) => POST({ params: { id: "1" }, request, locals: { session: { userId: 1 } } } as unknown as APIContext) as Promise<Response>;

async function declared(request: Request) {
  const body = await request.arrayBuffer();
  return new Request(request.url, { method: "POST", body, headers: { "Content-Type": request.headers.get("Content-Type")!, "Content-Length": String(body.byteLength) } });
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
  const request = new Request("https://coffee.example.com/api/bags/1/image", { method: "POST", body, headers: { "Content-Type": "multipart/form-data; boundary=x" }, duplex: "half" } as RequestInit);
  expect((await send(request)).status).toBe(413);
  expect(sent).toBeLessThan(10 * MB);
});
