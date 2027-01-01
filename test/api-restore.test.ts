import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { buildExport } from "../src/lib/db/export";
import { LIMITS } from "../src/lib/limits";
import { MAX_BACKUP_BYTES } from "../src/shared/backup";
import { bagCreate } from "../src/shared/schemas";
import { makeApiContext, makeSession, makeStaleSession } from "./helpers/action-context";
import { localD1 } from "./helpers/d1";

const env = vi.hoisted(() => ({}) as { DB: D1Database; BACKUPS: R2Bucket });
vi.mock("cloudflare:workers", () => ({ env }));

import { POST } from "../src/pages/api/restore";

const emptyBucket = () => ({ list: async () => ({ objects: [], truncated: false }) }) as unknown as R2Bucket;

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
  env.BACKUPS = emptyBucket();
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  await d1.reset();
  env.BACKUPS = emptyBucket();
});

const SAMPLE_BACKUP = {
  format: "offroast",
  version: 1,
  roasters: [{ id: 10, name: "Tim Wendelboe", rest_min_days: 7 }],
  origins: [{ id: 20, name: "Kenya" }],
  bags: [
    {
      id: 30,
      name: "Kapsokisio",
      state: "sealed",
      amount_g: 250,
      roaster_id: 10,
      origin_id: 20,
      roast_date: "2026-12-10",
    },
  ],
};

