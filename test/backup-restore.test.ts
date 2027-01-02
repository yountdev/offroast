import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, freezeBag, thawBag } from "../src/lib/db/bags";
import { buildExport } from "../src/lib/db/export";
import { addNote } from "../src/lib/db/notes";
import { createOrder, createSubscription } from "../src/lib/db/pricing";
import { saveRestConfig, setRestEnabled, setRoasterRest } from "../src/lib/db/rest";
import { previewRestore, restoreBackup, sanitizeImageKey } from "../src/lib/db/restore";
import { updateSettings } from "../src/lib/db/stats";
import { MAX_BACKUP_BYTES, parseBackupData } from "../src/shared/backup";
import { inspectBackupText } from "../src/shared/backup-preview";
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
    expect(badFreeze).toEqual({ ok: false, error: "Freeze end date must be on or after start date." });

    const badDoseFreeze = parseBackupData({
      format: "offroast",
      version: 1,
      freezes: [{ id: 1, bag_id: 1, started_on: "2026-12-01", ended_on: null, state_before: "sealed", mode: "doses" }],
    });
    expect(badDoseFreeze).toEqual({ ok: false, error: "Dose freezes require an open bag." });
  });

  it("strips foreign or traversal image_key values while preserving target user keys", () => {
    expect(sanitizeImageKey("users/1/images/bags/1-abc.webp", 1)).toBe("users/1/images/bags/1-abc.webp");
    expect(sanitizeImageKey("users/1/images/bags/1-abc.webp", 2)).toBeNull();
    expect(sanitizeImageKey("legacy/bags/1.jpg", 1)).toBeNull();
    expect(sanitizeImageKey("users/1/../2/images/bags/1.webp", 1)).toBeNull();
    expect(sanitizeImageKey(null, 1)).toBeNull();
  });
});

