import { withFakeDate } from "./helpers/timing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_ID, SYSTEM_ID } from "../src/lib/auth/users";
import { LIMITS } from "../src/lib/limits";
import { callAction, makeActionContext, makeSession, MockActionError } from "./helpers/action-context";
import { localD1 } from "./helpers/d1";

const env = vi.hoisted(() => ({}) as { DB: D1Database; BACKUPS: R2Bucket });
const waitUntil = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:workers", () => ({ env, waitUntil }));
vi.mock("astro:actions", async () => {
  const { mockAstroActions } = await import("./helpers/action-context");
  return mockAstroActions();
});

import { bags, notes, options, pricing, settings, stats } from "../src/actions/data";

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
  env.DB = d1.db;
  env.BACKUPS = d1.bucket;
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  waitUntil.mockReset();
  await d1.reset();
  await d1.db.prepare("DELETE FROM settings WHERE user_id = ?").bind(SYSTEM_ID).run();
});

const hourKey = (userId: number) => `write:${userId}:${new Date().toISOString().slice(0, 13)}`;

describe("src/actions/data.ts run() wrapper", () => {
  it("translates DbError into ActionError with matching code and message", async () => {
    const { ctx } = makeActionContext();

    const notFoundErr = await callAction(bags.get, { id: 999 }, ctx).catch((e) => e);
    expect(notFoundErr).toBeInstanceOf(MockActionError);
    expect(notFoundErr).toMatchObject({ code: "NOT_FOUND", message: "Bag not found." });

    const badReqErr = await callAction(bags.create, { name: "   ", roaster: "Sey" }, ctx).catch((e) => e);
    expect(badReqErr).toBeInstanceOf(MockActionError);
    expect(badReqErr).toMatchObject({ code: "BAD_REQUEST", message: "Give the bag a name." });
  });

  it("enforces beforeWrite() hourly rate limits on write actions while allowing reads", async () => {
    await withFakeDate(Date.now(), async () => {
      await d1.db
        .prepare("INSERT INTO usage_counters (key, value) VALUES (?, ?)")
        .bind(hourKey(OWNER_ID), LIMITS.writesPerHour)
        .run();

      const { ctx } = makeActionContext();

      const err = await callAction(bags.create, { name: "Over Limit" }, ctx).catch((e) => e);
      expect(err).toBeInstanceOf(MockActionError);
      expect(err).toMatchObject({
        code: "TOO_MANY_REQUESTS",
        message: "That's a lot of changes at once. Try again in an hour.",
      });

      // Read actions do not invoke beforeWrite().
      const list = await callAction<unknown[]>(bags.list, {}, ctx);
      expect(list).toEqual([]);
      const currentSettings = await callAction(settings.get, undefined, ctx);
      expect(currentSettings).toBeDefined();
    });
  });

  it("blocks write actions in read_only service mode while allowing read actions", async () => {
    await d1.db
      .prepare("INSERT INTO settings (user_id, key, value) VALUES (?, 'service_mode', 'read_only')")
      .bind(SYSTEM_ID)
      .run();

    const { ctx } = makeActionContext();

    const writeErr = await callAction(settings.update, { weekly_grams: 300 }, ctx).catch((e) => e);
    expect(writeErr).toBeInstanceOf(MockActionError);
    expect(writeErr).toMatchObject({
      code: "SERVICE_UNAVAILABLE",
      message: "Off Roast is read-only for a little while. Your data is safe.",
    });

    const resetErr = await callAction(settings.resetRest, undefined, ctx).catch((e) => e);
    expect(resetErr).toBeInstanceOf(MockActionError);
    expect(resetErr).toMatchObject({ code: "SERVICE_UNAVAILABLE" });

    expect(await callAction(stats.get, undefined, ctx)).toBeDefined();
  });

  it("logs server.error and throws a sanitized INTERNAL_SERVER_ERROR on unexpected non-DbError failures", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const savedDb = env.DB;
    env.DB = {
      prepare: () => {
        throw new Error("boom");
      },
      batch: () => {
        throw new Error("boom");
      },
    } as unknown as D1Database;
    try {
      const { ctx } = makeActionContext();
      const err = await callAction(bags.deleted, undefined, ctx).catch((e) => e);
      expect(err).toBeInstanceOf(MockActionError);
      expect(err).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong. Try again in a moment.",
      });
      expect(errSpy).toHaveBeenCalledTimes(1);
      const entry = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(entry).toMatchObject({
        level: "error",
        event: "server.error",
        method: "POST",
        path: "/_actions/test",
        errorName: "Error",
      });
      expect(String(errSpy.mock.calls[0]?.[0])).not.toContain("boom");
    } finally {
      errSpy.mockRestore();
      env.DB = savedDb;
    }
  });

  it("defaults userId to 0 when session is null and sanitizes the dataContext error with userHash anon", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { ctx } = makeActionContext({ session: null });
      const err = await callAction(bags.list, {}, ctx).catch((e) => e);
      expect(err).toBeInstanceOf(MockActionError);
      expect(err).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong. Try again in a moment.",
      });
      expect(errSpy).toHaveBeenCalledTimes(1);
      const entry = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(entry).toMatchObject({
        event: "server.error",
        userHash: "anon",
        errorName: "Error",
      });
    } finally {
      errSpy.mockRestore();
    }
  });
});

