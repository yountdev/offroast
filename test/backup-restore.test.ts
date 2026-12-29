import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, freezeBag, thawBag } from "../src/lib/db/bags";
import { buildExport } from "../src/lib/db/export";
import { addNote } from "../src/lib/db/notes";
import { createOrder, createSubscription } from "../src/lib/db/pricing";
import { saveRestConfig, setRestEnabled, setRoasterRest } from "../src/lib/db/rest";
import { previewRestore, restoreBackup, sanitizeImageKey } from "../src/lib/db/restore";
import { updateSettings } from "../src/lib/db/stats";
import { MAX_BACKUP_BYTES, parseBackupData } from "../src/shared/backup";
import { formatBackupPreview, inspectBackupText } from "../src/shared/backup-preview";
import { bagCreate, orderCreate, restSettingsUpdate, subscriptionFields } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);

afterAll(() => d1?.dispose());

beforeEach(async () => {
  await d1.reset();
});

async function createSecondUser(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      "INSERT INTO users (email, time_zone, webauthn_user_id, created_at, verified_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(
      "second@example.com",
      "UTC",
      new Uint8Array([9, 8, 7, 6]),
      "2026-12-01T00:00:00.000Z",
      "2026-12-01T00:00:00.000Z",
    )
    .first<{ id: number }>();
  return row!.id;
}

describe("backup validation and preview", () => {
  it("rejects invalid JSON, wrong format, unsupported version, empty backup, and oversized files", () => {
    expect(inspectBackupText("{bad json")).toEqual({ ok: false, error: "Couldn't read this file as JSON." });
    expect(parseBackupData(null)).toEqual({ ok: false, error: "This file isn't a valid Off Roast backup." });
    expect(parseBackupData({ format: "other", version: 1, bags: [] })).toEqual({
      ok: false,
      error: "This file isn't an Off Roast backup.",
    });
    expect(parseBackupData({ format: "offroast", version: 2, bags: [] })).toEqual({
      ok: false,
      error: "This backup version (2) isn't supported.",
    });
    expect(parseBackupData({ format: "offroast", version: 1 })).toEqual({
      ok: false,
      error: "This backup file doesn't contain any data to restore.",
    });

    const oversized = "a".repeat(MAX_BACKUP_BYTES + 1);
    expect(inspectBackupText(oversized)).toEqual({
      ok: false,
      error: "This backup file is too large (maximum 5 MB).",
    });
  });

  it("rejects invalid dates, enums, numeric bounds, and freeze constraints", () => {
    const badDate = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [{ id: 1, name: "Bad", state: "open", amount_g: 250, roast_date: "not-a-date" }],
    });
    expect(badDate.ok).toBe(false);

    const badState = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [{ id: 1, name: "Bad", state: "invalid_state", amount_g: 250 }],
    });
    expect(badState.ok).toBe(false);

    const badAmount = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [{ id: 1, name: "Bad", state: "open", amount_g: 0 }],
    });
    expect(badAmount.ok).toBe(false);

    const badFreeze = parseBackupData({
      format: "offroast",
      version: 1,
      freezes: [
        { id: 1, bag_id: 1, started_on: "2026-12-10", ended_on: "2026-12-01", state_before: "open", mode: "bag" },
      ],
    });
    expect(badFreeze.ok).toBe(false);

    const badDoseFreeze = parseBackupData({
      format: "offroast",
      version: 1,
      freezes: [{ id: 1, bag_id: 1, started_on: "2026-12-01", ended_on: null, state_before: "sealed", mode: "doses" }],
    });
    expect(badDoseFreeze.ok).toBe(false);
  });

  it("formats preview counts concisely", () => {
    expect(
      formatBackupPreview({
        bags: 14,
        roasters: 6,
        origins: 1,
        tags: 18,
        freezes: 2,
        notes: 1,
        orders: 3,
        hasSettings: true,
        partial: false,
        exportedAt: "2026-12-28T00:00:00.000Z",
      }),
    ).toBe("14 bags, 6 roasters, 1 origin, 18 tags, 2 freezes, 1 note, 3 orders, Settings included");

    expect(
      formatBackupPreview({
        bags: 0,
        roasters: 0,
        origins: 0,
        tags: 0,
        freezes: 0,
        notes: 0,
        orders: 0,
        hasSettings: false,
        partial: true,
        exportedAt: null,
      }),
    ).toBe("No records found in this backup");
  });

  it("strips foreign or traversal image_key values while preserving target user keys", () => {
    expect(sanitizeImageKey("users/1/images/bags/1-abc.webp", 1)).toBe("users/1/images/bags/1-abc.webp");
    expect(sanitizeImageKey("users/1/images/bags/1-abc.webp", 2)).toBeNull();
    expect(sanitizeImageKey("legacy/bags/1.jpg", 1)).toBeNull();
    expect(sanitizeImageKey("users/1/../2/images/bags/1.webp", 1)).toBeNull();
    expect(sanitizeImageKey(null, 1)).toBeNull();
  });
});

