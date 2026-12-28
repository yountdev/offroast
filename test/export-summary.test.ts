import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { buildExport, exportSummary } from "../src/lib/db/export";
import { bagCreate } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";

let d1: Awaited<ReturnType<typeof localD1>>;
const TODAY = "2026-12-10";
const NOW = new Date("2026-12-10T12:00:00Z");

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const add = (fields: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
  return createBag(d1.db, OWNER_ID, bag, TODAY);
};

describe("exportSummary SQL aggregation", () => {
  test("aggregates bags by (state, roast_date) and matches buildExport counts", async () => {
    await add({ roaster: "Sey", origin: "Kenya", state: "open", roast_date: "2026-12-01", tasting_notes: ["Cherry"] });
    await add({ roaster: "Sey", origin: "Kenya", state: "open", roast_date: "2026-12-01", tasting_notes: ["Apple"] });
    await add({ roaster: "Hydrangea", origin: "Peru", state: "sealed", roast_date: "2026-12-01" });
    await add({ roaster: "Hydrangea", origin: "Peru", state: "empty", roast_date: null });
    await add({ roaster: "Hydrangea", origin: "Peru", state: "empty", roast_date: null });
    await add({
      roaster: "Tim Wendelboe",
      origin: "Colombia",
      state: "sealed",
      frozen: true,
      roast_date: "2026-08-01",
      order: {
        kind: "new",
        seller: "TW",
        subscription_id: null,
        ordered_on: "2026-08-01",
        shipping_cents: 0,
        tax_cents: 0,
        discount_cents: 0,
        total_cents: 2200,
      },
    });

    const summary = await exportSummary(d1.db, OWNER_ID);
    expect(summary.bags).toHaveLength(4);
    expect(summary.bags).toEqual(
      expect.arrayContaining([
        { state: "open", roast_date: "2026-12-01", count: 2 },
        { state: "sealed", roast_date: "2026-12-01", count: 1 },
        { state: "empty", roast_date: null, count: 2 },
        { state: "frozen", roast_date: "2026-08-01", count: 1 },
      ]),
    );
    expect(summary.counts).toEqual({ roasters: 3, origins: 3, tags: 2, orders: 1 });

    const full = await buildExport(d1.db, OWNER_ID, NOW);
    const totalFromBuckets = summary.bags.reduce((sum, b) => sum + b.count, 0);
    expect(totalFromBuckets).toBe(full.bags.length);
    expect(summary.counts.roasters).toBe(full.roasters.length);
    expect(summary.counts.origins).toBe(full.origins.length);
    expect(summary.counts.tags).toBe(full.tags.length);
    expect(summary.counts.orders).toBe(full.orders.length);

    const recentExport = await buildExport(d1.db, OWNER_ID, NOW, { roastedFrom: "2026-09-11" });
    const recentBucketSum = summary.bags
      .filter((b) => b.roast_date && b.roast_date >= "2026-09-11")
      .reduce((sum, b) => sum + b.count, 0);
    expect(recentBucketSum).toBe(recentExport.bags!.length);
  });

  test("returns empty buckets and zero counts for a user with no data", async () => {
    const summary = await exportSummary(d1.db, OWNER_ID);
    expect(summary).toEqual({
      bags: [],
      counts: { roasters: 0, origins: 0, tags: 0, orders: 0 },
    });
  });
});