describe("bags actions", () => {
  it("supports create, list, get, update, freeze lifecycle, delete, deleted, and restore", async () => {
    const { ctx } = makeActionContext({ session: makeSession({ userId: OWNER_ID }) });

    const created = await callAction<{ id: number; name: string; state: string }>(
      bags.create,
      { name: "Kenya Nyeri", roaster: "Sey", origin: "Kenya", roast_date: "2026-12-01", today: "2026-12-05" },
      ctx,
    );
    expect(created.name).toBe("Kenya Nyeri");

    const listed = await callAction<{ id: number }[]>(bags.list, { today: "2026-12-05" }, ctx);
    expect(listed.map((b) => b.id)).toEqual([created.id]);

    const fetched = await callAction<{ id: number; name: string }>(
      bags.get,
      { id: created.id, today: "2026-12-05" },
      ctx,
    );
    expect(fetched.name).toBe("Kenya Nyeri");

    const updated = await callAction<{ id: number; name: string }>(
      bags.update,
      { id: created.id, name: "Kenya Nyeri AA", today: "2026-12-05" },
      ctx,
    );
    expect(updated.name).toBe("Kenya Nyeri AA");

    const frozen = await callAction<{ state: string; freezes: { id: number }[] }>(
      bags.freeze,
      { id: created.id, today: "2026-12-06", mode: "bag" },
      ctx,
    );
    expect(frozen.state).toBe("frozen");
    const freezeId = frozen.freezes[0].id;

    const editedFreeze = await callAction<{ freezes: { started_on: string }[] }>(
      bags.editFreeze,
      { id: freezeId, started_on: "2026-12-05", today: "2026-12-06" },
      ctx,
    );
    expect(editedFreeze.freezes[0].started_on).toBe("2026-12-05");

    const thawed = await callAction<{ state: string }>(
      bags.thaw,
      { id: created.id, today: "2026-12-07", state: "open" },
      ctx,
    );
    expect(thawed.state).toBe("open");

    const afterDeleteFreeze = await callAction<{ freezes: unknown[] }>(
      bags.deleteFreeze,
      { id: freezeId, today: "2026-12-07" },
      ctx,
    );
    expect(afterDeleteFreeze.freezes).toEqual([]);

    const deleted = await callAction<{ ok: boolean; deletedId: number }>(bags.delete, { id: created.id }, ctx);
    expect(deleted.ok).toBe(true);

    const trash = await callAction<{ id: number }[]>(bags.deleted, undefined, ctx);
    expect(trash.map((b) => b.id)).toContain(deleted.deletedId);

    const restored = await callAction<{ ok: boolean }>(bags.restore, { id: deleted.deletedId }, ctx);
    expect(restored).toEqual({ ok: true });
    expect(await callAction<unknown[]>(bags.list, { today: "2026-12-07" }, ctx)).toHaveLength(1);
  });

  it("handles listImages, setImageFromUrl, refreshImage, and removeImage", async () => {
    const { ctx } = makeActionContext();
    const bag = await callAction<{ id: number }>(bags.create, { name: "Photo Bag", today: "2026-12-05" }, ctx);

    await expect(callAction(bags.listImages, { id: bag.id }, ctx)).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Add a product URL first.",
    });
    await expect(callAction(bags.refreshImage, { id: bag.id }, ctx)).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Add a product URL first.",
    });
    await expect(
      callAction(bags.setImageFromUrl, { id: bag.id, imageUrl: "http://127.0.0.1/photo.jpg" }, ctx),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });

    const key = `users/${OWNER_ID}/images/bags/${bag.id}-old.jpg`;
    await d1.bucket.put(key, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    await d1.db.prepare("UPDATE bags SET image_key = ? WHERE id = ?").bind(key, bag.id).run();

    expect(await callAction(bags.removeImage, { id: bag.id }, ctx)).toEqual({ ok: true });
    expect(await d1.bucket.get(key)).toBeNull();
  });

  it("maps storage_unavailable to SERVICE_UNAVAILABLE in setImageFromUrl and refreshImage", async () => {
    const { ctx } = makeActionContext();
    const productUrl = "https://roaster.example/products/r2-down";
    const imageUrl = `${productUrl}/photo.jpg`;
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 8, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);

    const bag = await callAction<{ id: number }>(bags.create, { name: "R2 Down Bag", today: "2026-12-05" }, ctx);
    await d1.db.prepare("UPDATE bags SET product_url = ? WHERE id = ?").bind(productUrl, bag.id).run();

    const savedBackups = env.BACKUPS;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("__DEMO_PREVIEW__", null);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === productUrl) {
          return new Response(`<meta property="og:image" content="${imageUrl}">`, {
            status: 200,
            headers: { "Content-Type": "text/html" },
          });
        }
        if (url === imageUrl) {
          return new Response(jpeg, { status: 200, headers: { "Content-Type": "image/jpeg" } });
        }
        return new Response("Not found", { status: 404 });
      }),
    );
    env.BACKUPS = {
      put: vi.fn(async () => {
        throw new Error("R2 unavailable");
      }),
      delete: vi.fn(async () => {}),
    } as unknown as R2Bucket;

    try {
      const setErr = await callAction(bags.setImageFromUrl, { id: bag.id, imageUrl }, ctx).catch((e) => e);
      expect(setErr).toBeInstanceOf(MockActionError);
      expect(setErr).toMatchObject({
        code: "SERVICE_UNAVAILABLE",
        message: "Photo storage is temporarily unavailable. Try again.",
      });

      const refreshErr = await callAction(bags.refreshImage, { id: bag.id }, ctx).catch((e) => e);
      expect(refreshErr).toBeInstanceOf(MockActionError);
      expect(refreshErr).toMatchObject({
        code: "SERVICE_UNAVAILABLE",
        message: "Photo storage is temporarily unavailable. Try again.",
      });
    } finally {
      env.BACKUPS = savedBackups;
      vi.unstubAllGlobals();
      errSpy.mockRestore();
    }
  });
});