describe("restoreBackup round-trip, remapping, merge, and replace", () => {
  async function seedRichAccount(db: D1Database, userId: number) {
    await updateSettings(db, userId, {
      weekly_grams: 350,
      price_tracking: true,
      agtron_enabled: true,
      show_roast_level: false,
    });
    await setRestEnabled(db, userId, true);
    await saveRestConfig(
      db,
      userId,
      restSettingsUpdate.parse({
        windows: {
          ultralight: { ready: 14, peak_start: 21, peak_end: 42 },
          extralight: { ready: 10, peak_start: 14, peak_end: 35 },
          light: { ready: 7, peak_start: 10, peak_end: 28 },
          medium_light: { ready: 5, peak_start: 7, peak_end: 21 },
          medium: { ready: 3, peak_start: 5, peak_end: 18 },
          medium_dark: { ready: 2, peak_start: 4, peak_end: 14 },
          dark: { ready: 1, peak_start: 3, peak_end: 10 },
        },
        decaf: { start: 3 },
      }),
    );

    const sub = await createSubscription(
      db,
      userId,
      subscriptionFields.parse({
        seller: "Sey Coffee",
        name: "Monthly 2-box",
        bags_per_box: 2,
        price_cents: 4200,
        shipping_cents: 500,
        tax_cents: 300,
        active: true,
      }),
    );

    const order = await createOrder(
      db,
      userId,
      orderCreate.parse({
        seller: "Sey Coffee",
        ordered_on: "2026-12-01",
        total_cents: 5000,
        shipping_cents: 500,
        tax_cents: 300,
        discount_cents: 0,
        note: "Holiday drop",
      }),
    );
    await db
      .prepare("UPDATE orders SET subscription_id = ? WHERE user_id = ? AND id = ?")
      .bind(sub.id, userId, order.id)
      .run();

    const bag = await createBag(
      db,
      userId,
      bagCreate.parse({
        name: "Worka Sakaro",
        state: "open",
        roaster: "Sey",
        origin: "Ethiopia",
        region: "Gedeb",
        producer: "Worka Cooperative",
        amount_g: 250,
        roast_date: "2026-12-02",
        roast_level: "light",
        agtron: 78,
        processing: ["Washed"],
        varietals: ["Heirloom"],
        tasting_notes: ["Jasmine", "White Peach"],
        order: { kind: "existing", id: order.id },
        item_cents: 2400,
      }),
      "2026-12-10",
    );

    // Give the roaster a custom rest_min_days and give the bag a user-scoped image_key
    await setRoasterRest(db, userId, bag.roaster!.id, 12);
    await db
      .prepare("UPDATE bags SET image_key = ? WHERE user_id = ? AND id = ?")
      .bind(`users/${userId}/images/bags/${bag.id}-photo.webp`, userId, bag.id)
      .run();

    await freezeBag(db, userId, bag.id, "2026-12-12", "bag");
    await thawBag(db, userId, bag.id, "2026-12-15");
    await addNote(db, userId, bag.id, "Super floral V60 at 93C.");
  }

  it("restores a full export into a different user account with safe FK remapping and strips foreign image_key", async () => {
    await seedRichAccount(d1.db, OWNER_ID);
    const exported = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"));
    const parsed = parseBackupData(exported);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const secondUserId = await createSecondUser(d1.db);
    // Pre-populate a dummy bag in second user so auto-increment IDs differ from OWNER_ID
    await createBag(
      d1.db,
      secondUserId,
      bagCreate.parse({ name: "Existing Bag", state: "sealed", roaster: "Other Roaster", amount_g: 200 }),
      "2026-12-01",
    );

    // An account with bags keeps its own settings unless they're chosen.
    const summary = await restoreBackup(d1.db, secondUserId, parsed.data, "merge", new Date(), new Map(), {
      settings: { weekly_grams: true, price_tracking: true, rest_decaf: true },
    });
    expect(summary.added.bags).toBe(1);
    expect(summary.added.roasters).toBe(1);
    expect(summary.added.origins).toBe(1);
    expect(summary.added.tags).toBe(4);
    expect(summary.added.freezes).toBe(1);
    expect(summary.added.notes).toBe(1);
    expect(summary.added.orders).toBe(1);
    expect(summary.added.settings).toBeGreaterThan(0);

    const secondExport = await buildExport(d1.db, secondUserId);
    expect(secondExport.bags).toHaveLength(2);
    const restoredBag = secondExport.bags.find((b) => b.name === "Worka Sakaro")!;
    expect(restoredBag).toBeTruthy();
    // Foreign user's image_key must be stripped
    expect(restoredBag.image_key).toBeNull();
    // Foreign keys must point to secondUser's own roaster, origin, order
    expect(
      secondExport.roasters.some((r) => r.id === restoredBag.roaster_id && r.name === "Sey" && r.rest_min_days === 12),
    ).toBe(true);
    expect(secondExport.origins.some((o) => o.id === restoredBag.origin_id && o.name === "Ethiopia")).toBe(true);
    expect(secondExport.orders.some((o) => o.id === restoredBag.order_id && o.total_cents === 5000)).toBe(true);
    expect(secondExport.freezes).toHaveLength(1);
    expect(secondExport.freezes[0].bag_id).toBe(restoredBag.id);
    expect(secondExport.bag_notes).toHaveLength(1);
    expect(secondExport.bag_notes[0].bag_id).toBe(restoredBag.id);
    expect(secondExport.bag_notes[0].body).toBe("Super floral V60 at 93C.");
    expect(secondExport.bag_tags.filter((bt) => bt.bag_id === restoredBag.id)).toHaveLength(4);
    expect(secondExport.settings.weekly_grams).toBe(350);
    expect(secondExport.settings.price_tracking).toBe(true);
    expect(secondExport.rest.decaf.start).toBe(3);

    // Running Merge a second time must be idempotent (0 new duplicates)
    const secondRun = await restoreBackup(d1.db, secondUserId, parsed.data, "merge");
    expect(secondRun.added.bags).toBe(0);
    expect(secondRun.skipped.bags).toBe(1);
    expect(secondRun.added.roasters).toBe(0);
    expect(secondRun.skipped.roasters).toBe(1);
    expect(secondRun.added.freezes).toBe(0);
    expect(secondRun.skipped.freezes).toBe(1);
    expect(secondRun.added.notes).toBe(0);
    expect(secondRun.skipped.notes).toBe(1);
    expect(secondRun.added.orders).toBe(0);
    expect(secondRun.skipped.orders).toBe(1);

    const afterSecondMerge = await buildExport(d1.db, secondUserId);
    expect(afterSecondMerge.bags).toHaveLength(2);
    expect(afterSecondMerge.freezes).toHaveLength(1);
    expect(afterSecondMerge.bag_notes).toHaveLength(1);
    expect(afterSecondMerge.orders).toHaveLength(1);
  });

  it("replaces existing account data cleanly in replace mode and preserves same-user image_key", async () => {
    await seedRichAccount(d1.db, OWNER_ID);
    const exported = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"));
    const parsed = parseBackupData(exported);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // Mutate account after backup: add an extra bag and change settings
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({ name: "Temporary Bag", state: "sealed", amount_g: 100 }),
      "2026-12-22",
    );
    await updateSettings(d1.db, OWNER_ID, { weekly_grams: 100 });

    const photos = new Map(exported.bags.map((b) => [String(b.image_key), 1234]));
    const summary = await restoreBackup(d1.db, OWNER_ID, parsed.data, "replace", new Date(), photos);
    expect(summary.mode).toBe("replace");
    expect(summary.added.bags).toBe(1);

    const afterReplace = await buildExport(d1.db, OWNER_ID);
    expect(afterReplace.bags).toHaveLength(1);
    expect(afterReplace.bags[0].name).toBe("Worka Sakaro");
    expect(afterReplace.bags[0].image_key).toMatch(/^users\/1\/images\/bags\//);
    expect(afterReplace.settings.weekly_grams).toBe(350);
    expect(afterReplace.freezes).toHaveLength(1);
    expect(afterReplace.bag_notes).toHaveLength(1);
    expect(afterReplace.orders).toHaveLength(1);
  });

  it("restores partial exports without requiring omitted sections", async () => {
    await seedRichAccount(d1.db, OWNER_ID);
    const partial = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"), {
      sections: ["bags"],
    });
    const parsed = parseBackupData(partial);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.preview.partial).toBe(true);
    expect(parsed.preview.bags).toBe(1);
    expect(parsed.preview.roasters).toBe(0);

    const secondUserId = await createSecondUser(d1.db);
    const summary = await restoreBackup(d1.db, secondUserId, parsed.data, "merge");
    expect(summary.added.bags).toBe(1);
    expect(summary.added.freezes).toBe(1);
    expect(summary.added.notes).toBe(1);

    const result = await buildExport(d1.db, secondUserId);
    expect(result.bags).toHaveLength(1);
    expect(result.bags[0].roaster_id).toBeNull();
    expect(result.bags[0].origin_id).toBeNull();
    expect(result.bags[0].order_id).toBeNull();
  });

  async function exportOfRichAccount() {
    await seedRichAccount(d1.db, OWNER_ID);
    const parsed = parseBackupData(await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z")));
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.data;
  }

  it("keeps the account untouched when a Replace fails partway", async () => {
    const data = await exportOfRichAccount();
    const before = await buildExport(d1.db, OWNER_ID, new Date("2026-12-21T12:00:00.000Z"));
    const broken = { ...data, bags: data.bags!.map((bag) => ({ ...bag, amount_g: -1 })) };

    await expect(restoreBackup(d1.db, OWNER_ID, broken, "replace")).rejects.toThrow();

    expect(await buildExport(d1.db, OWNER_ID, new Date("2026-12-21T12:00:00.000Z"))).toEqual(before);
  });

  it("refuses to Replace from a partial backup", async () => {
    await seedRichAccount(d1.db, OWNER_ID);
    const parsed = parseBackupData(await buildExport(d1.db, OWNER_ID, new Date(), { sections: ["bags"] }));
    if (!parsed.ok) throw new Error(parsed.error);

    await expect(restoreBackup(d1.db, OWNER_ID, parsed.data, "replace")).rejects.toThrow("Use Merge");

    expect((await buildExport(d1.db, OWNER_ID)).orders).toHaveLength(1);
  });

  it("leaves a bag that's already here without a second open freeze", async () => {
    const data = await exportOfRichAccount();
    const open = data.freezes!.map((f) => ({ ...f, started_on: "2026-12-25", ended_on: null }));

    const summary = await restoreBackup(d1.db, OWNER_ID, { ...data, freezes: open }, "merge");

    expect(summary.added.freezes).toBe(0);
    expect((await buildExport(d1.db, OWNER_ID)).freezes.filter((f) => f.ended_on === null)).toHaveLength(0);
  });

  it("drops a photo whose file is gone, and counts the size of one that's kept", async () => {
    const data = await exportOfRichAccount();
    const key = `users/${OWNER_ID}/images/bags/kept.jpg`;
    const bags = data.bags!.map((bag) => ({ ...bag, image_key: key }));
    const stored = () => d1.db.prepare("SELECT image_key, image_bytes FROM bags").first();

    await restoreBackup(d1.db, OWNER_ID, { ...data, bags }, "replace");
    expect(await stored()).toEqual({ image_key: null, image_bytes: 0 });

    await restoreBackup(d1.db, OWNER_ID, { ...data, bags }, "replace", new Date(), new Map([[key, 2048]]));
    expect(await stored()).toEqual({ image_key: key, image_bytes: 2048 });
  });

  it("splits a large restore into several statements", async () => {
    const data = await exportOfRichAccount();
    const bags = Array.from({ length: 1500 }, (_, i) => ({ ...data.bags![0], id: i + 1, name: `Bag ${i}` }));

    const summary = await restoreBackup(d1.db, OWNER_ID, { ...data, bags }, "replace");

    expect(summary.added.bags).toBe(1500);
  });

  it("previews without writing, then overwrites only the bags that were chosen", async () => {
    const data = await exportOfRichAccount();
    const bags = data.bags!.map((bag) => ({ ...bag, state: "empty" as const, emptied_on: "2026-12-19" }));
    const file = { ...data, bags };
    const before = await buildExport(d1.db, OWNER_ID, new Date("2026-12-21T12:00:00.000Z"));

    const { plan, reviewed } = await previewRestore(d1.db, OWNER_ID, file);

    expect(plan.bags.changed).toHaveLength(1);
    expect(plan.bags.changed[0].differences.map((d) => d.label)).toContain("State");
    expect(await buildExport(d1.db, OWNER_ID, new Date("2026-12-21T12:00:00.000Z"))).toEqual(before);

    const kept = await restoreBackup(d1.db, OWNER_ID, file, "merge");
    expect(kept.updated).toBe(0);
    expect((await buildExport(d1.db, OWNER_ID)).bags[0].state).not.toBe("empty");

    const used = await restoreBackup(
      d1.db,
      OWNER_ID,
      file,
      "merge",
      new Date(),
      new Map(),
      {
        update: [bags[0].id],
      },
      reviewed,
    );
    expect(used.updated).toBe(1);
    const after = await buildExport(d1.db, OWNER_ID);
    expect(after.bags).toHaveLength(1);
    expect(after.bags[0]).toMatchObject({ state: "empty", emptied_on: "2026-12-19" });
    expect(after.bag_tags).toEqual(before.bag_tags);
    expect(after.freezes).toHaveLength(before.freezes.length);
  });

  it("leaves out unchosen items, and the names only they use", async () => {
    const data = await exportOfRichAccount();
    const other = await createSecondUser(d1.db);

    const summary = await restoreBackup(d1.db, other, data, "merge", new Date(), new Map(), {
      skip: { bags: data.bags!.map((b) => b.id) },
    });

    expect(summary.added.bags).toBe(0);
    const after = await buildExport(d1.db, other);
    expect(after.bags).toHaveLength(0);
    expect(after.roasters).toHaveLength(0);
    expect(after.bag_notes).toHaveLength(0);
  });

  it("won't apply choices to an account that changed since the review", async () => {
    const data = await exportOfRichAccount();
    const { reviewed } = await previewRestore(d1.db, OWNER_ID, data);
    await d1.db.prepare("UPDATE bags SET state = 'empty'").run();

    await expect(restoreBackup(d1.db, OWNER_ID, data, "merge", new Date(), new Map(), {}, reviewed)).rejects.toThrow(
      "changed since this review",
    );
  });
});