describe("POST /api/restore", () => {
  it("allows preview without a recent sign-in but requires one to apply", async () => {
    const previewReq = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preview: true, backup: SAMPLE_BACKUP }),
      session: makeStaleSession(),
    });
    const previewRes = await POST(previewReq.ctx);
    expect(previewRes.status).toBe(200);
    const { reviewed } = (await previewRes.json()) as { reviewed: string };

    const staleApply = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ backup: SAMPLE_BACKUP, reviewed }),
      session: makeStaleSession(),
    });
    const staleRes = await POST(staleApply.ctx);
    expect(staleRes.status).toBe(403);
    expect(await staleRes.json()).toEqual({
      code: "FORBIDDEN",
      error: "Sign in again to restore a backup.",
    });

    expect((await buildExport(d1.db, OWNER_ID)).bags).toHaveLength(0);

    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ backup: SAMPLE_BACKUP, reviewed }),
      session: makeSession(),
    });
    const res = await POST(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; summary: { added: { bags: number } } };
    expect(body.ok).toBe(true);
    expect(body.summary.added.bags).toBe(1);

    const exported = await buildExport(d1.db, OWNER_ID);
    expect(exported.bags).toHaveLength(1);
    expect(exported.bags[0].name).toBe("Kapsokisio");
  });

  it("rejects apply requests that omit or blank the reviewed fingerprint", async () => {
    for (const payload of [
      { backup: SAMPLE_BACKUP },
      { backup: SAMPLE_BACKUP, reviewed: "" },
      { backup: SAMPLE_BACKUP, reviewed: "   " },
    ]) {
      const { ctx } = makeApiContext({
        url: "https://coffee.example.com/api/restore",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        session: makeSession(),
      });
      const res = await POST(ctx);
      expect(res.status).toBe(400);
    }

    const exported = await buildExport(d1.db, OWNER_ID);
    expect(exported.bags).toHaveLength(0);
  });

  it("returns 400 without modifying data for malformed JSON, wrong format, or unsupported version", async () => {
    await createBag(d1.db, OWNER_ID, bagCreate.parse({ name: "Keep Me", state: "open", amount_g: 200 }), "2026-12-01");

    for (const body of [
      "{not json",
      JSON.stringify({ preview: "yes", backup: SAMPLE_BACKUP }),
      JSON.stringify({ backup: { format: "nope", version: 1, bags: [] } }),
      JSON.stringify({ backup: { format: "offroast", version: 99, bags: [] } }),
    ]) {
      const { ctx } = makeApiContext({
        url: "https://coffee.example.com/api/restore",
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        session: makeSession(),
      });
      const res = await POST(ctx);
      expect(res.status).toBe(400);
    }

    const exported = await buildExport(d1.db, OWNER_ID);
    expect(exported.bags).toHaveLength(1);
    expect(exported.bags[0].name).toBe("Keep Me");
  });

  it("returns 413 when Content-Length exceeds maximum backup size", async () => {
    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(MAX_BACKUP_BYTES * 2),
      },
      body: "{}",
      session: makeSession(),
    });
    const res = await POST(ctx);
    expect(res.status).toBe(413);
  });

  it("skips R2 listing when no bag references a photo and returns REVIEW_STALE on stale review", async () => {
    const listSpy = vi.fn(async () => ({ objects: [], truncated: false }));
    env.BACKUPS = { list: listSpy } as unknown as R2Bucket;

    const previewReq = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preview: true, backup: SAMPLE_BACKUP }),
      session: makeSession(),
    });
    const previewRes = await POST(previewReq.ctx);
    expect(previewRes.status).toBe(200);
    expect(listSpy).not.toHaveBeenCalled();

    const { reviewed } = (await previewRes.json()) as { reviewed: string };
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        name: "Kapsokisio",
        roaster: "Tim Wendelboe",
        origin: "Kenya",
        roast_date: "2026-12-10",
        state: "open",
        amount_g: 250,
      }),
      "2026-12-20",
    );

    const staleReq = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ backup: SAMPLE_BACKUP, reviewed }),
      session: makeSession(),
    });
    const staleRes = await POST(staleReq.ctx);
    expect(staleRes.status).toBe(409);
    const staleBody = (await staleRes.json()) as { code: string };
    expect(staleBody.code).toBe("REVIEW_STALE");
  });

  it("paginates R2 bucket.list cursors when a backup bag references image_key", async () => {
    const photoKey = `users/${OWNER_ID}/bag-page-2.webp`;
    const listSpy = vi
      .fn()
      .mockResolvedValueOnce({
        objects: [{ key: `users/${OWNER_ID}/bag-page-1.webp`, size: 1234 }],
        truncated: true,
        cursor: "cursor-page-2",
      })
      .mockResolvedValueOnce({
        objects: [{ key: photoKey, size: 5678 }],
        truncated: false,
      });
    env.BACKUPS = { list: listSpy } as unknown as R2Bucket;

    const backupWithPhoto = {
      ...SAMPLE_BACKUP,
      bags: [{ ...SAMPLE_BACKUP.bags[0], image_key: photoKey }],
    };

    const previewReq = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preview: true, backup: backupWithPhoto }),
      session: makeSession(),
    });
    const previewRes = await POST(previewReq.ctx);
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as {
      ok: boolean;
      reviewed: string;
      plan: { problems: { title: string; reason: string }[] };
    };
    expect(previewBody.ok).toBe(true);
    expect(previewBody.plan.problems).toEqual([]);
    expect(listSpy).toHaveBeenCalledTimes(2);
    expect(listSpy).toHaveBeenNthCalledWith(1, { prefix: `users/${OWNER_ID}/`, cursor: undefined });
    expect(listSpy).toHaveBeenNthCalledWith(2, { prefix: `users/${OWNER_ID}/`, cursor: "cursor-page-2" });

    listSpy
      .mockResolvedValueOnce({
        objects: [{ key: `users/${OWNER_ID}/bag-page-1.webp`, size: 1234 }],
        truncated: true,
        cursor: "cursor-page-2",
      })
      .mockResolvedValueOnce({
        objects: [{ key: photoKey, size: 5678 }],
        truncated: false,
      });

    const applyReq = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ backup: backupWithPhoto, reviewed: previewBody.reviewed }),
      session: makeSession(),
    });
    const applyRes = await POST(applyReq.ctx);
    expect(applyRes.status).toBe(200);

    const row = await d1.db
      .prepare("SELECT image_key, image_bytes FROM bags WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ image_key: string | null; image_bytes: number }>();
    expect(row).toEqual({ image_key: photoKey, image_bytes: 5678 });
  });

  it("returns 413 when encoded body byte length exceeds maximum size without Content-Length", async () => {
    const oversizedBody = "a".repeat(MAX_BACKUP_BYTES + 256 * 1024 + 1);
    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversizedBody,
      session: makeSession(),
    });
    expect(ctx.request.headers.get("content-length")).toBeNull();

    const res = await POST(ctx);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "This backup file is too large (maximum 5 MB)." });
  });

  it("returns 429 TOO_MANY_REQUESTS when preview or apply exceeds hourly rate limits", async () => {
    // Obtain a valid reviewed token before exhausting rate limits.
    const initialPreview = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preview: true, backup: SAMPLE_BACKUP }),
      session: makeSession(),
    });
    const initialRes = await POST(initialPreview.ctx);
    expect(initialRes.status).toBe(200);
    const { reviewed } = (await initialRes.json()) as { reviewed: string };

    const currentHour = new Date().toISOString().slice(0, 13);
    await d1.db
      .prepare(
        "INSERT INTO usage_counters (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      )
      .bind(`scrape:${OWNER_ID}:${currentHour}`, LIMITS.scrapesPerHour)
      .run();

    const limitedPreview = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preview: true, backup: SAMPLE_BACKUP }),
      session: makeSession(),
    });
    const previewRes = await POST(limitedPreview.ctx);
    expect(previewRes.status).toBe(429);
    expect(await previewRes.json()).toMatchObject({ code: "TOO_MANY_REQUESTS" });

    await d1.db
      .prepare(
        "INSERT INTO usage_counters (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      )
      .bind(`write:${OWNER_ID}:${currentHour}`, LIMITS.writesPerHour)
      .run();

    const limitedApply = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ backup: SAMPLE_BACKUP, reviewed }),
      session: makeSession(),
    });
    const applyRes = await POST(limitedApply.ctx);
    expect(applyRes.status).toBe(429);
    expect(await applyRes.json()).toMatchObject({ code: "TOO_MANY_REQUESTS" });

    expect((await buildExport(d1.db, OWNER_ID)).bags).toHaveLength(0);
  });
});