describe("notes actions", () => {
  it("supports add, list, update, and delete", async () => {
    const { ctx } = makeActionContext();
    const bag = await callAction<{ id: number }>(bags.create, { name: "Note Bag", today: "2026-12-05" }, ctx);

    const added = await callAction<{ id: number; body: string }>(
      notes.add,
      { bag_id: bag.id, body: "Juicy peach" },
      ctx,
    );
    expect(added.body).toBe("Juicy peach");

    const listed = await callAction<{ id: number; body: string }[]>(notes.list, { bag_id: bag.id }, ctx);
    expect(listed.map((n) => n.body)).toEqual(["Juicy peach"]);

    const updated = await callAction<{ id: number; body: string }>(
      notes.update,
      { id: added.id, body: "Ripe white peach" },
      ctx,
    );
    expect(updated.body).toBe("Ripe white peach");

    expect(await callAction(notes.delete, { id: added.id }, ctx)).toEqual({ ok: true });
    expect(await callAction<unknown[]>(notes.list, { bag_id: bag.id }, ctx)).toEqual([]);
  });
});

describe("options actions", () => {
  it("supports list, update, merge, undoMerge, and delete", async () => {
    const { ctx } = makeActionContext();
    const bagA = await callAction<{ id: number }>(
      bags.create,
      { name: "Bag A", roaster: "Roaster One", today: "2026-12-05" },
      ctx,
    );
    await callAction(bags.create, { name: "Bag B", roaster: "Roaster Two", today: "2026-12-05" }, ctx);

    const listed = await callAction<{ roasters: { id: number; name: string }[] }>(options.list, undefined, ctx);
    const [r1, r2] = listed.roasters;
    expect(listed.roasters).toHaveLength(2);

    expect(await callAction(options.update, { table: "roasters", id: r1.id, name: "Roaster Alpha" }, ctx)).toEqual({
      ok: true,
    });

    const mergeResult = await callAction<{ undo: unknown }>(
      options.merge,
      { table: "roasters", id: r1.id, into: r2.id },
      ctx,
    );
    expect(mergeResult.undo).toBeDefined();

    expect(await callAction(options.undoMerge, mergeResult.undo, ctx)).toEqual({ ok: true });

    const afterUndo = await callAction<{ roasters: { id: number; name: string }[] }>(options.list, undefined, ctx);
    const restoredAlpha = afterUndo.roasters.find((r) => r.name === "Roaster Alpha");
    expect(restoredAlpha).toBeDefined();

    // Free the roaster from Bag A before deleting it.
    await callAction(bags.delete, { id: bagA.id }, ctx);
    expect(await callAction(options.delete, { table: "roasters", id: restoredAlpha!.id }, ctx)).toEqual({ ok: true });
  });
});