describe("restoreBackup round-trip, remapping and merge", () => {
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
    const summary = await restoreBackup(d1.db, secondUserId, parsed.data, new Date(), new Map(), {
      settings: { weekly_grams: true, price_tracking: true, rest_decaf: true },
    });
    expect(summary.added.bags).toBe(1);
    expect(summary.added.roasters).toBe(1);
    expect(summary.added.origins).toBe(1);
    expect(summary.added.tags).toBe(4);
    expect(summary.added.freezes).toBe(1);
    expect(summary.added.notes).toBe(1);
    expect(summary.added.orders).toBe(1);
    expect(summary.added.subscriptions).toBe(1);
    expect(summary.added.sellers).toBe(1);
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
    const secondRun = await restoreBackup(d1.db, secondUserId, parsed.data);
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
    expect(secondRun.added.subscriptions).toBe(0);
    expect(secondRun.skipped.subscriptions).toBe(1);
    expect(secondRun.added.sellers).toBe(0);
    expect(secondRun.skipped.sellers).toBe(1);

    const afterSecondMerge = await buildExport(d1.db, secondUserId);
    expect(afterSecondMerge.bags).toHaveLength(2);
    expect(afterSecondMerge.freezes).toHaveLength(1);
    expect(afterSecondMerge.bag_notes).toHaveLength(1);
    expect(afterSecondMerge.orders).toHaveLength(1);
  });

  it("restores partial exports without requiring omitted sections", async () => {
    await seedRichAccount(d1.db, OWNER_ID);
    const partial = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"), {
      sections: ["bags"],
    });
    const parsed = parseBackupData(partial);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.bags).toHaveLength(1);
    expect(parsed.data.roasters).toBeUndefined();

    const secondUserId = await createSecondUser(d1.db);
    const summary = await restoreBackup(d1.db, secondUserId, parsed.data);
    expect(summary.added.bags).toBe(1);
    expect(summary.added.freezes).toBe(1);
    expect(summary.added.notes).toBe(1);

    const result = await buildExport(d1.db, secondUserId);
    expect(result.bags).toHaveLength(1);
    expect(result.bags[0].roaster_id).toBeNull();
    expect(result.bags[0].origin_id).toBeNull();
    expect(result.bags[0].order_id).toBeNull();
  });

  async function empty(userId: number) {
    for (const table of ["bag_tags", "freezes", "bag_notes", "bags", "orders", "subscriptions", "sellers", "tags"]) {
      await d1.db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId).run();
    }
  }

  async function exportOfRichAccount() {
    await seedRichAccount(d1.db, OWNER_ID);
    const parsed = parseBackupData(await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z")));
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.data;
  }

  it("keeps the account untouched when a restore fails partway", async () => {
    const data = await exportOfRichAccount();
    const before = await buildExport(d1.db, OWNER_ID, new Date("2026-12-21T12:00:00.000Z"));
    const broken = { ...data, bags: data.bags!.map((bag) => ({ ...bag, name: "Broken", amount_g: -1 })) };

    await expect(restoreBackup(d1.db, OWNER_ID, broken)).rejects.toThrow();

    expect(await buildExport(d1.db, OWNER_ID, new Date("2026-12-21T12:00:00.000Z"))).toEqual(before);
  });

  it("leaves a bag that's already here without a second open freeze", async () => {
    const data = await exportOfRichAccount();
    const open = data.freezes!.map((f) => ({ ...f, started_on: "2026-12-25", ended_on: null }));

    const summary = await restoreBackup(d1.db, OWNER_ID, { ...data, freezes: open });

    expect(summary.added.freezes).toBe(0);
    expect((await buildExport(d1.db, OWNER_ID)).freezes.filter((f) => f.ended_on === null)).toHaveLength(0);
  });

  it("drops a photo whose file is gone, and counts the size of one that's kept", async () => {
    const data = await exportOfRichAccount();
    const key = `users/${OWNER_ID}/images/bags/kept.jpg`;
    const bags = data.bags!.map((bag) => ({ ...bag, image_key: key }));
    const stored = () => d1.db.prepare("SELECT image_key, image_bytes FROM bags").first();

    await empty(OWNER_ID);
    await restoreBackup(d1.db, OWNER_ID, { ...data, bags });
    expect(await stored()).toEqual({ image_key: null, image_bytes: 0 });

    await empty(OWNER_ID);
    await restoreBackup(d1.db, OWNER_ID, { ...data, bags }, new Date(), new Map([[key, 2048]]));
    expect(await stored()).toEqual({ image_key: key, image_bytes: 2048 });
  });

  it("splits a large restore into several statements", async () => {
    const data = await exportOfRichAccount();
    const bags = Array.from({ length: 1500 }, (_, i) => ({ ...data.bags![0], id: i + 1, name: `Bag ${i}` }));

    const summary = await restoreBackup(d1.db, OWNER_ID, { ...data, bags });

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

    const kept = await restoreBackup(d1.db, OWNER_ID, file);
    expect(kept.updated).toBe(0);
    expect((await buildExport(d1.db, OWNER_ID)).bags[0].state).not.toBe("empty");

    const used = await restoreBackup(
      d1.db,
      OWNER_ID,
      file,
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

    const summary = await restoreBackup(d1.db, other, data, new Date(), new Map(), {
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

    await expect(restoreBackup(d1.db, OWNER_ID, data, new Date(), new Map(), {}, reviewed)).rejects.toThrow(
      "changed since this review",
    );
  });

  it("matches partial exports without duplicating bags or wiping omitted tags and freezes", async () => {
    await seedRichAccount(d1.db, OWNER_ID);
    const before = await buildExport(d1.db, OWNER_ID, new Date("2026-12-21T12:00:00.000Z"));
    const partialRaw = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"), {
      sections: ["bags"],
    });
    const parsed = parseBackupData(partialRaw);
    if (!parsed.ok) throw new Error(parsed.error);

    const { plan } = await previewRestore(d1.db, OWNER_ID, parsed.data);
    expect(plan.bags.new).toHaveLength(0);
    expect(plan.bags.changed).toHaveLength(0);
    expect(plan.bags.same).toBe(before.bags.length);

    // Updating a bag from a backup without tags or freezes must keep existing tasting notes and freezes.
    const { freezes: _f, bag_tags: _bt, ...withoutTagsOrFreezes } = parsed.data;
    const changed = {
      ...withoutTagsOrFreezes,
      bags: parsed.data.bags!.map((b) => ({ ...b, state: "empty" as const, emptied_on: "2026-12-19" })),
    };
    const { plan: changedPlan, reviewed } = await previewRestore(d1.db, OWNER_ID, changed);
    expect(changedPlan.bags.changed).toHaveLength(1);
    expect(changedPlan.bags.changed[0].differences.map((d) => d.label)).not.toContain("Tasting notes");
    expect(changedPlan.bags.changed[0].differences.map((d) => d.label)).not.toContain("Freezes");

    await restoreBackup(d1.db, OWNER_ID, changed, new Date(), new Map(), { update: [changed.bags[0].id] }, reviewed);
    const after = await buildExport(d1.db, OWNER_ID, new Date("2026-12-21T12:00:00.000Z"));
    expect(after.bags).toHaveLength(before.bags.length);
    expect(after.bag_tags).toEqual(before.bag_tags);
    expect(after.freezes).toEqual(before.freezes);
  });

  it("rejects duplicate ids and broken bag-state / open-freeze combinations", () => {
    const dupBags = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [
        { id: 1, name: "A", state: "sealed", amount_g: 250 },
        { id: 1, name: "B", state: "sealed", amount_g: 250 },
      ],
    });
    expect(dupBags).toEqual({ ok: false, error: 'This file looks damaged or edited. Check "bags.1.id" in it.' });

    const frozenNoFreeze = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [{ id: 1, name: "A", state: "frozen", amount_g: 250 }],
      freezes: [],
    });
    expect(frozenNoFreeze).toEqual({ ok: false, error: "A frozen bag needs an open bag freeze." });

    const emptyWithOpenFreeze = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [{ id: 1, name: "A", state: "empty", amount_g: 250 }],
      freezes: [{ bag_id: 1, started_on: "2026-12-01", state_before: "open", mode: "bag" }],
    });
    expect(emptyWithOpenFreeze).toEqual({ ok: false, error: "A sealed or finished bag cannot have an open freeze." });

    const openWithBagFreeze = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [{ id: 1, name: "A", state: "open", amount_g: 250 }],
      freezes: [{ bag_id: 1, started_on: "2026-12-01", state_before: "open", mode: "bag" }],
    });
    expect(openWithBagFreeze).toEqual({ ok: false, error: "An open bag can only have an open dose freeze." });

    const twoOpenFreezes = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [{ id: 1, name: "A", state: "frozen", amount_g: 250 }],
      freezes: [
        { bag_id: 1, started_on: "2026-12-01", state_before: "open", mode: "bag" },
        { bag_id: 1, started_on: "2026-12-02", state_before: "open", mode: "bag" },
      ],
    });
    expect(twoOpenFreezes).toEqual({ ok: false, error: "A bag can have at most one open freeze." });

    const openWithDoseFreeze = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [{ id: 1, name: "A", state: "open", amount_g: 250 }],
      freezes: [{ bag_id: 1, started_on: "2026-12-01", state_before: "open", mode: "doses" }],
    });
    expect(openWithDoseFreeze.ok).toBe(true);
  });

  it("handles case-duplicate roasters when the first id is skipped and omits unused sellers", async () => {
    const other = await createSecondUser(d1.db);
    const parsed = parseBackupData({
      format: "offroast",
      version: 1,
      roasters: [
        { id: 1, name: "Sey" },
        { id: 2, name: "sey" },
      ],
      sellers: [{ id: 1, name: "Trade Coffee" }],
      orders: [{ id: 1, seller_id: 1, ordered_on: "2026-12-01", total_cents: 2400 }],
      bags: [
        { id: 1, name: "Skip me", state: "sealed", amount_g: 250, roaster_id: 1 },
        { id: 2, name: "Keep me", state: "sealed", amount_g: 250, roaster_id: 2 },
      ],
    });
    if (!parsed.ok) throw new Error(parsed.error);

    const summary = await restoreBackup(d1.db, other, parsed.data, new Date(), new Map(), {
      skip: { bags: [1], orders: [1] },
    });
    expect(summary.added.bags).toBe(1);
    const after = await buildExport(d1.db, other);
    expect(after.roasters.map((r) => r.name)).toEqual(["sey"]);
    expect(after.sellers).toHaveLength(0);
  });

  it("rejects changing a frozen bag's state when the backup omits freeze history", async () => {
    const bag = await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({ name: "Frozen Lot", state: "open", amount_g: 250, roast_date: "2026-12-01" }),
      "2026-12-05",
    );
    await freezeBag(d1.db, OWNER_ID, bag.id, "2026-12-06", "bag");

    const exported = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"));
    const { freezes: _omitted, ...withoutFreezes } = exported;

    for (const nextState of ["sealed", "empty", "open"] as const) {
      const parsed = parseBackupData({
        ...withoutFreezes,
        bags: withoutFreezes.bags.map((b) => ({
          ...b,
          state: nextState,
          emptied_on: nextState === "empty" ? "2026-12-10" : null,
        })),
      });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;

      const { plan, reviewed } = await previewRestore(d1.db, OWNER_ID, parsed.data);
      expect(plan.bags.changed).toHaveLength(0);
      expect(plan.problems).toHaveLength(1);
      expect(plan.problems[0].reason).toContain("freeze history");

      await expect(
        restoreBackup(d1.db, OWNER_ID, parsed.data, new Date(), new Map(), { update: [bag.id] }, reviewed),
      ).rejects.toThrow("freeze history");
    }

    // The frozen bag and its active freeze remain intact and re-exportable.
    const after = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"));
    expect(after.bags[0].state).toBe("frozen");
    expect(after.freezes.filter((f) => f.ended_on === null)).toHaveLength(1);
    expect(parseBackupData(after).ok).toBe(true);
  });

  it("does not duplicate notes without created_at when restoring the same file twice", async () => {
    for (const exported_at of ["2026-12-20T12:00:00.000Z", undefined]) {
      await d1.reset();
      const parsed = parseBackupData({
        format: "offroast",
        version: 1,
        ...(exported_at ? { exported_at } : {}),
        bags: [{ id: 1, name: "Timeless Lot", state: "open", amount_g: 250, roast_date: "2026-12-01" }],
        bag_notes: [{ bag_id: 1, body: "Dialed in at 93C, juicy finish." }],
      });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;

      const first = await restoreBackup(d1.db, OWNER_ID, parsed.data, new Date("2026-12-20T10:00:00.000Z"));
      expect(first.added.notes).toBe(1);

      const second = await restoreBackup(d1.db, OWNER_ID, parsed.data, new Date("2026-12-21T15:30:00.000Z"));
      expect(second.added.notes).toBe(0);
      expect(second.skipped.notes).toBe(1);

      const after = await buildExport(d1.db, OWNER_ID);
      expect(after.bag_notes).toHaveLength(1);
      expect(after.bag_notes[0].body).toBe("Dialed in at 93C, juicy finish.");
      expect(after.bag_notes[0].created_at).toBe(exported_at ?? "1970-01-01T00:00:00.000Z");
    }
  });

  it("aborts the write transaction if an edit slips in after checking the review fingerprint", async () => {
    const data = await exportOfRichAccount();
    const file = {
      ...data,
      bags: [...data.bags!, { ...data.bags![0], id: 999, name: "Added During Race", roast_date: "2026-12-18" }],
    };
    const { reviewed } = await previewRestore(d1.db, OWNER_ID, file);

    // Intercept the write batch (call #2) to simulate an edit committing after readAccount + fingerprint check.
    let batchCalls = 0;
    const racingDb = new Proxy(d1.db, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            batchCalls += 1;
            if (batchCalls === 2) {
              await target.prepare("UPDATE bags SET state = 'empty' WHERE user_id = ?").bind(OWNER_ID).run();
            }
            return target.batch(stmts);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    await expect(restoreBackup(racingDb, OWNER_ID, file, new Date(), new Map(), {}, reviewed)).rejects.toThrow(
      "changed since this review",
    );

    // The concurrent edit stays, and the restore's new bag was rolled back.
    const after = await buildExport(d1.db, OWNER_ID);
    expect(after.bags).toHaveLength(1);
    expect(after.bags[0].state).toBe("empty");
    expect(after.bags.some((b) => b.name === "Added During Race")).toBe(false);
  });

  it("treats a rest window edit between preview and apply as stale even when the plan summary is unchanged", async () => {
    const data = await exportOfRichAccount();
    const withLightReady = (ready: number) =>
      restSettingsUpdate.parse({
        windows: {
          ...data.rest!.windows!,
          light: { ...data.rest!.windows!.light, ready },
        },
        decaf: data.rest!.decaf!,
      });

    // Account starts with light rest window ready = 4 days; backup has 7 days.
    await saveRestConfig(d1.db, OWNER_ID, withLightReady(4));
    const { plan: firstPlan, reviewed } = await previewRestore(d1.db, OWNER_ID, data);
    expect(firstPlan.settings.find((s) => s.key === "rest_windows")).toMatchObject({
      yours: "Light: ready 4d, peak 10–28d",
      backup: "Light: ready 7d, peak 10–28d",
    });

    // User edits light rest window ready from 4 to 6 days between preview and apply.
    await saveRestConfig(d1.db, OWNER_ID, withLightReady(6));

    await expect(
      restoreBackup(d1.db, OWNER_ID, data, new Date(), new Map(), { settings: { rest_windows: true } }, reviewed),
    ).rejects.toThrow("changed since this review");

    // Rest window stays at 6 days instead of being overwritten with the backup's 7 days.
    const after = await buildExport(d1.db, OWNER_ID);
    expect(after.rest.windows.light.ready).toBe(6);
  });

  it("handles partial exports without freezes containing matched and new frozen bags", async () => {
    const existing = await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        name: "Already Frozen",
        state: "sealed",
        amount_g: 250,
        roast_date: "2026-12-01",
      }),
      "2026-12-05",
    );
    await freezeBag(d1.db, OWNER_ID, existing.id, "2026-12-06", "bag");

    const parsed = parseBackupData({
      format: "offroast",
      version: 1,
      bags: [
        {
          id: 1,
          name: "Already Frozen",
          state: "frozen",
          amount_g: 250,
          roast_date: "2026-12-01",
          roast_level: "light",
        },
        {
          id: 2,
          name: "Brand New Frozen",
          state: "frozen",
          amount_g: 250,
          roast_date: "2026-12-10",
        },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const { plan, reviewed } = await previewRestore(d1.db, OWNER_ID, parsed.data);
    expect(plan.bags.changed).toHaveLength(1);
    expect(plan.bags.changed[0].title).toBe("Already Frozen");
    expect(plan.bags.new).toHaveLength(0);
    expect(plan.problems).toContainEqual({
      title: "Brand New Frozen",
      reason: "This backup doesn’t include freeze history, so a new frozen bag can’t be added.",
    });

    const summary = await restoreBackup(d1.db, OWNER_ID, parsed.data, new Date(), new Map(), { update: [1] }, reviewed);
    expect(summary.updated).toBe(1);
    expect(summary.added.bags).toBe(0);
    expect(summary.skipped.bags).toBe(1);

    const after = await buildExport(d1.db, OWNER_ID);
    expect(after.bags).toHaveLength(1);
    expect(after.bags[0].name).toBe("Already Frozen");
    expect(after.bags[0].state).toBe("frozen");
    expect(after.bags[0].roast_level).toBe("light");
    expect(after.freezes.filter((f) => f.ended_on === null)).toHaveLength(1);
  });

  it("matches existing bags when region, producer, or farm change instead of adding duplicates", async () => {
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        name: "Bona Zuria",
        roaster: "Airworks",
        origin: "Ethiopia",
        amount_g: 100,
        roast_date: "2026-11-07",
        roast_level: "light",
      }),
      "2026-12-05",
    );

    const exported = await buildExport(d1.db, OWNER_ID);
    const parsed = parseBackupData({
      ...exported,
      bags: exported.bags.map((bag) => ({
        ...bag,
        region: "Bona Zuria, Sidama",
        producer: "Tsegab Ayele, Tulu family",
        farm: "Bare Station",
        roast_level: "ultralight",
      })),
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const { plan, reviewed } = await previewRestore(d1.db, OWNER_ID, parsed.data);
    expect(plan.bags.new).toHaveLength(0);
    expect(plan.bags.changed).toHaveLength(1);
    expect(plan.bags.changed[0].differences).toEqual([
      { label: "Region", yours: "None", backup: "Bona Zuria, Sidama" },
      { label: "Producer", yours: "None", backup: "Tsegab Ayele, Tulu family" },
      { label: "Farm", yours: "None", backup: "Bare Station" },
      { label: "Roast level", yours: "Light", backup: "Ultralight" },
    ]);

    const summary = await restoreBackup(
      d1.db,
      OWNER_ID,
      parsed.data,
      new Date(),
      new Map(),
      { update: [parsed.data.bags![0].id] },
      reviewed,
    );
    expect(summary.updated).toBe(1);
    expect(summary.added.bags).toBe(0);

    const after = await buildExport(d1.db, OWNER_ID);
    expect(after.bags).toHaveLength(1);
    expect(after.bags[0].region).toBe("Bona Zuria, Sidama");
    expect(after.bags[0].producer).toBe("Tsegab Ayele, Tulu family");
    expect(after.bags[0].farm).toBe("Bare Station");
    expect(after.bags[0].roast_level).toBe("ultralight");
  });

  it("formats decaf rest shift as percentage and rest window diffs per differing roast level", async () => {
    const data = await exportOfRichAccount();
    await saveRestConfig(
      d1.db,
      OWNER_ID,
      restSettingsUpdate.parse({
        windows: {
          ...data.rest!.windows!,
          light: { ready: 14, peak_start: 21, peak_end: 42 },
          dark: { ready: 2, peak_start: 4, peak_end: 14 },
        },
        decaf: { start: 25 },
      }),
    );

    const { plan } = await previewRestore(d1.db, OWNER_ID, data);
    expect(plan.settings.find((s) => s.key === "rest_decaf")).toMatchObject({
      label: "Decaf rest",
      yours: "25%",
      backup: "3%",
    });
    expect(plan.settings.find((s) => s.key === "rest_windows")).toMatchObject({
      label: "Rest window lengths",
      yours: "Light: ready 14d, peak 21–42d; Dark: ready 2d, peak 4–14d",
      backup: "Light: ready 7d, peak 10–28d; Dark: ready 1d, peak 3–10d",
    });
  });

  it("marks standalone list names separately from item-tied names in previewRestore", async () => {
    const other = await createSecondUser(d1.db);
    const parsed = parseBackupData({
      format: "offroast",
      version: 1,
      roasters: [
        { id: 1, name: "Sey" },
        { id: 2, name: "La Cabra" },
      ],
      origins: [
        { id: 1, name: "Ethiopia" },
        { id: 2, name: "Colombia" },
      ],
      tags: [
        { id: 1, kind: "processing", name: "Washed" },
        { id: 2, kind: "processing", name: "Natural" },
      ],
      sellers: [
        { id: 1, name: "Trade" },
        { id: 2, name: "Fellow Drops" },
      ],
      bags: [{ id: 1, name: "Worka", state: "sealed", amount_g: 250, roaster_id: 1, origin_id: 1 }],
      bag_tags: [{ bag_id: 1, tag_id: 1 }],
      orders: [{ id: 1, seller_id: 1, ordered_on: "2026-12-01", total_cents: 2400 }],
    });
    if (!parsed.ok) throw new Error(parsed.error);

    const { plan } = await previewRestore(d1.db, other, parsed.data);
    expect(plan.lists).toEqual([
      { label: "Roasters", names: ["Sey", "La Cabra"], standalone: ["La Cabra"] },
      { label: "Origins", names: ["Ethiopia", "Colombia"], standalone: ["Colombia"] },
      { label: "Tags", names: ["Washed", "Natural"], standalone: ["Natural"] },
      { label: "Sellers", names: ["Trade", "Fellow Drops"], standalone: ["Fellow Drops"] },
    ]);

    // Skipping the new bag and order still inserts the standalone names.
    const summary = await restoreBackup(d1.db, other, parsed.data, new Date(), new Map(), {
      skip: { bags: [1], orders: [1] },
    });
    expect(summary.added.roasters).toBe(1);
    expect(summary.added.origins).toBe(1);
    expect(summary.added.tags).toBe(1);
    expect(summary.added.sellers).toBe(1);
  });

  it("drives updateBags from json_each by primary key while preserving columns, triggers, and tenant isolation", async () => {
    const ownerOrder = await createOrder(
      d1.db,
      OWNER_ID,
      orderCreate.parse({
        seller: "Sey Coffee",
        ordered_on: "2026-12-01",
        total_cents: 2400,
      }),
    );
    const ownerBag = await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        name: "Worka Sakaro",
        state: "open",
        roaster: "Sey",
        origin: "Ethiopia",
        region: "Gedeb",
        amount_g: 250,
        roast_date: "2026-12-02",
        roast_level: "light",
        agtron: 78,
        order: { kind: "existing", id: ownerOrder.id },
        item_cents: 2400,
      }),
      "2026-12-10",
    );
    const ownerUnlinkedBag = await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        name: "Unlinked Lot",
        state: "sealed",
        amount_g: 250,
        roast_date: "2026-12-03",
      }),
      "2026-12-10",
    );

    const otherUser = await createSecondUser(d1.db);
    const otherOrder = await createOrder(
      d1.db,
      otherUser,
      orderCreate.parse({
        seller: "La Cabra",
        ordered_on: "2026-12-01",
        total_cents: 2600,
      }),
    );
    const otherBag = await createBag(
      d1.db,
      otherUser,
      bagCreate.parse({
        name: "Other User Bag",
        state: "sealed",
        roaster: "La Cabra",
        origin: "Colombia",
        amount_g: 250,
        roast_date: "2026-12-04",
        roast_level: "medium",
        order: { kind: "existing", id: otherOrder.id },
      }),
      "2026-12-10",
    );

    // Backdate changed_at so we can verify bags_sync_update fires on restore update.
    const oldChangedAt = "2026-01-01T00:00:00.000Z";
    await d1.db
      .prepare("UPDATE bags SET changed_at = ? WHERE user_id = ? AND id = ?")
      .bind(oldChangedAt, OWNER_ID, ownerBag.id)
      .run();

    const exported = await buildExport(d1.db, OWNER_ID);
    const parsed = parseBackupData({
      ...exported,
      bags: exported.bags.map((bag) =>
        bag.id === ownerBag.id
          ? {
              ...bag,
              region: "Yirgacheffe",
              producer: "Worka Cooperative",
              roast_level: "ultralight",
              agtron: 84,
              order_id: null,
            }
          : bag,
      ),
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const { reviewed } = await previewRestore(d1.db, OWNER_ID, parsed.data);

    const capturedSql: string[] = [];
    const trackedDb = new Proxy(d1.db, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (query: string) => {
            if (query.startsWith("UPDATE bags")) capturedSql.push(query);
            return target.prepare(query);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const summary = await restoreBackup(
      trackedDb,
      OWNER_ID,
      parsed.data,
      new Date(),
      new Map(),
      { update: [ownerBag.id] },
      reviewed,
    );
    expect(summary.updated).toBe(1);
    expect(capturedSql).toHaveLength(1);

    // Verify SQLite scans json_each first and searches bags by INTEGER PRIMARY KEY.
    const { results: planRows } = await d1.db
      .prepare(`EXPLAIN QUERY PLAN ${capturedSql[0]}`)
      .bind("[]", OWNER_ID)
      .all<{ detail: string }>();
    const details = planRows.map((row) => row.detail);
    const scanIndex = details.findIndex((detail) => /SCAN j\b/.test(detail));
    const searchIndex = details.findIndex((detail) => /SEARCH bags USING INTEGER PRIMARY KEY/.test(detail));
    expect(scanIndex).toBeGreaterThanOrEqual(0);
    expect(searchIndex).toBeGreaterThan(scanIndex);
    expect(details.some((detail) => detail.includes("bags_user_order"))).toBe(false);

    // Verify updated columns, COALESCE(bags.order_id, ...), and bags_sync_update trigger.
    const updatedRow = await d1.db
      .prepare(
        "SELECT region, producer, roast_level, agtron, order_id, changed_at FROM bags WHERE user_id = ? AND id = ?",
      )
      .bind(OWNER_ID, ownerBag.id)
      .first<{
        region: string | null;
        producer: string | null;
        roast_level: string | null;
        agtron: number | null;
        order_id: number | null;
        changed_at: string;
      }>();
    expect(updatedRow).toMatchObject({
      region: "Yirgacheffe",
      producer: "Worka Cooperative",
      roast_level: "ultralight",
      agtron: 84,
      order_id: ownerOrder.id,
    });
    expect(updatedRow!.changed_at).not.toBe(oldChangedAt);

    // Verify other user's bag was untouched by restoreBackup.
    const otherBefore = await d1.db
      .prepare("SELECT name, state, roast_level, order_id FROM bags WHERE user_id = ? AND id = ?")
      .bind(otherUser, otherBag.id)
      .first<{ name: string; state: string; roast_level: string | null; order_id: number | null }>();
    expect(otherBefore).toEqual({
      name: "Other User Bag",
      state: "sealed",
      roast_level: "medium",
      order_id: otherOrder.id,
    });

    // Verify cross-user bag IDs in the JSON payload update zero rows under +bags.user_id = ?2.
    const crossUserPayload = JSON.stringify([
      {
        id: otherBag.id,
        name: "Tampered",
        state: "finished",
        amount_g: 100,
        roast_level: "dark",
        order_id: null,
        updated_at: "2026-12-20 00:00:00",
      },
    ]);
    const crossUserResult = await d1.db.prepare(capturedSql[0]).bind(crossUserPayload, OWNER_ID).run();
    expect(crossUserResult.meta.changes).toBe(0);

    const otherAfter = await d1.db
      .prepare("SELECT name, state, roast_level, order_id FROM bags WHERE user_id = ? AND id = ?")
      .bind(otherUser, otherBag.id)
      .first<{ name: string; state: string; roast_level: string | null; order_id: number | null }>();
    expect(otherAfter).toEqual(otherBefore);

    // Verify bags_owner_update trigger still rejects cross-user order_id references.
    const badOrderPayload = JSON.stringify([
      {
        id: ownerUnlinkedBag.id,
        name: "Unlinked Lot",
        state: "sealed",
        amount_g: 250,
        order_id: otherOrder.id,
        updated_at: "2026-12-20 00:00:00",
      },
    ]);
    await expect(d1.db.prepare(capturedSql[0]).bind(badOrderPayload, OWNER_ID).run()).rejects.toThrow(/owner mismatch/);
  });

  it("reuses a module-level Intl.DateTimeFormat without per-call allocations during previewRestore and restoreBackup", async () => {
    const data = await exportOfRichAccount();
    const changed = {
      ...data,
      bags: data.bags!.map((bag) => ({ ...bag, state: "empty" as const, emptied_on: "2026-12-19" })),
      freezes: data.freezes!.map((f) => ({ ...f, ended_on: "2026-12-16" })),
      orders: [
        ...data.orders!,
        { ...data.orders![0], id: 999, ordered_on: "2026-12-18", total_cents: 3200, note: "Extra order" },
      ],
    };

    const dateTimeFormatSpy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      const { plan, reviewed } = await previewRestore(d1.db, OWNER_ID, changed);
      expect(plan.bags.changed).toHaveLength(1);
      expect(plan.bags.changed[0].differences.map((d) => d.label)).toEqual(["State", "Finished", "Freezes"]);
      expect(plan.orders.new).toHaveLength(1);
      expect(dateTimeFormatSpy).toHaveBeenCalledTimes(0);

      const noUpdateSummary = await restoreBackup(d1.db, OWNER_ID, changed, new Date(), new Map(), {}, reviewed);
      expect(noUpdateSummary.updated).toBe(0);
      expect(noUpdateSummary.added.orders).toBe(1);
      expect(dateTimeFormatSpy).toHaveBeenCalledTimes(0);

      const { reviewed: secondReviewed } = await previewRestore(d1.db, OWNER_ID, changed);
      const updateSummary = await restoreBackup(
        d1.db,
        OWNER_ID,
        changed,
        new Date(),
        new Map(),
        { update: [changed.bags[0].id] },
        secondReviewed,
      );
      expect(updateSummary.updated).toBe(1);
      expect(dateTimeFormatSpy).toHaveBeenCalledTimes(0);
    } finally {
      dateTimeFormatSpy.mockRestore();
    }
  });

  it("verifies reviewed fingerprints for empty, settings-only, and skip/update choices", async () => {
    const data = await exportOfRichAccount();
    await updateSettings(d1.db, OWNER_ID, { weekly_grams: 200 });
    const file = {
      ...data,
      bags: [
        ...data.bags!.map((b) => ({ ...b, state: "empty" as const, emptied_on: "2026-12-19" })),
        { ...data.bags![0], id: 999, name: "Extra Bag", roast_date: "2026-12-18" },
      ],
    };

    const { reviewed } = await previewRestore(d1.db, OWNER_ID, file);

    // Settings-only choices take the single-pass path and still validate reviewed.
    const settingsOnly = await restoreBackup(
      d1.db,
      OWNER_ID,
      file,
      new Date(),
      new Map(),
      { settings: { weekly_grams: true } },
      reviewed,
    );
    expect(settingsOnly.added.settings).toBe(1);
    expect(settingsOnly.added.bags).toBe(1);

    // Stale reviewed token must be rejected for both empty choices and skip/update choices.
    await expect(restoreBackup(d1.db, OWNER_ID, file, new Date(), new Map(), {}, reviewed)).rejects.toThrow(
      "changed since this review",
    );
    await expect(
      restoreBackup(
        d1.db,
        OWNER_ID,
        file,
        new Date(),
        new Map(),
        { skip: { bags: [999] }, update: [file.bags[0].id] },
        reviewed,
      ),
    ).rejects.toThrow("changed since this review");

    // Stale reviewed check must run before freeze-state conflict check when update is non-empty.
    await d1.reset();
    const frozenBag = await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({ name: "Frozen Check", state: "open", amount_g: 250, roast_date: "2026-12-01" }),
      "2026-12-05",
    );
    await freezeBag(d1.db, OWNER_ID, frozenBag.id, "2026-12-06", "bag");
    const exported = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"));
    const { freezes: _omitted, ...withoutFreezes } = exported;
    const parsed = parseBackupData({
      ...withoutFreezes,
      bags: withoutFreezes.bags.map((b) => ({ ...b, state: "empty" as const, emptied_on: "2026-12-10" })),
    });
    if (!parsed.ok) throw new Error(parsed.error);
    const { reviewed: frozenReviewed } = await previewRestore(d1.db, OWNER_ID, parsed.data);
    await updateSettings(d1.db, OWNER_ID, { weekly_grams: 450 });
    await expect(
      restoreBackup(d1.db, OWNER_ID, parsed.data, new Date(), new Map(), { update: [frozenBag.id] }, frozenReviewed),
    ).rejects.toThrow("changed since this review");
  });

  it("compares freeze history structurally, ignoring state_before and input order", async () => {
    const bag = await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({ name: "Multi Freeze", state: "open", amount_g: 250, roast_date: "2026-12-01" }),
      "2026-12-02",
    );
    await freezeBag(d1.db, OWNER_ID, bag.id, "2026-12-03", "bag");
    await thawBag(d1.db, OWNER_ID, bag.id, "2026-12-05");
    await freezeBag(d1.db, OWNER_ID, bag.id, "2026-12-07", "doses");
    await thawBag(d1.db, OWNER_ID, bag.id, "2026-12-09");

    const exported = await buildExport(d1.db, OWNER_ID, new Date("2026-12-20T12:00:00.000Z"));
    const parsed = parseBackupData(exported);
    if (!parsed.ok) throw new Error(parsed.error);

    // Reversed order and differing state_before should still match as identical.
    const reordered = {
      ...parsed.data,
      freezes: [...parsed.data.freezes!].reverse().map((f) => ({
        ...f,
        state_before: f.state_before === "open" ? ("sealed" as const) : ("open" as const),
      })),
    };
    const { plan: samePlan } = await previewRestore(d1.db, OWNER_ID, reordered);
    expect(samePlan.bags.changed).toHaveLength(0);
    expect(samePlan.bags.same).toBe(1);

    // Changing mode between "bag" and "doses" must report a Freezes difference.
    const modeChanged = {
      ...parsed.data,
      freezes: parsed.data.freezes!.map((f) => (f.mode === "doses" ? { ...f, mode: "bag" as const } : f)),
    };
    const { plan: diffPlan } = await previewRestore(d1.db, OWNER_ID, modeChanged);
    expect(diffPlan.bags.changed).toHaveLength(1);
    expect(diffPlan.bags.changed[0].differences).toEqual([
      {
        label: "Freezes",
        yours: "Dec 3, 2026 to Dec 5, 2026, Dec 7, 2026 to Dec 9, 2026 (doses)",
        backup: "Dec 3, 2026 to Dec 5, 2026, Dec 7, 2026 to Dec 9, 2026",
      },
    ]);
  });

  it("skips preparing write statements during previewRestore", async () => {
    const data = await exportOfRichAccount();
    const other = await createSecondUser(d1.db);
    const preparedSql: string[] = [];
    const spyingDb = new Proxy(d1.db, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            preparedSql.push(sql);
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const { plan } = await previewRestore(spyingDb, other, data);
    expect(plan.bags.new).toHaveLength(1);
    expect(preparedSql.some((sql) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql))).toBe(false);
  });
});
