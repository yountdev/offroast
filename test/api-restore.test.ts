import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { buildExport } from "../src/lib/db/export";
import { MAX_BACKUP_BYTES } from "../src/shared/backup";
import { bagCreate } from "../src/shared/schemas";
import { makeApiContext, makeSession, makeStaleSession } from "./helpers/action-context";
import { localD1 } from "./helpers/d1";

const env = vi.hoisted(() => ({}) as { DB: D1Database; BACKUPS: R2Bucket });
vi.mock("cloudflare:workers", () => ({ env }));

import { POST } from "../src/pages/api/restore";

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
  env.BACKUPS = { list: async () => ({ objects: [], truncated: false }) } as unknown as R2Bucket;
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  await d1.reset();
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
  it("returns 403 when replace mode is requested with a stale session", async () => {
    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "replace", backup: SAMPLE_BACKUP }),
      session: makeStaleSession(),
    });
    const res = await POST(ctx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: "FORBIDDEN", error: "Confirm it's you first." });
  });

  it("allows merge mode with a stale session and restores records", async () => {
    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "merge", backup: SAMPLE_BACKUP }),
      session: makeStaleSession(),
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

  it("replaces existing account data when replace mode has a recent sign-in", async () => {
    await createBag(d1.db, OWNER_ID, bagCreate.parse({ name: "Old Bag", state: "open", amount_g: 200 }), "2026-12-01");

    const { ctx } = makeApiContext({
      url: "https://coffee.example.com/api/restore",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "replace",
        backup: {
          ...SAMPLE_BACKUP,
          settings: {},
          rest: {},
          tags: [],
          bag_tags: [],
          freezes: [],
          bag_notes: [],
          sellers: [],
          subscriptions: [],
          orders: [],
        },
      }),
      session: makeSession(),
    });
    const res = await POST(ctx);
    expect(res.status).toBe(200);

    const exported = await buildExport(d1.db, OWNER_ID);
    expect(exported.bags).toHaveLength(1);
    expect(exported.bags[0].name).toBe("Kapsokisio");
  });

  it("returns 400 without modifying data for malformed JSON, wrong format, or unsupported version", async () => {
    await createBag(d1.db, OWNER_ID, bagCreate.parse({ name: "Keep Me", state: "open", amount_g: 200 }), "2026-12-01");

    for (const body of [
      "{not json",
      JSON.stringify({ mode: "invalid", backup: SAMPLE_BACKUP }),
      JSON.stringify({ mode: "replace", backup: { format: "nope", version: 1, bags: [] } }),
      JSON.stringify({ mode: "replace", backup: { format: "offroast", version: 99, bags: [] } }),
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
        "content-length": String(MAX_BACKUP_BYTES + 10_000),
      },
      body: "{}",
      session: makeSession(),
    });
    const res = await POST(ctx);
    expect(res.status).toBe(413);
  });
});