describe("stats and settings actions", () => {
  it("supports stats.get and all settings actions", async () => {
    const { ctx } = makeActionContext();
    await callAction(bags.create, { name: "Stats Bag", roaster: "Dak", today: "2026-12-05" }, ctx);

    const st = await callAction<{ bags_on_hand: number }>(stats.get, undefined, ctx);
    expect(st.bags_on_hand).toBe(1);

    const initial = await callAction<{ weekly_grams: number }>(settings.get, undefined, ctx);
    expect(initial.weekly_grams).toBe(200);

    const updated = await callAction<{ weekly_grams: number }>(settings.update, { weekly_grams: 250 }, ctx);
    expect(updated.weekly_grams).toBe(250);

    expect(await callAction(settings.setRestEnabled, { enabled: false }, ctx)).toEqual({ ok: true });
    expect(await callAction(settings.setRestEnabled, { enabled: true }, ctx)).toEqual({ ok: true });

    const restBefore = await callAction<{
      windows: Record<string, unknown>;
      decaf: { start: number };
      defaults: { decaf: { start: number } };
    }>(settings.rest, undefined, ctx);
    expect(restBefore.defaults).toBeDefined();

    const updatedRest = await callAction<{ decaf: { start: number } }>(
      settings.updateRest,
      { windows: restBefore.windows, decaf: { start: 25 } },
      ctx,
    );
    expect(updatedRest.decaf.start).toBe(25);

    const resetRest = await callAction<{ decaf: { start: number } }>(settings.resetRest, undefined, ctx);
    expect(resetRest.decaf.start).toBe(restBefore.defaults.decaf.start);

    const roaster = await d1.db
      .prepare("SELECT id FROM roasters WHERE user_id = ? AND name = 'Dak'")
      .bind(OWNER_ID)
      .first<{ id: number }>();
    expect(await callAction(settings.setRoasterRest, { id: roaster!.id, rest_min_days: 12 }, ctx)).toEqual({
      ok: true,
    });
  });
});

describe("pricing actions", () => {
  it("supports orders and subscriptions CRUD and query actions", async () => {
    const { ctx } = makeActionContext();

    const sub = await callAction<{ id: number }>(
      pricing.createSubscription,
      { seller: "Fellow Drops", name: "Monthly Box", bags_per_box: 2, price_cents: 4000 },
      ctx,
    );
    expect(sub.id).toBeGreaterThan(0);

    const subs = await callAction<{ id: number }[]>(pricing.subscriptions, undefined, ctx);
    expect(subs.map((s) => s.id)).toEqual([sub.id]);

    expect(
      await callAction(pricing.updateSubscription, { id: sub.id, name: "Biweekly Box", bags_per_box: 2 }, ctx),
    ).toEqual({ ok: true });

    const order = await callAction<{ id: number }>(
      pricing.createOrder,
      {
        seller: "Fellow Drops",
        subscription_id: sub.id,
        ordered_on: "2026-12-01",
        items_cents: 4000,
        shipping_cents: 500,
        tax_cents: 0,
        discount_cents: 0,
        total_cents: 4500,
      },
      ctx,
    );
    expect(order.id).toBeGreaterThan(0);

    const orders = await callAction<{ id: number }[]>(pricing.orders, undefined, ctx);
    expect(orders.map((o) => o.id)).toEqual([order.id]);

    const page = await callAction<{ orders: { id: number }[] }>(pricing.ordersPage, { limit: 10 }, ctx);
    expect(page.orders.map((o) => o.id)).toEqual([order.id]);

    const choices = await callAction<{ orders: { id: number }[] }>(pricing.orderChoices, { today: "2026-12-05" }, ctx);
    expect(choices.orders.map((o) => o.id)).toEqual([order.id]);

    const fetched = await callAction<{ id: number }>(pricing.getOrder, { id: order.id }, ctx);
    expect(fetched.id).toBe(order.id);

    await expect(callAction(pricing.getOrder, { id: 9999 }, ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Order not found.",
    });

    expect(
      await callAction(
        pricing.updateOrder,
        { id: order.id, ordered_on: "2026-12-02", items_cents: 4200, shipping_cents: 500 },
        ctx,
      ),
    ).toEqual({ ok: true });

    expect(await callAction(pricing.deleteOrder, { id: order.id }, ctx)).toEqual({ ok: true });
    expect(await callAction(pricing.deleteSubscription, { id: sub.id }, ctx)).toEqual({ ok: true });
  });
});
