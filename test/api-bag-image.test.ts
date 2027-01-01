import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBag } from "../src/lib/db/bags";
import { OWNER_ID } from "../src/lib/auth/users";
import { bagCreate } from "../src/shared/schemas";
import { makeApiContext, makeSession } from "./helpers/action-context";
import { localD1 } from "./helpers/d1";

const env = vi.hoisted(() => ({}) as { DB: D1Database; BACKUPS: R2Bucket });
const waitUntil = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:workers", () => ({ env, waitUntil }));

import { GET } from "../src/pages/api/bags/[id]/image";

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
  env.BACKUPS = d1.bucket;
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  await d1.reset();
  await d1.db.prepare("DELETE FROM users WHERE id > 1").run();
});

describe("GET /api/bags/[id]/image", () => {
  it.each(["abc", "0", "-3", "1.5", ""])("returns 404 for invalid bag id %j", async (id) => {
    const { ctx } = makeApiContext({
      url: `https://coffee.example.com/api/bags/${id}/image`,
      params: { id },
      session: makeSession(),
    });
    const res = await GET(ctx);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });

  it("returns 404 when the bag does not exist, has no image, or the R2 object is missing", async () => {
    const missingCtx = makeApiContext({
      url: "https://coffee.example.com/api/bags/999/image",
      params: { id: "999" },
      session: makeSession(),
    }).ctx;
    expect((await GET(missingCtx)).status).toBe(404);

    const bag = await createBag(d1.db, OWNER_ID, bagCreate.parse({ name: "No Photo" }), "2026-12-01");
    const noImageCtx = makeApiContext({
      url: `https://coffee.example.com/api/bags/${bag.id}/image`,
      params: { id: String(bag.id) },
      session: makeSession(),
    }).ctx;
    expect((await GET(noImageCtx)).status).toBe(404);

    const danglingKey = `users/${OWNER_ID}/images/bags/${bag.id}-dangling.jpg`;
    await d1.db
      .prepare("UPDATE bags SET image_key = ?, image_bytes = 1234 WHERE id = ?")
      .bind(danglingKey, bag.id)
      .run();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const danglingCtx = makeApiContext({
        url: `https://coffee.example.com/api/bags/${bag.id}/image`,
        params: { id: String(bag.id) },
        session: makeSession(),
      }).ctx;
      expect((await GET(danglingCtx)).status).toBe(404);
      expect(warnSpy).toHaveBeenCalledOnce();
      expect(JSON.parse(String(warnSpy.mock.calls[0]?.[0]))).toMatchObject({
        level: "warn",
        event: "bag_image.missing_r2_object",
        bagId: bag.id,
        imageKey: danglingKey,
        source: "read_bag_image",
      });
      const row = await d1.db
        .prepare("SELECT image_key, image_bytes FROM bags WHERE id = ?")
        .bind(bag.id)
        .first<{ image_key: string | null; image_bytes: number }>();
      expect(row).toEqual({ image_key: null, image_bytes: 0 });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("returns 200 with image body, Content-Type, immutable Cache-Control, and ETag", async () => {
    const bag = await createBag(d1.db, OWNER_ID, bagCreate.parse({ name: "Kenya Nyeri" }), "2026-12-01");
    const key = `users/${OWNER_ID}/images/bags/${bag.id}-photo.png`;
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const stored = await d1.bucket.put(key, pngBytes, { httpMetadata: { contentType: "image/png" } });
    await d1.db.prepare("UPDATE bags SET image_key = ? WHERE id = ?").bind(key, bag.id).run();

    const { ctx } = makeApiContext({
      url: `https://coffee.example.com/api/bags/${bag.id}/image`,
      params: { id: String(bag.id) },
      session: makeSession({ userId: OWNER_ID }),
    });
    const res = await GET(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(res.headers.get("ETag")).toBe(stored!.httpEtag);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(pngBytes);

    // Another user cannot read this bag's image.
    const otherCtx = makeApiContext({
      url: `https://coffee.example.com/api/bags/${bag.id}/image`,
      params: { id: String(bag.id) },
      session: makeSession({ userId: 2 }),
    }).ctx;
    expect((await GET(otherCtx)).status).toBe(404);
  });

  it("falls back to image/jpeg when the R2 object has no contentType metadata", async () => {
    const bag = await createBag(d1.db, OWNER_ID, bagCreate.parse({ name: "Fallback Type" }), "2026-12-01");
    const key = `users/${OWNER_ID}/images/bags/${bag.id}-fallback.jpg`;
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    await d1.bucket.put(key, jpgBytes);
    await d1.db.prepare("UPDATE bags SET image_key = ? WHERE id = ?").bind(key, bag.id).run();

    const { ctx } = makeApiContext({
      url: `https://coffee.example.com/api/bags/${bag.id}/image`,
      params: { id: String(bag.id) },
      session: makeSession({ userId: OWNER_ID }),
    });
    const res = await GET(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(res.headers.get("ETag")).toBeTruthy();
  });
});
