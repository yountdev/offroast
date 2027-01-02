import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { definitions, type DataContext } from "../src/actions/definitions";
import { createBag, getBag, updateBagForAction } from "../src/lib/db/bags";
import { DbError } from "../src/lib/db/errors";
import {
  bagPrice,
  createOrder,
  createSubscription,
  deleteOrder,
  deleteSubscription,
  getOrder,
  listOrders,
  listOrdersPage,
  listSubscriptions,
  listSubscriptionsWithRecentBoxes,
  listUnlinkedBags,
  loadSpend,
  orderChoices,
  ordersPageStatement,
  updateSubscription,
  updateOrder,
} from "../src/lib/db/pricing";
import { emptyPrices, loadPrices, loadPricesPage } from "../src/views/Prices";
import { getSettings, updateSettings } from "../src/lib/db/stats";
import { buildExport } from "../src/lib/db/export";
import { changesSince } from "../src/lib/db/changes";
import { orderPartsError, reformatMoneyInput, rescaleMinorUnits, safeOrderReturnPath } from "../src/shared/cost";
import {
  bagCreate,
  orderChoice,
  orderCreate,
  ordersPageInput,
  subscriptionFields,
  subscriptionUpdate,
} from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";
import { OWNER_ID } from "../src/lib/auth/users";
import { deleteBag } from "../src/lib/db/trash";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const TODAY = "2026-12-10";

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const add = (fields: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
  return createBag(db(), OWNER_ID, bag, TODAY);
};
const newOrder = (fields: Record<string, unknown>) =>
  orderChoice.parse({ kind: "new", ordered_on: TODAY, total_cents: 0, ...fields });

describe("price tracking", () => {
  it("is off until turned on", async () => {
    expect((await getSettings(db(), OWNER_ID)).price_tracking).toBe(false);
    expect((await updateSettings(db(), OWNER_ID, { price_tracking: true })).price_tracking).toBe(true);
  });

  it("leaves bags unpriced when no order is given", async () => {
    const bag = await add({});
    expect(bag).toMatchObject({ order_id: null, item_cents: null });
    expect(await bagPrice(db(), OWNER_ID, bag.id)).toBeNull();
  });

  it("splits a one-off order by item price, with shipping", async () => {
    const first = await add({
      amount_g: 250,
      item_cents: 3000,
      order: newOrder({ seller: "Sey", total_cents: 5400, shipping_cents: 900 }),
    });
    const second = await add({ amount_g: 250, item_cents: 1500, order: { kind: "existing", id: first.order_id } });
    expect(second.order_id).toBe(first.order_id);
    expect(await bagPrice(db(), OWNER_ID, first.id)).toMatchObject({ cost_cents: 3600, per100_cents: 1440 });
    expect(await bagPrice(db(), OWNER_ID, second.id)).toMatchObject({
      cost_cents: 1800,
      order: { label: "Sey order, Dec 10, 2026", summary: "2 bags, $54 incl. $9 shipping" },
    });
  });

  it("starts a subscription box and holds back the share of bags not added yet", async () => {
    const { id: sub } = await createSubscription(db(), OWNER_ID, {
      seller: "Shoebox",
      bags_per_box: 2,
      price_cents: 3200,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });
    const bag = await add({ amount_g: 125, order: newOrder({ subscription_id: sub, total_cents: 3200 }) });
    const order = (await getOrder(db(), OWNER_ID, bag.order_id!))!;
    expect(order).toMatchObject({ title: "Shoebox, December 2026", box: true, missing: 1, missing_cents: 1600 });
    const choices = await orderChoices(db(), OWNER_ID, TODAY);
    expect(choices.orders).toEqual([
      expect.objectContaining({ id: bag.order_id, summary: "1 of 2 bags added, $32", open: true }),
    ]);
    expect(choices.subscriptions).toEqual([]);
    expect((await orderChoices(db(), OWNER_ID, "2027-01-05")).subscriptions).toEqual([
      expect.objectContaining({ id: sub }),
    ]);
    await expect(deleteSubscription(db(), OWNER_ID, sub)).rejects.toBeInstanceOf(DbError);
  });

  it("names a subscription and ends it", async () => {
    const { id } = await createSubscription(db(), OWNER_ID, {
      seller: "Airworks",
      name: "Decaf",
      bags_per_box: 1,
      price_cents: 2000,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });
    const bag = await add({ order: newOrder({ subscription_id: id, total_cents: 2000 }) });
    expect((await getOrder(db(), OWNER_ID, bag.order_id!))!.title).toBe("Airworks Decaf box, December 2026");
    await updateSubscription(db(), OWNER_ID, { id, ended: true });
    expect((await listSubscriptions(db(), OWNER_ID))[0]).toMatchObject({ name: "Decaf", active: false, ended: true });
    expect((await orderChoices(db(), OWNER_ID, "2027-01-05")).subscriptions).toEqual([]);
    await updateSubscription(db(), OWNER_ID, { id, active: true });
    expect((await listSubscriptions(db(), OWNER_ID))[0]).toMatchObject({ active: true, ended: false });
  });

  it("changes only the subscription fields it is sent", async () => {
    const { id } = await createSubscription(
      db(),
      OWNER_ID,
      subscriptionFields.parse({
        seller: "Airworks",
        bags_per_box: 2,
        price_cents: 3500,
        shipping_cents: 678,
        tax_cents: 120,
      }),
    );
    const update = (patch: Record<string, unknown>) =>
      updateSubscription(db(), OWNER_ID, subscriptionUpdate.parse({ id, ...patch }));
    const current = async () => (await listSubscriptions(db(), OWNER_ID))[0];
    const amounts = { price_cents: 3500, shipping_cents: 678, tax_cents: 120 };

    await update({ active: false });
    expect(await current()).toMatchObject({ ...amounts, active: false, ended: false });
    await update({ name: "Washed" });
    expect(await current()).toMatchObject({ ...amounts, name: "Washed", active: false, ended: false });
    await update({ ended: true });
    expect(await current()).toMatchObject({ ...amounts, name: "Washed", active: false, ended: true });
    await update({ price_cents: 3600 });
    expect(await current()).toMatchObject({ ...amounts, price_cents: 3600, active: false, ended: true });
    await update({ active: true });
    expect(await current()).toMatchObject({ ...amounts, price_cents: 3600, active: true, ended: false });
  });

  it("names an order without a seller by its date", async () => {
    const bag = await add({ order: newOrder({ total_cents: 2000 }) });
    expect((await getOrder(db(), OWNER_ID, bag.order_id!))!.title).toBe("Order, Dec 10, 2026");
  });

  it("moves a bag between orders and out of them", async () => {
    const bag = await add({ order: newOrder({ seller: "Onyx", total_cents: 2500 }) });
    const first = bag.order_id!;
    await updateBagForAction(
      db(),
      OWNER_ID,
      { id: bag.id, order: newOrder({ seller: "Onyx", total_cents: 3000 }) },
      TODAY,
    );
    const moved = await getBag(db(), OWNER_ID, bag.id, TODAY);
    expect(moved.order_id).not.toBe(first);
    expect((await getOrder(db(), OWNER_ID, first))!.bags).toHaveLength(0);
    await updateBagForAction(db(), OWNER_ID, { id: bag.id, order: { kind: "none" }, item_cents: null }, TODAY);
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).order_id).toBeNull();
    expect((await listOrders(db(), OWNER_ID)).map((o) => o.summary)).toEqual(["No bags, $30", "No bags, $25"]);
  });

  it("keeps the order when a bag is deleted, and unlinks bags when an order is deleted", async () => {
    const a = await add({ order: newOrder({ seller: "Sey", total_cents: 4000 }) });
    const b = await add({ order: { kind: "existing", id: a.order_id } });
    await deleteBag(db(), OWNER_ID, a.id);
    expect(await bagPrice(db(), OWNER_ID, b.id)).toMatchObject({ cost_cents: 4000 });
    await updateOrder(db(), OWNER_ID, { id: a.order_id!, total_cents: 3500, note: "Refund for a damaged bag" });
    expect(await bagPrice(db(), OWNER_ID, b.id)).toMatchObject({ cost_cents: 3500 });
    await deleteOrder(db(), OWNER_ID, a.order_id!);
    expect((await getBag(db(), OWNER_ID, b.id, TODAY)).order_id).toBeNull();
  });

  it("sums spending for the year from priced bags only", async () => {
    await add({
      roast_date: "2026-11-01",
      amount_g: 200,
      order: newOrder({ seller: "Sey", total_cents: 4000, shipping_cents: 1000 }),
    });
    await add({ roast_date: "2026-11-02" });
    const spend = await loadSpend(db(), OWNER_ID, TODAY);
    expect(spend).toMatchObject({ total: 4000, orders: 1, per100: 2000, extrasShare: 0.25, pricedBags: 1 });
    expect(spend.months.at(-1)).toMatchObject({ key: "2026-12", cents: 4000 });
    expect(spend.roasters).toEqual([expect.objectContaining({ roaster_id: null, name: "No roaster", bags: 1 })]);
  });

  it("exposes roaster_id on named roasters in loadSpend", async () => {
    await add({
      roaster: "Hydrangea",
      roast_date: "2026-11-01",
      amount_g: 250,
      order: newOrder({ seller: "Hydrangea", total_cents: 2500 }),
    });
    const roasterId = (await db()
      .prepare("SELECT id FROM roasters WHERE user_id = ? AND name = 'Hydrangea'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const spend = await loadSpend(db(), OWNER_ID, TODAY);
    expect(spend.roasters).toEqual([
      expect.objectContaining({ roaster_id: roasterId, name: "Hydrangea", per100: 1000, bags: 1 }),
    ]);
  });

  it("creates a standalone one-off order and validates totals with orderPartsError", async () => {
    const invalid = orderCreate.safeParse({
      seller: "La Cabra",
      ordered_on: TODAY,
      total_cents: 1000,
      shipping_cents: 800,
      tax_cents: 500,
      discount_cents: 0,
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.error.issues[0]?.message).toContain("more than the total charged");
    }

    const parsed = orderCreate.parse({
      seller: "La Cabra",
      ordered_on: TODAY,
      total_cents: 4800,
      shipping_cents: 800,
      tax_cents: 0,
      discount_cents: 0,
      note: "Holiday filter bundle",
    });
    const { id } = await createOrder(db(), OWNER_ID, parsed);
    const order = (await getOrder(db(), OWNER_ID, id))!;
    expect(order).toMatchObject({
      id,
      seller: "La Cabra",
      box: false,
      ordered_on: TODAY,
      total_cents: 4800,
      shipping_cents: 800,
      note: "Holiday filter bundle",
      bags: [],
    });
    const orders = await listOrders(db(), OWNER_ID);
    expect(orders[0]).toMatchObject({ id, seller: "La Cabra", bags: 0 });
  });

  it("lists only unlinked bags for attaching to an order", async () => {
    const linked = await add({
      name: "Linked Bag",
      roaster: "Sey",
      amount_g: 250,
      order: newOrder({ seller: "Sey", total_cents: 2400 }),
    });
    const unlinked = await add({ name: "Loose Bag", roaster: "La Cabra", amount_g: 200 });
    const list = await listUnlinkedBags(db(), OWNER_ID);
    expect(list.map((b) => b.id)).toEqual([unlinked.id]);
    expect(list[0]).toMatchObject({ id: unlinked.id, name: "Loose Bag", roaster: "La Cabra", amount_g: 200 });
    expect(list.some((b) => b.id === linked.id)).toBe(false);
  });

  it("includes roast_date on bags returned by getOrder", async () => {
    const dated = await add({
      name: "Dated Bag",
      roaster: "Sey",
      amount_g: 250,
      roast_date: "2026-12-04",
      order: newOrder({ seller: "Sey", total_cents: 4400 }),
    });
    const undated = await add({
      name: "Undated Bag",
      roaster: "Sey",
      amount_g: 250,
      roast_date: null,
      order: { kind: "existing", id: dated.order_id },
    });
    const order = (await getOrder(db(), OWNER_ID, dated.order_id!))!;
    expect(order.bags).toEqual([
      expect.objectContaining({ id: dated.id, roast_date: "2026-12-04" }),
      expect.objectContaining({ id: undated.id, roast_date: null }),
    ]);
  });

  it("lists every unlinked bag, however old", async () => {
    await db().batch(
      Array.from({ length: 101 }, (_, i) =>
        db().prepare("INSERT INTO bags (user_id, name, amount_g) VALUES (?, ?, 250)").bind(OWNER_ID, `Bag ${i}`),
      ),
    );
    expect(await listUnlinkedBags(db(), OWNER_ID)).toHaveLength(101);
  });

  it("validates safe order return paths", () => {
    expect(safeOrderReturnPath("/bags/42")).toBe("/bags/42");
    expect(safeOrderReturnPath("/settings/prices")).toBe("/settings/prices");
    expect(safeOrderReturnPath(null)).toBe("/settings/prices");
    expect(safeOrderReturnPath(undefined)).toBe("/settings/prices");
    expect(safeOrderReturnPath("https://evil.example/bags/1")).toBe("/settings/prices");
    expect(safeOrderReturnPath("//evil.example/bags/1")).toBe("/settings/prices");
    expect(safeOrderReturnPath("/bags/../admin")).toBe("/settings/prices");
    expect(safeOrderReturnPath("/all")).toBe("/settings/prices");
  });

  it("exports orders, subscriptions and sellers", async () => {
    await add({ item_cents: 2000, order: newOrder({ seller: "Sey", total_cents: 2000 }) });
    const file = await buildExport(db(), OWNER_ID);
    expect(file.sellers).toEqual([{ id: 1, name: "Sey" }]);
    expect(file.orders).toHaveLength(1);
    expect(file.subscriptions).toEqual([]);
    expect(file.bags[0]).toMatchObject({ order_id: file.orders[0].id, item_cents: 2000 });
  });

  it("scopes SQL queries and D1 row reads per access pattern without full-history scans", async () => {
    const rawDb = db();
    // Seed 30 orders across 3 years (2024, 2025, 2026), 2 bags per order = 60 priced bags, with tags.
    await rawDb.batch([
      rawDb.prepare("INSERT INTO roasters (user_id, name) VALUES (?, 'Sey')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO origins (user_id, name) VALUES (?, 'Colombia')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'Sey')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'Shoebox')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'processing', 'Washed')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'varietal', 'Pink Bourbon')").bind(OWNER_ID),
    ]);
    const roasterId = (await rawDb
      .prepare("SELECT id FROM roasters WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const originId = (await rawDb
      .prepare("SELECT id FROM origins WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const sellers = (
      await rawDb
        .prepare("SELECT id, name FROM sellers WHERE user_id = ? ORDER BY name")
        .bind(OWNER_ID)
        .all<{ id: number; name: string }>()
    ).results;
    const tagIds = (
      await rawDb.prepare("SELECT id FROM tags WHERE user_id = ? ORDER BY id").bind(OWNER_ID).all<{ id: number }>()
    ).results.map((t) => t.id);

    const { id: subActive } = await createSubscription(rawDb, OWNER_ID, {
      seller: "Shoebox",
      bags_per_box: 2,
      price_cents: 3200,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });
    const { id: subOther } = await createSubscription(rawDb, OWNER_ID, {
      seller: "Sey",
      name: "Filter",
      bags_per_box: 1,
      price_cents: 2700,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });

    const years = ["2024", "2025", "2026"];
    const orderStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 30; i++) {
      const yr = years[i % 3];
      const month = String((i % 10) + 1).padStart(2, "0"); // Jan..Oct so none are in Dec 2026 yet
      const subId = i % 5 === 0 ? subOther : null;
      const sellerId = subId ? sellers[0].id : sellers[i % sellers.length].id;
      orderStmts.push(
        rawDb
          .prepare(
            "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, ?, 400, 0, 0, 4400)",
          )
          .bind(OWNER_ID, sellerId, subId, `${yr}-${month}-15`),
      );
    }
    // Add an open subscription box in the current month (2026-12) with 1 of 2 bags added
    orderStmts.push(
      rawDb
        .prepare(
          "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, ?, 0, 0, 0, 3200)",
        )
        .bind(OWNER_ID, sellers[1].id, subActive, "2026-12-05"),
    );
    await rawDb.batch(orderStmts);
    const allOrders = (
      await rawDb
        .prepare("SELECT id, ordered_on FROM orders WHERE user_id = ? ORDER BY id")
        .bind(OWNER_ID)
        .all<{ id: number; ordered_on: string }>()
    ).results;
    const openBoxId = allOrders.at(-1)!.id;
    const oldOrderId = allOrders[0].id; // 2024-01-15 (>60 days before TODAY)

    const bagStmts: D1PreparedStatement[] = [];
    for (const o of allOrders) {
      const count = o.id === openBoxId ? 1 : 2;
      for (let j = 0; j < count; j++) {
        bagStmts.push(
          rawDb
            .prepare(
              "INSERT INTO bags (user_id, name, state, roaster_id, origin_id, amount_g, roast_date, order_id, item_cents) VALUES (?, ?, 'empty', ?, ?, 250, ?, ?, 2000)",
            )
            .bind(OWNER_ID, `Lot ${o.id}-${j}`, roasterId, originId, o.ordered_on, o.id),
        );
      }
    }
    await rawDb.batch(bagStmts);
    const allBags = (
      await rawDb
        .prepare("SELECT id, order_id FROM bags WHERE user_id = ? ORDER BY id")
        .bind(OWNER_ID)
        .all<{ id: number; order_id: number }>()
    ).results;
    const tagStmts = allBags.flatMap((b) =>
      tagIds.map((tid) =>
        rawDb.prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id) VALUES (?, ?, ?)").bind(OWNER_ID, b.id, tid),
      ),
    );
    await rawDb.batch(tagStmts);

    const targetBag = allBags.find((b) => b.order_id === openBoxId)!;

    // Instrument D1 to capture executed SQL and rows_read
    const stmtMap = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
    let queries: string[] = [];
    let rowsRead = 0;
    let roundTrips = 0;
    const resetMetrics = () => {
      queries = [];
      rowsRead = 0;
      roundTrips = 0;
    };
    const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement => {
      const proxy: D1PreparedStatement = new Proxy(stmt, {
        get(target, prop, receiver) {
          if (prop === "bind") return (...vals: unknown[]) => wrapStmt(target.bind(...vals));
          if (prop === "all" || prop === "run" || prop === "raw") {
            return async (...args: unknown[]) => {
              roundTrips++;
              const res = await (target[prop] as (...a: unknown[]) => Promise<D1Result>)(...args);
              rowsRead += res?.meta?.rows_read ?? 0;
              return res;
            };
          }
          if (prop === "first") {
            return async (...args: unknown[]) => {
              roundTrips++;
              const res = await target.all();
              rowsRead += res?.meta?.rows_read ?? 0;
              const row = res.results[0] as Record<string, unknown> | undefined;
              if (!row) return null;
              return typeof args[0] === "string" ? row[args[0]] : row;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtMap.set(proxy, stmt);
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            queries.push(sql);
            return wrapStmt(target.prepare(sql));
          };
        }
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            roundTrips++;
            const results = await target.batch(stmts.map((s) => stmtMap.get(s) ?? s));
            for (const r of results) rowsRead += r?.meta?.rows_read ?? 0;
            return results;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    // 1. bagPrice: constant row reads, no roasters/origins/bag_tags/settings joins
    resetMetrics();
    const price = await bagPrice(trackedDb, OWNER_ID, targetBag.id);
    expect(price).toMatchObject({ cost_cents: 1600, order: { id: openBoxId, summary: "1 of 2 bags added, $32" } });
    expect(queries.some((sql) => /\b(roasters|origins|bag_tags|settings)\b/i.test(sql))).toBe(false);
    expect(rowsRead).toBeLessThan(20);

    // 2. getOrder: single batch, reads only the requested order and its bags/tags
    resetMetrics();
    const order = await getOrder(trackedDb, OWNER_ID, openBoxId);
    expect(order).toMatchObject({ id: openBoxId, missing: 1, missing_cents: 1600 });
    expect(order?.bags).toHaveLength(1);
    expect(roundTrips).toBe(1);
    expect(rowsRead).toBeLessThan(30);

    // 3. listOrders: single SQL COUNT(*) query when currency is explicit, batched with currency setting when omitted
    resetMetrics();
    const explicitOrders = await listOrders(trackedDb, OWNER_ID, "USD");
    expect(explicitOrders).toHaveLength(31);
    expect(explicitOrders[0]).toMatchObject({ id: openBoxId, bags: 1, open: true });
    expect(roundTrips).toBe(1);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/COUNT\(\*\)/i);
    expect(queries[0]).not.toMatch(/\b(bag_tags|roasters|origins|settings)\b/i);

    resetMetrics();
    const orders = await listOrders(trackedDb, OWNER_ID);
    expect(orders).toEqual(explicitOrders);
    expect(roundTrips).toBe(1);
    expect(queries).toHaveLength(2);
    expect(queries[0]).toMatch(/COUNT\(\*\)/i);
    expect(queries[0]).not.toMatch(/\b(bag_tags|roasters|origins)\b/i);
    expect(queries[1]).toMatch(/FROM settings WHERE user_id = \? AND key = 'currency'/i);

    // 4. orderChoices: single batch, filters orders to 60-day window + currentOrderId, hides active sub with open box this month
    resetMetrics();
    const choices = await orderChoices(trackedDb, OWNER_ID, TODAY, oldOrderId);
    expect(roundTrips).toBe(1);
    expect(choices.orders.some((o) => o.id === openBoxId)).toBe(true);
    expect(choices.orders.some((o) => o.id === oldOrderId)).toBe(true);
    expect(choices.orders.length).toBeLessThan(10);
    expect(choices.subscriptions.map((s) => s.id)).toEqual([subOther]);
    expect(rowsRead).toBeLessThan(100);

    // 5. listSubscriptions: single batch, groups boxes accurately
    resetMetrics();
    const subs = await listSubscriptions(trackedDb, OWNER_ID);
    expect(roundTrips).toBe(1);
    expect(subs.find((s) => s.id === subActive)?.boxes).toHaveLength(1);
    expect(subs.find((s) => s.id === subOther)?.boxes).toHaveLength(6);

    // 6. loadSpend: single batch scoped to target calendar year with single-pass monthly totals
    resetMetrics();
    const spend2026 = await loadSpend(trackedDb, OWNER_ID, TODAY, "2026");
    expect(roundTrips).toBe(1);
    expect(spend2026.orders).toBe(11); // 10 seeded in 2026 + 1 open box in Dec 2026
    expect(spend2026.pricedBags).toBe(21);
    expect(spend2026.total).toBe(10 * 4400 + 3200);
    expect(spend2026.months.find((m) => m.key === "2026-12")?.cents).toBe(3200);
    expect(spend2026.months.reduce((a, m) => a + m.cents, 0)).toBe(spend2026.total);
    // Must read significantly fewer rows than scanning all 3 years of bags & tags
    expect(rowsRead).toBeLessThan(450);
  }, 30_000);

  it("uses composite covering indexes and keeps rows_read constant from 100 to 200 orders", async () => {
    const rawDb = db();
    // Create a second user to verify multi-tenant isolation
    const otherUserRes = await rawDb
      .prepare(
        "INSERT INTO users (email, webauthn_user_id, created_at, verified_at) VALUES ('other@example.com', CAST('other' AS BLOB), '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
      )
      .run();
    const otherUserId = otherUserRes.meta.last_row_id;

    await rawDb.batch([
      rawDb.prepare("INSERT INTO roasters (user_id, name) VALUES (?, 'Sey')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO origins (user_id, name) VALUES (?, 'Colombia')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'Sey')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'processing', 'Washed')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'varietal', 'Pink Bourbon')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'tasting_note', 'Peach')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'tasting_note', 'Jasmine')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'tasting_note', 'Bergamot')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'tasting_note', 'Honey')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'OtherRoaster')").bind(otherUserId),
    ]);

    const roasterId = (await rawDb
      .prepare("SELECT id FROM roasters WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const originId = (await rawDb
      .prepare("SELECT id FROM origins WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const sellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const otherSellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ?")
      .bind(otherUserId)
      .first<{ id: number }>())!.id;
    const tagIds = (
      await rawDb.prepare("SELECT id FROM tags WHERE user_id = ? ORDER BY id").bind(OWNER_ID).all<{ id: number }>()
    ).results.map((t) => t.id);

    // Seed another user's order in 2026 to verify isolation
    const otherOrderRes = await rawDb
      .prepare("INSERT INTO orders (user_id, seller_id, ordered_on, total_cents) VALUES (?, ?, '2026-11-20', 9900)")
      .bind(otherUserId, otherSellerId)
      .run();
    const otherOrderId = otherOrderRes.meta.last_row_id;

    const seedOrdersWithBagsAndTags = async (dates: string[]) => {
      const insertedOrderIds: number[] = [];
      for (let i = 0; i < dates.length; i += 50) {
        const chunk = dates.slice(i, i + 50);
        const res = await rawDb.batch(
          chunk.map((date) =>
            rawDb
              .prepare("INSERT INTO orders (user_id, seller_id, ordered_on, total_cents) VALUES (?, ?, ?, 4000)")
              .bind(OWNER_ID, sellerId, date),
          ),
        );
        for (const r of res) insertedOrderIds.push(r.meta.last_row_id);
      }

      const insertedBagIds: number[] = [];
      const bagStmts: D1PreparedStatement[] = [];
      for (let idx = 0; idx < insertedOrderIds.length; idx++) {
        const oid = insertedOrderIds[idx];
        const date = dates[idx];
        for (let j = 0; j < 2; j++) {
          bagStmts.push(
            rawDb
              .prepare(
                "INSERT INTO bags (user_id, name, state, roaster_id, origin_id, amount_g, roast_date, order_id, item_cents) VALUES (?, ?, 'empty', ?, ?, 250, ?, ?, 2000)",
              )
              .bind(OWNER_ID, `Lot ${oid}-${j}`, roasterId, originId, date, oid),
          );
        }
      }
      for (let i = 0; i < bagStmts.length; i += 100) {
        const res = await rawDb.batch(bagStmts.slice(i, i + 100));
        for (const r of res) insertedBagIds.push(r.meta.last_row_id);
      }

      const btStmts = insertedBagIds.flatMap((bid) =>
        tagIds.map((tid) =>
          rawDb.prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id) VALUES (?, ?, ?)").bind(OWNER_ID, bid, tid),
        ),
      );
      for (let i = 0; i < btStmts.length; i += 200) {
        await rawDb.batch(btStmts.slice(i, i + 200));
      }
      return insertedOrderIds;
    };

    // 100 orders: 12 in 2026 (including 3 in the 60-day window ending 2026-12-10, with a same-day tie) + 88 in 2023-2025
    const initialDates: string[] = [
      "2026-11-25",
      "2026-11-25", // tie-break test on ordered_on DESC, id DESC
      "2026-11-05",
      "2026-08-15",
      "2026-07-15",
      "2026-06-15",
      "2026-05-15",
      "2026-04-15",
      "2026-03-15",
      "2026-02-15",
      "2026-01-20",
      "2026-01-10",
    ];
    for (let i = 0; i < 88; i++) {
      const yr = 2023 + (i % 3);
      const mo = String((i % 12) + 1).padStart(2, "0");
      const day = String((i % 25) + 1).padStart(2, "0");
      initialDates.push(`${yr}-${mo}-${day}`);
    }
    const initialOrderIds = await seedOrdersWithBagsAndTags(initialDates);
    const recentOrderId = initialOrderIds[0];
    const oldOrderId = initialOrderIds[12]; // 2023-01-01, interior order_id outside 60-day window

    // Instrument D1 to record SQL, bound params, and rows_read
    type CapturedStmt = { sql: string; params: unknown[] };
    const stmtMeta = new WeakMap<D1PreparedStatement, { raw: D1PreparedStatement; sql: string; params: unknown[] }>();
    let captured: CapturedStmt[] = [];
    let rowsRead = 0;
    const resetMetrics = () => {
      captured = [];
      rowsRead = 0;
    };
    const wrapStmt = (raw: D1PreparedStatement, sql: string, params: unknown[] = []): D1PreparedStatement => {
      const proxy: D1PreparedStatement = new Proxy(raw, {
        get(target, prop, receiver) {
          if (prop === "bind") return (...vals: unknown[]) => wrapStmt(target.bind(...vals), sql, vals);
          if (prop === "all" || prop === "run" || prop === "raw") {
            return async (...args: unknown[]) => {
              captured.push({ sql, params });
              const res = await (target[prop] as (...a: unknown[]) => Promise<D1Result>)(...args);
              rowsRead += res?.meta?.rows_read ?? 0;
              return res;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtMeta.set(proxy, { raw, sql, params });
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql), sql);
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            const raws = stmts.map((s) => {
              const meta = stmtMeta.get(s);
              if (meta) captured.push({ sql: meta.sql, params: meta.params });
              return meta?.raw ?? s;
            });
            const results = await target.batch(raws);
            for (const r of results) rowsRead += r?.meta?.rows_read ?? 0;
            return results;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const explain = async (stmt: CapturedStmt) => {
      const res = await rawDb
        .prepare(`EXPLAIN QUERY PLAN ${stmt.sql}`)
        .bind(...stmt.params)
        .all<{ detail: string }>();
      return res.results.map((r) => r.detail);
    };

    // Measure at 100 orders and verify EXPLAIN QUERY PLAN for every query
    resetMetrics();
    const spend100 = await loadSpend(trackedDb, OWNER_ID, TODAY, "2026");
    const spendRows100 = rowsRead;
    const spendPlans = await Promise.all(captured.slice(0, 3).map(explain));
    expect(spendPlans[0].join("\n")).toMatch(
      /USING INDEX orders_user_ordered_on \(user_id=\? AND ordered_on>\? AND ordered_on<\?\)/,
    );
    expect(spendPlans[0].join("\n")).not.toMatch(/USE TEMP B-TREE FOR ORDER BY/);
    expect(spendPlans[1].join("\n")).toMatch(
      /USING COVERING INDEX orders_user_ordered_on \(user_id=\? AND ordered_on>\? AND ordered_on<\?\)/,
    );
    expect(spendPlans[1].join("\n")).toMatch(/USING INDEX bags_user_order \(user_id=\? AND order_id=\?\)/);
    expect(spendPlans[2].join("\n")).toMatch(
      /USING COVERING INDEX orders_user_ordered_on \(user_id=\? AND ordered_on>\? AND ordered_on<\?\)/,
    );
    expect(spendPlans[2].join("\n")).toMatch(/USING COVERING INDEX bags_user_order \(user_id=\? AND order_id=\?\)/);
    expect(spendPlans[2].join("\n")).toMatch(
      /SEARCH bt USING COVERING INDEX sqlite_autoindex_bag_tags_1 \(bag_id=\?\)/,
    );
    expect(spendPlans[2].join("\n")).toMatch(/SEARCH t USING INTEGER PRIMARY KEY \(rowid=\?\)/);

    resetMetrics();
    const choicesNull100 = await orderChoices(trackedDb, OWNER_ID, TODAY);
    const choicesNullRows100 = rowsRead;
    const choicesNullPlan = await explain(captured[0]);
    expect(choicesNullPlan.join("\n")).toMatch(/USING INDEX orders_user_ordered_on \(user_id=\? AND ordered_on>\?\)/);
    expect(choicesNullPlan.join("\n")).toMatch(/USING COVERING INDEX bags_user_order \(user_id=\? AND order_id=\?\)/);
    expect(choicesNullPlan.join("\n")).not.toMatch(/USE TEMP B-TREE FOR ORDER BY/);

    resetMetrics();
    const choicesOld100 = await orderChoices(trackedDb, OWNER_ID, TODAY, oldOrderId);
    const choicesOldRows100 = rowsRead;
    const choicesOldPlan = await explain(captured[0]);
    expect(choicesOldPlan.join("\n")).toMatch(/USING INDEX orders_user_ordered_on \(user_id=\? AND ordered_on>\?\)/);
    expect(choicesOldPlan.join("\n")).toMatch(/USING COVERING INDEX bags_user_order \(user_id=\? AND order_id=\?\)/);
    expect(choicesOldPlan.join("\n")).not.toMatch(/USE TEMP B-TREE FOR ORDER BY/);

    resetMetrics();
    const choicesRecent100 = await orderChoices(trackedDb, OWNER_ID, TODAY, recentOrderId);
    const choicesRecentRows100 = rowsRead;
    // Current order inside 60-day window must not be duplicated, and tie-break order (id DESC) is preserved
    expect(choicesRecent100.orders.map((o) => o.id)).toEqual([
      initialOrderIds[1],
      initialOrderIds[0],
      initialOrderIds[2],
    ]);

    // Passing another user's order ID must not leak it
    const choicesOther = await orderChoices(trackedDb, OWNER_ID, TODAY, otherOrderId);
    expect(choicesOther.orders.some((o) => o.id === otherOrderId)).toBe(false);

    resetMetrics();
    const listed = await listOrders(trackedDb, OWNER_ID);
    expect(listed).toHaveLength(100);
    const listPlan = await explain(captured[0]);
    expect(listPlan.join("\n")).toMatch(/USING INDEX orders_user_ordered_on \(user_id=\?\)/);
    expect(listPlan.join("\n")).toMatch(/USING COVERING INDEX bags_user_order \(user_id=\? AND order_id=\?\)/);
    expect(listPlan.join("\n")).not.toMatch(/USE TEMP B-TREE FOR ORDER BY/);

    resetMetrics();
    const orderDetail = await getOrder(trackedDb, OWNER_ID, recentOrderId);
    expect(orderDetail?.bags).toHaveLength(2);
    const getOrderTagPlan = await explain(captured[2]);
    expect(getOrderTagPlan.join("\n")).toMatch(/USING COVERING INDEX bags_user_order \(user_id=\? AND order_id=\?\)/);
    expect(getOrderTagPlan.join("\n")).toMatch(
      /SEARCH bt USING COVERING INDEX sqlite_autoindex_bag_tags_1 \(bag_id=\?\)/,
    );
    expect(getOrderTagPlan.join("\n")).toMatch(/SEARCH t USING INTEGER PRIMARY KEY \(rowid=\?\)/);

    // Double lifetime history to 200 orders (all new orders in 2022-2025, keeping 2026 & 60-day windows fixed)
    const extraDates: string[] = [];
    for (let i = 0; i < 100; i++) {
      const yr = 2022 + (i % 4);
      const mo = String((i % 12) + 1).padStart(2, "0");
      const day = String((i % 25) + 1).padStart(2, "0");
      extraDates.push(`${yr}-${mo}-${day}`);
    }
    await seedOrdersWithBagsAndTags(extraDates);

    resetMetrics();
    const spend200 = await loadSpend(trackedDb, OWNER_ID, TODAY, "2026");
    const spendRows200 = rowsRead;
    expect(spend200).toEqual(spend100);
    expect(spendRows200).toBe(spendRows100);

    resetMetrics();
    const choicesNull200 = await orderChoices(trackedDb, OWNER_ID, TODAY);
    const choicesNullRows200 = rowsRead;
    expect(choicesNull200).toEqual(choicesNull100);
    expect(choicesNullRows200).toBe(choicesNullRows100);

    resetMetrics();
    const choicesOld200 = await orderChoices(trackedDb, OWNER_ID, TODAY, oldOrderId);
    const choicesOldRows200 = rowsRead;
    expect(choicesOld200).toEqual(choicesOld100);
    expect(choicesOldRows200).toBe(choicesOldRows100);

    resetMetrics();
    const choicesRecent200 = await orderChoices(trackedDb, OWNER_ID, TODAY, recentOrderId);
    const choicesRecentRows200 = rowsRead;
    expect(choicesRecent200).toEqual(choicesRecent100);
    expect(choicesRecentRows200).toBe(choicesRecentRows100);

    await rawDb.batch([
      rawDb.prepare("DELETE FROM orders WHERE user_id = ?").bind(otherUserId),
      rawDb.prepare("DELETE FROM sellers WHERE user_id = ?").bind(otherUserId),
      rawDb.prepare("DELETE FROM tombstones WHERE user_id = ?").bind(otherUserId),
      rawDb.prepare("DELETE FROM users WHERE id = ?").bind(otherUserId),
    ]);
  }, 60_000);

  it("keeps loadSpend and getOrder rows_read constant when unrelated user tags double", async () => {
    const rawDb = db();

    await rawDb.batch([
      rawDb.prepare("INSERT INTO roasters (user_id, name) VALUES (?, 'Sey')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO origins (user_id, name) VALUES (?, 'Colombia')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'Sey')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'processing', 'Washed')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'varietal', 'Pink Bourbon')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'tasting_note', 'Peach')").bind(OWNER_ID),
    ]);

    const roasterId = (await rawDb
      .prepare("SELECT id FROM roasters WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const originId = (await rawDb
      .prepare("SELECT id FROM origins WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const sellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const washedId = (await rawDb
      .prepare("SELECT id FROM tags WHERE user_id = ? AND kind = 'processing' AND name = 'Washed'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const varietalId = (await rawDb
      .prepare("SELECT id FROM tags WHERE user_id = ? AND kind = 'varietal' AND name = 'Pink Bourbon'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const noteId = (await rawDb
      .prepare("SELECT id FROM tags WHERE user_id = ? AND kind = 'tasting_note' AND name = 'Peach'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;

    // Seed 5 orders in 2026 with bags covering: tagged (processing + varietal), tasting_note-only, and zero tags
    const orderIds: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await rawDb
        .prepare("INSERT INTO orders (user_id, seller_id, ordered_on, total_cents) VALUES (?, ?, ?, 6000)")
        .bind(OWNER_ID, sellerId, `2026-0${i + 1}-15`)
        .run();
      const oid = res.meta.last_row_id;
      orderIds.push(oid);
      const [b1, b2, b3] = await rawDb.batch([
        rawDb
          .prepare(
            "INSERT INTO bags (user_id, name, state, roaster_id, origin_id, amount_g, roast_date, order_id, item_cents) VALUES (?, '', 'empty', ?, ?, 250, ?, ?, 2000)",
          )
          .bind(OWNER_ID, roasterId, originId, `2026-0${i + 1}-15`, oid),
        rawDb
          .prepare(
            "INSERT INTO bags (user_id, name, state, roaster_id, origin_id, amount_g, roast_date, order_id, item_cents) VALUES (?, '', 'empty', ?, ?, 250, ?, ?, 2000)",
          )
          .bind(OWNER_ID, roasterId, originId, `2026-0${i + 1}-15`, oid),
        rawDb
          .prepare(
            "INSERT INTO bags (user_id, name, state, roaster_id, origin_id, amount_g, roast_date, order_id, item_cents) VALUES (?, '', 'empty', ?, ?, 250, ?, ?, 2000)",
          )
          .bind(OWNER_ID, roasterId, originId, `2026-0${i + 1}-15`, oid),
      ]);
      await rawDb.batch([
        rawDb
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id) VALUES (?, ?, ?)")
          .bind(OWNER_ID, b1.meta.last_row_id, washedId),
        rawDb
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id) VALUES (?, ?, ?)")
          .bind(OWNER_ID, b1.meta.last_row_id, varietalId),
        rawDb
          .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id) VALUES (?, ?, ?)")
          .bind(OWNER_ID, b2.meta.last_row_id, noteId),
      ]);
      // b3 intentionally has zero tags
      void b3;
    }

    const insertUnrelatedTags = async (start: number, count: number) => {
      const stmts: D1PreparedStatement[] = [];
      for (let i = start; i < start + count; i++) {
        const kind = i % 2 === 0 ? "processing" : "varietal";
        stmts.push(
          rawDb
            .prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, ?, ?)")
            .bind(OWNER_ID, kind, `Unrelated ${kind} ${i}`),
        );
      }
      await rawDb.batch(stmts);
    };

    // Baseline: 40 unrelated processing/varietal tags
    await insertUnrelatedTags(0, 40);

    const stmtMeta = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
    let rowsRead = 0;
    const wrapStmt = (raw: D1PreparedStatement): D1PreparedStatement => {
      const proxy: D1PreparedStatement = new Proxy(raw, {
        get(target, prop, receiver) {
          if (prop === "bind") return (...vals: unknown[]) => wrapStmt(target.bind(...vals));
          if (prop === "all" || prop === "run" || prop === "raw") {
            return async (...args: unknown[]) => {
              const res = await (target[prop] as (...a: unknown[]) => Promise<D1Result>)(...args);
              rowsRead += res?.meta?.rows_read ?? 0;
              return res;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtMeta.set(proxy, raw);
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql));
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            const results = await target.batch(stmts.map((s) => stmtMeta.get(s) ?? s));
            for (const r of results) rowsRead += r?.meta?.rows_read ?? 0;
            return results;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    rowsRead = 0;
    const spend40 = await loadSpend(trackedDb, OWNER_ID, TODAY, "2026");
    const spendRows40 = rowsRead;

    rowsRead = 0;
    const order40 = await getOrder(trackedDb, OWNER_ID, orderIds[0]);
    const orderRows40 = rowsRead;

    expect(order40?.bags).toHaveLength(3);
    expect(order40?.bags[0].name).toContain("Washed");
    expect(order40?.bags[0].name).toContain("Pink Bourbon");
    expect(order40?.bags[1].name).not.toContain("Peach");

    // Double unrelated user tags from 40 to 80
    await insertUnrelatedTags(40, 40);

    rowsRead = 0;
    const spend80 = await loadSpend(trackedDb, OWNER_ID, TODAY, "2026");
    const spendRows80 = rowsRead;

    rowsRead = 0;
    const order80 = await getOrder(trackedDb, OWNER_ID, orderIds[0]);
    const orderRows80 = rowsRead;

    expect(spend80).toEqual(spend40);
    expect(spendRows80).toBe(spendRows40);
    expect(order80).toEqual(order40);
    expect(orderRows80).toBe(orderRows40);
  }, 30_000);

  it("keeps loadPrices rows_read and payload size constant from 50 to 500 orders, deduplicates boxes, and paginates orders", async () => {
    const rawDb = db();
    await updateSettings(rawDb, OWNER_ID, { price_tracking: true });

    const { id: activeSubId } = await createSubscription(rawDb, OWNER_ID, {
      seller: "Shoebox",
      name: "Monthly",
      bags_per_box: 2,
      price_cents: 4000,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });
    const { id: oldSubId } = await createSubscription(rawDb, OWNER_ID, {
      seller: "SEY",
      name: "Archive",
      bags_per_box: 2,
      price_cents: 3600,
      shipping_cents: 0,
      tax_cents: 0,
      active: false,
    });

    await rawDb
      .prepare("INSERT INTO sellers (user_id, name) VALUES (?, ?) ON CONFLICT (user_id, name) DO NOTHING")
      .bind(OWNER_ID, "La Cabra")
      .run();
    const laCabraSellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'La Cabra'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const shoeboxSellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'Shoebox'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const seySellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'SEY'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;

    // Seed 8 boxes for activeSub (some in top 12, some older) and 8 older boxes for oldSub (all older than top 12)
    const seedBatch = async (stmts: D1PreparedStatement[]) => {
      for (let i = 0; i < stmts.length; i += 100) {
        await rawDb.batch(stmts.slice(i, i + 100));
      }
    };

    const subBoxStmts: D1PreparedStatement[] = [];
    // 8 boxes for activeSub: 2026-12-09 down to 2026-05-09
    for (let i = 0; i < 8; i++) {
      const month = String(12 - i).padStart(2, "0");
      subBoxStmts.push(
        rawDb
          .prepare(
            "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, ?, 0, 0, 0, 4000)",
          )
          .bind(OWNER_ID, shoeboxSellerId, activeSubId, `2026-${month}-09`),
      );
    }
    // 8 boxes for oldSub: 2025-08-01 down to 2025-01-01 (all older than the 12 newest global orders)
    for (let i = 0; i < 8; i++) {
      const month = String(8 - i).padStart(2, "0");
      subBoxStmts.push(
        rawDb
          .prepare(
            "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, ?, 0, 0, 0, 3600)",
          )
          .bind(OWNER_ID, seySellerId, oldSubId, `2025-${month}-01`),
      );
    }
    await seedBatch(subBoxStmts);

    // Add 34 one-off orders (10 newest in Dec 2026 + 24 older) to reach 50 total lifetime orders
    const seedOneOffs = async (dates: string[]) => {
      const stmts = dates.map((d) =>
        rawDb
          .prepare(
            "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, NULL, ?, 500, 0, 0, 3500)",
          )
          .bind(OWNER_ID, laCabraSellerId, d),
      );
      await seedBatch(stmts);
    };

    const initialOneOffDates: string[] = [
      "2026-12-10",
      "2026-12-10", // same-day tie for cursor pagination test
      "2026-12-08",
      "2026-12-07",
      "2026-12-06",
      "2026-12-05",
      "2026-12-04",
      "2026-12-03",
      "2026-12-02",
      "2026-12-01",
    ];
    for (let i = 0; i < 24; i++) {
      const month = String((i % 12) + 1).padStart(2, "0");
      const day = String((i % 20) + 1).padStart(2, "0");
      initialOneOffDates.push(`2024-${month}-${day}`);
    }
    await seedOneOffs(initialOneOffDates);

    const count50 = (await rawDb
      .prepare("SELECT COUNT(*) AS n FROM orders WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ n: number }>())!.n;
    expect(count50).toBe(50);

    // Instrument D1 to measure rows_read and capture SQL
    type CapturedStmt = { sql: string; params: unknown[] };
    const stmtMeta = new WeakMap<D1PreparedStatement, { raw: D1PreparedStatement; sql: string; params: unknown[] }>();
    let captured: CapturedStmt[] = [];
    let rowsRead = 0;
    const resetMetrics = () => {
      captured = [];
      rowsRead = 0;
    };
    const wrapStmt = (raw: D1PreparedStatement, sql: string, params: unknown[] = []): D1PreparedStatement => {
      const proxy: D1PreparedStatement = new Proxy(raw, {
        get(target, prop, receiver) {
          if (prop === "bind") return (...vals: unknown[]) => wrapStmt(target.bind(...vals), sql, vals);
          if (prop === "all" || prop === "run" || prop === "raw") {
            return async (...args: unknown[]) => {
              captured.push({ sql, params });
              const res = await (target[prop] as (...a: unknown[]) => Promise<D1Result>)(...args);
              rowsRead += res?.meta?.rows_read ?? 0;
              return res;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtMeta.set(proxy, { raw, sql, params });
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql), sql);
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            const raws = stmts.map((s) => {
              const meta = stmtMeta.get(s);
              if (meta) captured.push({ sql: meta.sql, params: meta.params });
              return meta?.raw ?? s;
            });
            const results = await target.batch(raws);
            for (const r of results) rowsRead += r?.meta?.rows_read ?? 0;
            return results;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const explain = async (stmt: CapturedStmt) => {
      const res = await rawDb
        .prepare(`EXPLAIN QUERY PLAN ${stmt.sql}`)
        .bind(...stmt.params)
        .all<{ detail: string }>();
      return res.results.map((r) => r.detail);
    };

    // Measure at 50 lifetime orders
    resetMetrics();
    const res50 = await loadPrices(trackedDb, OWNER_ID);
    const rows50 = rowsRead;
    const bytes50 = JSON.stringify(res50).length;

    expect(res50.orders).toHaveLength(12);
    expect(res50.hasMoreOrders).toBe(true);
    expect(res50.nextOrdersCursor).not.toBeNull();

    // No subscription includes more than 6 boxIds
    for (const sub of res50.subscriptions) {
      expect(sub.boxIds.length).toBeLessThanOrEqual(6);
    }
    const activeSubView = res50.subscriptions.find((s) => s.id === activeSubId)!;
    const oldSubView = res50.subscriptions.find((s) => s.id === oldSubId)!;
    expect(activeSubView.boxIds).toHaveLength(6);
    expect(oldSubView.boxIds).toHaveLength(6);

    // Every order appears at most once across orders and subscriptionBoxes
    const orderIds = res50.orders.map((o) => o.id);
    const extraBoxIds = res50.subscriptionBoxes.map((b) => b.id);
    const allSerializedIds = [...orderIds, ...extraBoxIds];
    expect(new Set(allSerializedIds).size).toBe(allSerializedIds.length);
    for (const id of extraBoxIds) {
      expect(orderIds).not.toContain(id);
    }
    // Every boxId on every subscription resolves in orders U subscriptionBoxes
    const allById = new Set(allSerializedIds);
    for (const sub of res50.subscriptions) {
      for (const boxId of sub.boxIds) {
        expect(allById.has(boxId)).toBe(true);
      }
    }

    // Verify listOrdersPage cursor pagination uses orders_user_ordered_on without temp B-tree
    resetMetrics();
    const page2 = await listOrdersPage(trackedDb, OWNER_ID, { limit: 12, cursor: res50.nextOrdersCursor });
    expect(page2.orders).toHaveLength(12);
    expect(page2.hasMore).toBe(true);
    expect(page2.orders.every((o) => !orderIds.includes(o.id))).toBe(true);
    const page2Plan = await explain(captured[0]);
    expect(page2Plan.join("\n")).toMatch(/USING INDEX orders_user_ordered_on/);
    expect(page2Plan.join("\n")).not.toMatch(/USE TEMP B-TREE FOR ORDER BY/);

    // Add 450 older one-off orders (2020-2023) to reach 500 total lifetime orders
    const extraDates: string[] = [];
    for (let i = 0; i < 450; i++) {
      const year = 2020 + (i % 4);
      const month = String((i % 12) + 1).padStart(2, "0");
      const day = String((i % 25) + 1).padStart(2, "0");
      extraDates.push(`${year}-${month}-${day}`);
    }
    await seedOneOffs(extraDates);

    const count500 = (await rawDb
      .prepare("SELECT COUNT(*) AS n FROM orders WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ n: number }>())!.n;
    expect(count500).toBe(500);

    // Measure at 500 lifetime orders: rows_read and serialized payload size must remain constant
    resetMetrics();
    const res500 = await loadPrices(trackedDb, OWNER_ID);
    const rows500 = rowsRead;
    const bytes500 = JSON.stringify(res500).length;

    expect(res500).toEqual(res50);
    expect(rows500).toBe(rows50);
    expect(bytes500).toBe(bytes50);
  }, 60_000);

  it("uses orders_user_subscription_ordered without window temp B-tree, batches loadPrices/loadPricesPage into one D1 call, and bounds rows_read", async () => {
    const rawDb = db();

    const { id: busySubId } = await createSubscription(rawDb, OWNER_ID, {
      seller: "Shoebox",
      name: "Monthly",
      bags_per_box: 2,
      price_cents: 4000,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });
    const { id: sparseSubId } = await createSubscription(rawDb, OWNER_ID, {
      seller: "SEY",
      name: "Quarterly",
      bags_per_box: 2,
      price_cents: 3600,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });
    const { id: emptySubId } = await createSubscription(rawDb, OWNER_ID, {
      seller: "La Cabra",
      name: "Empty",
      bags_per_box: 1,
      price_cents: 2200,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });

    const shoeboxSellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'Shoebox'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const seySellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'SEY'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;

    const seedBatch = async (stmts: D1PreparedStatement[]) => {
      for (let i = 0; i < stmts.length; i += 100) {
        await rawDb.batch(stmts.slice(i, i + 100));
      }
    };

    // Seed 2 boxes on the same day for sparseSub (fewer than 6, tests ordered_on DESC, id DESC tie-break)
    const sparseFirst = await rawDb
      .prepare(
        "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, '2026-11-15', 0, 0, 0, 3600)",
      )
      .bind(OWNER_ID, seySellerId, sparseSubId)
      .run();
    const sparseSecond = await rawDb
      .prepare(
        "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, '2026-11-15', 0, 0, 0, 3600)",
      )
      .bind(OWNER_ID, seySellerId, sparseSubId)
      .run();

    // Seed 48 subscription orders for busySub (total 50 subscription orders)
    const makeSubOrderStmts = (count: number, startYear: number) =>
      Array.from({ length: count }, (_, i) => {
        const year = startYear - Math.floor(i / 240);
        const month = String((Math.floor(i / 20) % 12) + 1).padStart(2, "0");
        const day = String((i % 20) + 1).padStart(2, "0");
        return rawDb
          .prepare(
            "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, ?, 0, 0, 0, 4000)",
          )
          .bind(OWNER_ID, shoeboxSellerId, busySubId, `${year}-${month}-${day}`);
      });
    await seedBatch(makeSubOrderStmts(48, 2026));

    // Instrument D1 to count round trips (batch vs standalone), capture SQL, and sum rows_read
    type CapturedStmt = { sql: string; params: unknown[] };
    const stmtMeta = new WeakMap<D1PreparedStatement, { raw: D1PreparedStatement; sql: string; params: unknown[] }>();
    let captured: CapturedStmt[] = [];
    let batchCalls = 0;
    let standaloneCalls = 0;
    let rowsRead = 0;
    const resetMetrics = () => {
      captured = [];
      batchCalls = 0;
      standaloneCalls = 0;
      rowsRead = 0;
    };
    const wrapStmt = (raw: D1PreparedStatement, sql: string, params: unknown[] = []): D1PreparedStatement => {
      const proxy: D1PreparedStatement = new Proxy(raw, {
        get(target, prop, receiver) {
          if (prop === "bind") return (...vals: unknown[]) => wrapStmt(target.bind(...vals), sql, vals);
          if (prop === "all" || prop === "run" || prop === "first" || prop === "raw") {
            return async (...args: unknown[]) => {
              standaloneCalls++;
              captured.push({ sql, params });
              const res = await (target[prop] as (...a: unknown[]) => Promise<D1Result>)(...args);
              rowsRead += res?.meta?.rows_read ?? 0;
              return res;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtMeta.set(proxy, { raw, sql, params });
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql), sql);
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            batchCalls++;
            const raws = stmts.map((s) => {
              const meta = stmtMeta.get(s);
              if (meta) captured.push({ sql: meta.sql, params: meta.params });
              return meta?.raw ?? s;
            });
            const results = await target.batch(raws);
            for (const r of results) rowsRead += r?.meta?.rows_read ?? 0;
            return results;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    // 1. Verify EXPLAIN QUERY PLAN for listSubscriptionsWithRecentBoxes
    resetMetrics();
    const subs50 = await listSubscriptionsWithRecentBoxes(trackedDb, OWNER_ID, 6);
    expect(batchCalls).toBe(1);
    expect(standaloneCalls).toBe(0);
    const rankedStmt = captured.find((s) => s.sql.includes("ROW_NUMBER()"))!;
    expect(rankedStmt).toBeDefined();
    const planRows = (
      await rawDb
        .prepare(`EXPLAIN QUERY PLAN ${rankedStmt.sql}`)
        .bind(...rankedStmt.params)
        .all<{ detail: string }>()
    ).results.map((r) => r.detail);
    expect(planRows.join("\n")).toMatch(/USING COVERING INDEX orders_user_subscription_ordered/);
    // Only the outer ORDER BY r.ordered_on DESC, r.id DESC over <=6 rows/sub may sort; no window-partition temp B-tree
    const tempBtrees = planRows.filter((d) => d.includes("USE TEMP B-TREE FOR ORDER BY"));
    expect(tempBtrees).toHaveLength(1);

    // Verify edge cases: 0 orders, <6 boxes with same-day tie, and capped at 6 boxes
    expect(subs50.subscriptions.find((s) => s.id === emptySubId)?.boxIds).toEqual([]);
    expect(subs50.subscriptions.find((s) => s.id === sparseSubId)?.boxIds).toEqual([
      sparseSecond.meta.last_row_id,
      sparseFirst.meta.last_row_id,
    ]);
    expect(subs50.subscriptions.find((s) => s.id === busySubId)?.boxIds).toHaveLength(6);

    // 2. Verify loadPricesPage returns emptyPrices() in 1 batch when price_tracking is false
    resetMetrics();
    const pageDisabled = await loadPricesPage(trackedDb, OWNER_ID);
    expect(batchCalls).toBe(1);
    expect(standaloneCalls).toBe(0);
    expect(pageDisabled.settings.price_tracking).toBe(false);
    expect(pageDisabled.data).toEqual(emptyPrices());

    // 3. Enable price_tracking and verify loadPrices & loadPricesPage each run in 1 db.batch call
    await updateSettings(rawDb, OWNER_ID, { price_tracking: true });

    resetMetrics();
    const prices50 = await loadPrices(trackedDb, OWNER_ID);
    const rows50 = rowsRead;
    expect(batchCalls).toBe(1);
    expect(standaloneCalls).toBe(0);

    resetMetrics();
    const pageEnabled = await loadPricesPage(trackedDb, OWNER_ID);
    expect(batchCalls).toBe(1);
    expect(standaloneCalls).toBe(0);
    expect(pageEnabled.settings.price_tracking).toBe(true);
    expect(pageEnabled.data).toEqual(prices50);

    // 4. Grow subscription order history from 50 to 500 orders and verify rows_read stays bounded
    await seedBatch(makeSubOrderStmts(450, 2024));
    const subOrderCount = (await rawDb
      .prepare("SELECT COUNT(*) AS n FROM orders WHERE user_id = ? AND subscription_id IS NOT NULL")
      .bind(OWNER_ID)
      .first<{ n: number }>())!.n;
    expect(subOrderCount).toBe(500);

    resetMetrics();
    const prices500 = await loadPrices(trackedDb, OWNER_ID);
    const rows500 = rowsRead;
    expect(batchCalls).toBe(1);
    expect(standaloneCalls).toBe(0);
    expect(prices500.subscriptions.find((s) => s.id === busySubId)?.boxIds).toHaveLength(6);
    // With covering index orders_user_subscription_ordered and no window temp B-tree sort,
    // adding 450 subscription orders adds at most 3 row reads per order (index scan + window coroutine, no per-order joins)
    expect(rows500 - rows50).toBeLessThanOrEqual(450 * 3);
  }, 60_000);

  it("exposes pricing.orderChoices as a read-only action matching orderChoices", async () => {
    expect(definitions.pricing.orderChoices.writes).toBe(false);
    const bag = await add({
      name: "Action bag",
      order: newOrder({ seller: "Sey", total_cents: 5400, shipping_cents: 900 }),
    });
    const ctx: DataContext = {
      db: db(),
      userId: OWNER_ID,
      today: () => TODAY,
      images: {
        scrape: async () => ({ ok: false, reason: "unused" }),
        listUrls: async () => ({ ok: false, reason: "unused" }),
        storeFromUrl: async () => ({ ok: false, reason: "unused" }),
        remove: async () => {},
      },
    };
    const parsed = definitions.pricing.orderChoices.input.parse({ today: TODAY, current: bag.order_id });
    const result = await definitions.pricing.orderChoices.handler(parsed, ctx);
    expect(result).toEqual(await orderChoices(db(), OWNER_ID, TODAY, bag.order_id));
  });

  it("upserts and clears sellers in createOrder, updateOrder, and updateSubscription", async () => {
    const { id: orderId } = await createOrder(
      db(),
      OWNER_ID,
      orderCreate.parse({
        seller: null,
        ordered_on: TODAY,
        total_cents: 2400,
        shipping_cents: 0,
        tax_cents: 0,
        discount_cents: 0,
      }),
    );
    expect((await getOrder(db(), OWNER_ID, orderId))?.seller).toBeNull();

    await updateOrder(db(), OWNER_ID, { id: orderId, seller: "Tim Wendelboe", note: undefined });
    expect((await getOrder(db(), OWNER_ID, orderId))?.seller).toBe("Tim Wendelboe");

    await updateOrder(db(), OWNER_ID, { id: orderId, seller: null, note: undefined });
    expect((await getOrder(db(), OWNER_ID, orderId))?.seller).toBeNull();

    const { id: subId } = await createSubscription(db(), OWNER_ID, {
      seller: "Airworks",
      bags_per_box: 2,
      price_cents: 3000,
      shipping_cents: 400,
      tax_cents: 150,
      active: true,
    });
    await updateSubscription(db(), OWNER_ID, { id: subId, seller: "Dayglow", ended: true });

    const { subscriptions } = await listSubscriptionsWithRecentBoxes(db(), OWNER_ID);
    expect(subscriptions).toEqual([
      expect.objectContaining({
        id: subId,
        seller: "Dayglow",
        active: false,
        ended: true,
        box_cents: 3550,
        boxIds: [],
      }),
    ]);
  });

  it("composes unlinked bag titles from origin and processing/varietal tags", async () => {
    const unlinked = await add({
      name: "",
      roaster: "Sey",
      origin: "Colombia",
      processing: ["Washed"],
      varietals: ["Pink Bourbon"],
      tasting_notes: ["Peach"],
      amount_g: 250,
    });
    const list = await listUnlinkedBags(db(), OWNER_ID);
    expect(list).toEqual([
      expect.objectContaining({
        id: unlinked.id,
        name: "Washed Colombia Pink Bourbon",
        roaster: "Sey",
        amount_g: 250,
      }),
    ]);
  });

  it("defaults currency to USD, persists supported codes, and formats summaries in the account currency", async () => {
    expect((await getSettings(db(), OWNER_ID)).currency).toBe("USD");
    expect((await updateSettings(db(), OWNER_ID, { price_tracking: true, currency: "EUR" })).currency).toBe("EUR");
    expect((await getSettings(db(), OWNER_ID)).currency).toBe("EUR");

    const bag = await add({
      amount_g: 250,
      item_cents: 1850,
      order: newOrder({ seller: "La Cabra", total_cents: 2250, shipping_cents: 400 }),
    });

    expect(await bagPrice(db(), OWNER_ID, bag.id, undefined, "EUR")).toMatchObject({
      cost_cents: 2250,
      order: { summary: "1 bag, €22.50 incl. €4 shipping" },
    });
    expect((await listOrders(db(), OWNER_ID, "EUR"))[0]?.summary).toBe("1 bag, €22.50 incl. €4 shipping");

    const prices = await loadPrices(db(), OWNER_ID, "EUR");
    expect(prices.orders[0]?.summary).toBe("1 bag, €22.50 incl. €4 shipping");

    const page = await loadPricesPage(db(), OWNER_ID);
    expect(page.settings.currency).toBe("EUR");
    expect(page.data.orders[0]?.summary).toBe("1 bag, €22.50 incl. €4 shipping");

    await updateSettings(db(), OWNER_ID, { currency: "JPY" });
    const jpBag = await add({
      amount_g: 200,
      order: newOrder({ seller: "Glitch", total_cents: 2800 }),
    });
    expect(await bagPrice(db(), OWNER_ID, jpBag.id, undefined, "JPY")).toMatchObject({
      cost_cents: 2800,
      order: { summary: "1 bag, ¥2,800" },
    });
    const jpChoices = await orderChoices(db(), OWNER_ID, TODAY, null, "JPY");
    expect(jpChoices.orders.find((o) => o.id === jpBag.order_id)?.summary).toBe("1 bag, ¥2,800");
  });

  it("rescales minor units and reformats money inputs across decimal boundaries", () => {
    expect(rescaleMinorUnits(2000, "USD", "JPY")).toBe(20);
    expect(rescaleMinorUnits(3250, "USD", "JPY")).toBe(33);
    expect(rescaleMinorUnits(3249, "USD", "JPY")).toBe(32);
    expect(rescaleMinorUnits(2000, "JPY", "USD")).toBe(200_000);
    expect(rescaleMinorUnits(2000, "USD", "EUR")).toBe(2000);
    expect(rescaleMinorUnits(2000, "JPY", "KRW")).toBe(2000);

    expect(reformatMoneyInput("32.50", "USD", "JPY")).toBe("33");
    expect(reformatMoneyInput("32", "USD", "JPY")).toBe("32");
    expect(reformatMoneyInput("$32.50", "USD", "JPY")).toBe("33");
    expect(reformatMoneyInput("2000", "JPY", "USD")).toBe("2000");
    expect(reformatMoneyInput("$32.50", "USD", "EUR")).toBe("32.50");
    expect(reformatMoneyInput("", "USD", "JPY")).toBe("");
    expect(reformatMoneyInput("abc", "USD", "JPY")).toBe("abc");
  });

  it("atomically rescales orders, subscriptions, and priced bags on USD <-> JPY switches and updates changed_at", async () => {
    await updateSettings(db(), OWNER_ID, { price_tracking: true, currency: "USD" });

    // Seed another user to verify strict user_id scoping during rescaling
    const otherUserId = 99;
    await db()
      .prepare("INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, ?, ?, ?, ?)")
      .bind(
        otherUserId,
        "other-currency@example.com",
        "other-webauthn-id",
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T00:00:00.000Z",
      )
      .run();
    const otherOrder = await createOrder(db(), otherUserId, {
      seller: "Other",
      ordered_on: TODAY,
      items_cents: 1500,
      shipping_cents: 500,
      tax_cents: 0,
      discount_cents: 0,
      total_cents: 2000,
      note: null,
    });

    const { id: subId } = await createSubscription(db(), OWNER_ID, {
      seller: "Shoebox",
      bags_per_box: 2,
      price_cents: 3250,
      shipping_cents: 650,
      tax_cents: 249,
      active: true,
    });
    const pricedBag = await add({
      name: "Priced",
      amount_g: 250,
      item_cents: 2050,
      order: newOrder({
        seller: "Sey",
        total_cents: 2000,
        shipping_cents: 450,
        tax_cents: 150,
        discount_cents: 250,
      }),
    });
    const unpricedBag = await add({ name: "Unpriced", amount_g: 250 });
    const standalone = await createOrder(db(), OWNER_ID, {
      seller: "La Cabra",
      ordered_on: TODAY,
      items_cents: 1850,
      shipping_cents: 350,
      tax_cents: 0,
      discount_cents: 0,
      total_cents: 2200,
      note: null,
    });

    // Ensure loadPrices detects priced bags
    expect((await loadPrices(db(), OWNER_ID, "USD")).hasPricedBags).toBe(true);

    // Same-decimal switch (USD -> EUR) leaves stored integers unchanged
    await updateSettings(db(), OWNER_ID, { currency: "EUR" });
    expect((await getOrder(db(), OWNER_ID, pricedBag.order_id!))!.total_cents).toBe(2000);
    expect((await listSubscriptions(db(), OWNER_ID)).find((s) => s.id === subId)?.price_cents).toBe(3250);
    expect((await getBag(db(), OWNER_ID, pricedBag.id, TODAY)).item_cents).toBe(2050);

    // Backdate changed_at within TOMBSTONE_RETENTION to verify incremental (non-full) sync picks up rescaled rows
    const oldStamp = new Date(Date.now() - 120_000).toISOString();
    await db().batch([
      db().prepare("UPDATE orders SET changed_at = ? WHERE user_id = ?").bind(oldStamp, OWNER_ID),
      db().prepare("UPDATE subscriptions SET changed_at = ? WHERE user_id = ?").bind(oldStamp, OWNER_ID),
      db().prepare("UPDATE bags SET changed_at = ? WHERE user_id = ?").bind(oldStamp, OWNER_ID),
    ]);
    const syncCursor = new Date(Date.now() - 60_000).toISOString();

    // Switch 2-decimal (EUR) -> 0-decimal (JPY): half-up rounding
    await updateSettings(db(), OWNER_ID, { currency: "JPY" });

    const jpyOrder = (await getOrder(db(), OWNER_ID, pricedBag.order_id!))!;
    expect(jpyOrder).toMatchObject({
      items_cents: null,
      total_cents: 20,
      shipping_cents: 5,
      tax_cents: 2,
      discount_cents: 3,
    });
    expect(
      orderPartsError(jpyOrder.total_cents, jpyOrder.shipping_cents, jpyOrder.tax_cents, jpyOrder.discount_cents),
    ).toBeNull();

    const jpyStandalone = (await getOrder(db(), OWNER_ID, standalone.id))!;
    expect(jpyStandalone).toMatchObject({
      items_cents: 19,
      shipping_cents: 4,
      total_cents: 22,
    });

    const jpySub = (await listSubscriptions(db(), OWNER_ID)).find((s) => s.id === subId)!;
    expect(jpySub).toMatchObject({ price_cents: 33, shipping_cents: 7, tax_cents: 2 });

    expect((await getBag(db(), OWNER_ID, pricedBag.id, TODAY)).item_cents).toBe(21);
    expect((await getBag(db(), OWNER_ID, unpricedBag.id, TODAY)).item_cents).toBeNull();

    // Incremental sync returns rescaled orders, subscriptions, and priced bag (not unpriced bag)
    const synced = await changesSince(db(), OWNER_ID, syncCursor);
    expect(synced.full).toBe(false);
    expect(synced.changes.orders.map((r) => r.id)).toContain(pricedBag.order_id);
    expect(synced.changes.orders.map((r) => r.id)).toContain(standalone.id);
    expect(synced.changes.subscriptions.map((r) => r.id)).toContain(subId);
    expect(synced.changes.bags.map((r) => r.id)).toContain(pricedBag.id);
    expect(synced.changes.bags.map((r) => r.id)).not.toContain(unpricedBag.id);

    // Other user's data was untouched
    expect((await getOrder(db(), otherUserId, otherOrder.id))!.total_cents).toBe(2000);

    // Switch 0-decimal (JPY) -> 2-decimal (USD): multiply by 100
    await updateSettings(db(), OWNER_ID, { currency: "USD" });
    expect((await getOrder(db(), OWNER_ID, pricedBag.order_id!))!).toMatchObject({
      items_cents: null,
      total_cents: 2000,
      shipping_cents: 500,
      tax_cents: 200,
      discount_cents: 300,
    });
    expect((await getOrder(db(), OWNER_ID, standalone.id))!).toMatchObject({
      items_cents: 1900,
      shipping_cents: 400,
      total_cents: 2200,
    });
    expect((await listSubscriptions(db(), OWNER_ID)).find((s) => s.id === subId)!).toMatchObject({
      price_cents: 3300,
      shipping_cents: 700,
      tax_cents: 200,
    });
    expect((await getBag(db(), OWNER_ID, pricedBag.id, TODAY)).item_cents).toBe(2100);
    expect((await getBag(db(), OWNER_ID, unpricedBag.id, TODAY)).item_cents).toBeNull();
  });

  it("clamps shipping_cents and tax_cents on 2->0 decimal rescaling so orderPartsError stays valid", async () => {
    await updateSettings(db(), OWNER_ID, { price_tracking: true, currency: "USD" });

    // Both orders are valid in USD: 50+50 <= 100+0 and 75+74 <= 149+0,
    // but naive half-up rounding would yield shipping=1, tax=1, total=1 (1+1 > 1).
    const edgeA = await createOrder(db(), OWNER_ID, {
      seller: "Edge A",
      ordered_on: TODAY,
      total_cents: 100,
      shipping_cents: 50,
      tax_cents: 50,
      discount_cents: 0,
      note: null,
    });
    const edgeB = await createOrder(db(), OWNER_ID, {
      seller: "Edge B",
      ordered_on: TODAY,
      total_cents: 149,
      shipping_cents: 75,
      tax_cents: 74,
      discount_cents: 0,
      note: null,
    });

    await updateSettings(db(), OWNER_ID, { currency: "JPY" });

    for (const id of [edgeA.id, edgeB.id]) {
      const order = (await getOrder(db(), OWNER_ID, id))!;
      expect(order.total_cents).toBe(1);
      expect(order.shipping_cents).toBeGreaterThanOrEqual(0);
      expect(order.tax_cents).toBeGreaterThanOrEqual(0);
      expect(order.shipping_cents + order.tax_cents).toBeLessThanOrEqual(order.total_cents + order.discount_cents);
      expect(
        orderPartsError(order.total_cents, order.shipping_cents, order.tax_cents, order.discount_cents),
      ).toBeNull();
    }
  });

  it("batches currency lookups into one D1 round trip across pricing actions and skips settings when currency is explicit", async () => {
    const rawDb = db();
    await updateSettings(rawDb, OWNER_ID, { price_tracking: true, currency: "EUR" });

    const { id: subWithBox } = await createSubscription(rawDb, OWNER_ID, {
      seller: "La Cabra",
      name: "Filter",
      bags_per_box: 2,
      price_cents: 3200,
      shipping_cents: 400,
      tax_cents: 0,
      active: true,
    });
    const { id: emptySub } = await createSubscription(rawDb, OWNER_ID, {
      seller: "Tim Wendelboe",
      bags_per_box: 1,
      price_cents: 2400,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });

    const boxBag = await add({
      amount_g: 250,
      order: newOrder({
        subscription_id: subWithBox,
        ordered_on: TODAY,
        total_cents: 3600,
        shipping_cents: 400,
      }),
    });
    const oneOffBag = await add({
      amount_g: 250,
      order: newOrder({
        seller: "Sey",
        ordered_on: "2026-12-08",
        total_cents: 2250,
        shipping_cents: 400,
      }),
    });

    const stmtMap = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
    let queries: string[] = [];
    let roundTrips = 0;
    const resetMetrics = () => {
      queries = [];
      roundTrips = 0;
    };
    const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement => {
      const proxy: D1PreparedStatement = new Proxy(stmt, {
        get(target, prop, receiver) {
          if (prop === "bind") return (...vals: unknown[]) => wrapStmt(target.bind(...vals));
          if (prop === "all" || prop === "run" || prop === "first" || prop === "raw") {
            return async (...args: unknown[]) => {
              roundTrips++;
              return (target[prop] as (...a: unknown[]) => Promise<unknown>)(...args);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtMap.set(proxy, stmt);
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            queries.push(sql);
            return wrapStmt(target.prepare(sql));
          };
        }
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            roundTrips++;
            return target.batch(stmts.map((s) => stmtMap.get(s) ?? s));
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const ctx: DataContext = {
      db: trackedDb,
      userId: OWNER_ID,
      today: () => TODAY,
      images: {
        scrape: async () => ({ ok: false, reason: "unused" }),
        listUrls: async () => ({ ok: false, reason: "unused" }),
        storeFromUrl: async () => ({ ok: false, reason: "unused" }),
        remove: async () => {},
      },
    };

    resetMetrics();
    const actionOrders = await definitions.pricing.orders.handler(undefined, ctx);
    expect(roundTrips).toBe(1);
    expect(actionOrders.find((o) => o.id === oneOffBag.order_id)?.summary).toBe("1 bag, €22.50 incl. €4 shipping");
    expect(actionOrders.find((o) => o.id === boxBag.order_id)?.summary).toBe(
      "1 of 2 bags added, €36 incl. €4 shipping",
    );

    resetMetrics();
    const actionPage = await definitions.pricing.ordersPage.handler(
      definitions.pricing.ordersPage.input.parse({ limit: 2 }),
      ctx,
    );
    expect(roundTrips).toBe(1);
    expect(actionPage.orders.find((o) => o.id === oneOffBag.order_id)?.summary).toBe("1 bag, €22.50 incl. €4 shipping");

    resetMetrics();
    const actionChoices = await definitions.pricing.orderChoices.handler(
      definitions.pricing.orderChoices.input.parse({ today: TODAY }),
      ctx,
    );
    expect(roundTrips).toBe(1);
    expect(actionChoices.orders.find((o) => o.id === oneOffBag.order_id)?.summary).toBe(
      "1 bag, €22.50 incl. €4 shipping",
    );
    expect(actionChoices.orders.find((o) => o.id === boxBag.order_id)?.summary).toBe(
      "1 of 2 bags added, €36 incl. €4 shipping",
    );

    resetMetrics();
    const actionSubs = await definitions.pricing.subscriptions.handler(undefined, ctx);
    expect(roundTrips).toBe(1);
    expect(actionSubs.find((s) => s.id === subWithBox)?.boxes[0]?.summary).toBe(
      "1 of 2 bags added, €36 incl. €4 shipping",
    );
    expect(actionSubs.find((s) => s.id === emptySub)?.boxes).toEqual([]);

    // Explicit currency callers must skip the settings lookup
    resetMetrics();
    await listOrders(trackedDb, OWNER_ID, "GBP");
    expect(roundTrips).toBe(1);
    expect(queries.some((sql) => /\bsettings\b/i.test(sql))).toBe(false);

    resetMetrics();
    await listOrdersPage(trackedDb, OWNER_ID, { limit: 2 }, "GBP");
    expect(roundTrips).toBe(1);
    expect(queries.some((sql) => /\bsettings\b/i.test(sql))).toBe(false);

    resetMetrics();
    await orderChoices(trackedDb, OWNER_ID, TODAY, null, "GBP");
    expect(roundTrips).toBe(1);
    expect(queries.some((sql) => /\bsettings\b/i.test(sql))).toBe(false);

    resetMetrics();
    const gbpSubs = await listSubscriptions(trackedDb, OWNER_ID, "GBP");
    expect(roundTrips).toBe(1);
    expect(queries.some((sql) => /\bsettings\b/i.test(sql))).toBe(false);
    expect(gbpSubs.find((s) => s.id === subWithBox)?.boxes[0]?.summary).toBe(
      "1 of 2 bags added, £36 incl. £4 shipping",
    );

    // Invalid or missing currency rows fall back to USD
    await rawDb
      .prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, 'currency', 'INVALID')")
      .bind(OWNER_ID)
      .run();
    expect(
      (await definitions.pricing.orders.handler(undefined, ctx)).find((o) => o.id === oneOffBag.order_id)?.summary,
    ).toBe("1 bag, $22.50 incl. $4 shipping");
    expect(
      (await definitions.pricing.subscriptions.handler(undefined, ctx)).find((s) => s.id === subWithBox)?.boxes[0]
        ?.summary,
    ).toBe("1 of 2 bags added, $36 incl. $4 shipping");

    await rawDb.prepare("DELETE FROM settings WHERE user_id = ? AND key = 'currency'").bind(OWNER_ID).run();
    expect(
      (
        await definitions.pricing.ordersPage.handler(definitions.pricing.ordersPage.input.parse({ limit: 2 }), ctx)
      ).orders.find((o) => o.id === oneOffBag.order_id)?.summary,
    ).toBe("1 bag, $22.50 incl. $4 shipping");
    expect(
      (
        await definitions.pricing.orderChoices.handler(
          definitions.pricing.orderChoices.input.parse({ today: TODAY }),
          ctx,
        )
      ).orders.find((o) => o.id === oneOffBag.order_id)?.summary,
    ).toBe("1 bag, $22.50 incl. $4 shipping");
  });

  it("filters listSubscriptions boxes in SQL with orders_user_subscription_ordered and keeps rows_read unchanged when one-off orders are added", async () => {
    const rawDb = db();
    const { id: activeSubId } = await createSubscription(rawDb, OWNER_ID, {
      seller: "Shoebox",
      name: "Monthly",
      bags_per_box: 2,
      price_cents: 4000,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });
    const { id: emptySubId } = await createSubscription(rawDb, OWNER_ID, {
      seller: "Sey",
      name: "Empty",
      bags_per_box: 1,
      price_cents: 2400,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    });

    const shoeboxSellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'Shoebox'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const seySellerId = (await rawDb
      .prepare("SELECT id FROM sellers WHERE user_id = ? AND name = 'Sey'")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;

    // Seed 3 subscription boxes including a same-day tie to verify ordered_on DESC, id DESC order
    const olderBox = await rawDb
      .prepare(
        "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, '2026-10-15', 0, 0, 0, 4000)",
      )
      .bind(OWNER_ID, shoeboxSellerId, activeSubId)
      .run();
    const tieFirst = await rawDb
      .prepare(
        "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, '2026-11-15', 0, 0, 0, 4000)",
      )
      .bind(OWNER_ID, shoeboxSellerId, activeSubId)
      .run();
    const tieSecond = await rawDb
      .prepare(
        "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, ?, '2026-11-15', 0, 0, 0, 4000)",
      )
      .bind(OWNER_ID, shoeboxSellerId, activeSubId)
      .run();

    // Seed 10 initial one-off orders
    await rawDb.batch(
      Array.from({ length: 10 }, (_, i) =>
        rawDb
          .prepare(
            "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, NULL, ?, 0, 0, 0, 3000)",
          )
          .bind(OWNER_ID, seySellerId, `2026-09-${String(i + 1).padStart(2, "0")}`),
      ),
    );

    type CapturedStmt = { sql: string; params: unknown[] };
    const stmtMeta = new WeakMap<D1PreparedStatement, { raw: D1PreparedStatement; sql: string; params: unknown[] }>();
    let captured: CapturedStmt[] = [];
    let roundTrips = 0;
    let rowsRead = 0;
    const resetMetrics = () => {
      captured = [];
      roundTrips = 0;
      rowsRead = 0;
    };
    const wrapStmt = (raw: D1PreparedStatement, sql: string, params: unknown[] = []): D1PreparedStatement => {
      const proxy: D1PreparedStatement = new Proxy(raw, {
        get(target, prop, receiver) {
          if (prop === "bind") return (...vals: unknown[]) => wrapStmt(target.bind(...vals), sql, vals);
          if (prop === "all" || prop === "run" || prop === "first" || prop === "raw") {
            return async (...args: unknown[]) => {
              roundTrips++;
              captured.push({ sql, params });
              const res = await (target[prop] as (...a: unknown[]) => Promise<D1Result>)(...args);
              rowsRead += res?.meta?.rows_read ?? 0;
              return res;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtMeta.set(proxy, { raw, sql, params });
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql), sql);
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            roundTrips++;
            const raws = stmts.map((s) => {
              const meta = stmtMeta.get(s);
              if (meta) captured.push({ sql: meta.sql, params: meta.params });
              return meta?.raw ?? s;
            });
            const results = await target.batch(raws);
            for (const r of results) rowsRead += r?.meta?.rows_read ?? 0;
            return results;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    resetMetrics();
    const before = await listSubscriptions(trackedDb, OWNER_ID);
    const rowsBefore = rowsRead;
    expect(roundTrips).toBe(1);
    expect(before.find((s) => s.id === activeSubId)?.boxes.map((b) => b.id)).toEqual([
      tieSecond.meta.last_row_id,
      tieFirst.meta.last_row_id,
      olderBox.meta.last_row_id,
    ]);
    expect(before.find((s) => s.id === emptySubId)?.boxes).toEqual([]);

    const boxStmt = captured.find((s) => s.sql.includes("o.subscription_id IS NOT NULL"))!;
    expect(boxStmt).toBeDefined();
    const plan = (
      await rawDb
        .prepare(`EXPLAIN QUERY PLAN ${boxStmt.sql}`)
        .bind(...boxStmt.params)
        .all<{ detail: string }>()
    ).results.map((r) => r.detail);
    expect(plan.join("\n")).toMatch(
      /USING INDEX orders_user_subscription_ordered \(user_id=\? AND subscription_id>\?\)/,
    );
    expect(plan.join("\n")).not.toMatch(/USE TEMP B-TREE FOR ORDER BY/);

    // Add 80 more one-off orders: listSubscriptions must not read them
    await rawDb.batch(
      Array.from({ length: 80 }, (_, i) => {
        const month = String((i % 8) + 1).padStart(2, "0");
        const day = String((i % 20) + 1).padStart(2, "0");
        return rawDb
          .prepare(
            "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, NULL, ?, 0, 0, 0, 3000)",
          )
          .bind(OWNER_ID, seySellerId, `2025-${month}-${day}`);
      }),
    );

    resetMetrics();
    const after = await listSubscriptions(trackedDb, OWNER_ID);
    const rowsAfter = rowsRead;
    expect(roundTrips).toBe(1);
    expect(after).toEqual(before);
    expect(rowsAfter).toBe(rowsBefore);
  });

  it("validates ordersPageInput seller and query filters with bounded lengths while staying backward compatible", () => {
    expect(ordersPageInput.parse(undefined)).toEqual({ limit: 24 });
    expect(ordersPageInput.parse({ limit: 12 })).toEqual({ limit: 12 });
    expect(
      ordersPageInput.parse({
        limit: 24,
        cursor: { ordered_on: "2026-12-01", id: 5 },
        seller: "  La Cabra  ",
        query: "  $42  ",
      }),
    ).toEqual({
      limit: 24,
      cursor: { ordered_on: "2026-12-01", id: 5 },
      seller: "La Cabra",
      query: "$42",
    });
    expect(ordersPageInput.parse({ limit: 24, seller: "   ", query: null })).toEqual({
      limit: 24,
      seller: undefined,
      query: undefined,
    });
    expect(ordersPageInput.safeParse({ seller: "a".repeat(121) }).success).toBe(false);
    expect(ordersPageInput.safeParse({ query: "q".repeat(121) }).success).toBe(false);
  });

  it("filters ordersPage on the server by seller and query with cursor pagination, 1 D1 round-trip, seller index, and SSR support across >200 orders", async () => {
    const rawDb = db();
    await updateSettings(rawDb, OWNER_ID, { price_tracking: true, currency: "EUR" });

    // Seed 220 orders across 2 sellers plus a distinct special order with a unique date/amount.
    await rawDb.batch([
      rawDb.prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'La Cabra')").bind(OWNER_ID),
      rawDb.prepare("INSERT INTO sellers (user_id, name) VALUES (?, 'Tim Wendelboe')").bind(OWNER_ID),
    ]);
    const sellersRows = (
      await rawDb
        .prepare("SELECT id, name FROM sellers WHERE user_id = ?")
        .bind(OWNER_ID)
        .all<{ id: number; name: string }>()
    ).results;
    const laCabraId = sellersRows.find((s) => s.name === "La Cabra")!.id;
    const timId = sellersRows.find((s) => s.name === "Tim Wendelboe")!.id;

    const inserts: D1PreparedStatement[] = [];
    for (let i = 0; i < 220; i++) {
      const sellerId = i % 10 === 0 ? timId : laCabraId; // 22 Tim Wendelboe, 198 La Cabra
      const year = i < 110 ? "2026" : "2025";
      const month = String((i % 11) + 1).padStart(2, "0");
      const day = String((i % 25) + 1).padStart(2, "0");
      const totalCents = i === 150 ? 7750 : 3200;
      inserts.push(
        rawDb
          .prepare(
            "INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents) VALUES (?, ?, NULL, ?, 0, 0, 0, ?)",
          )
          .bind(OWNER_ID, sellerId, `${year}-${month}-${day}`, totalCents),
      );
    }
    await rawDb.batch(inserts);

    // Verify EXPLAIN QUERY PLAN for seller-filtered pagination uses orders_user_seller_ordered_on without temp B-tree.
    const sellerStmt = ordersPageStatement(rawDb, OWNER_ID, {
      limit: 12,
      seller: "Tim Wendelboe",
      cursor: { ordered_on: "2026-06-01", id: 999 },
    });
    const plan = (
      await rawDb
        .prepare(
          `EXPLAIN QUERY PLAN SELECT o.id FROM orders o WHERE o.user_id = ? AND o.seller_id IS NOT NULL AND o.seller_id = (SELECT id FROM sellers WHERE user_id = ? AND name = ?) AND (o.ordered_on, o.id) < (?, ?) ORDER BY o.ordered_on DESC, o.id DESC LIMIT ?`,
        )
        .bind(OWNER_ID, OWNER_ID, "Tim Wendelboe", "2026-06-01", 999, 13)
        .all<{ detail: string }>()
    ).results.map((r) => r.detail);
    expect(sellerStmt.limit).toBe(12);
    expect(plan.join("\n")).toMatch(/USING (COVERING )?INDEX orders_user_seller_ordered_on/);
    expect(plan.join("\n")).not.toMatch(/USE TEMP B-TREE FOR ORDER BY/);

    // Track D1 round-trips on filtered action calls.
    let roundTrips = 0;
    const stmtRaw = new WeakMap<object, D1PreparedStatement>();
    const wrapStmt = (raw: D1PreparedStatement): D1PreparedStatement => {
      const proxy = new Proxy(raw, {
        get(target, prop, receiver) {
          if (prop === "bind") return (...args: unknown[]) => wrapStmt(target.bind(...args));
          if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
            return (...args: unknown[]) => {
              roundTrips++;
              return (target[prop] as (...a: unknown[]) => unknown)(...args);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      stmtRaw.set(proxy, raw);
      return proxy;
    };
    const trackedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql));
        if (prop === "batch") {
          return (stmts: D1PreparedStatement[]) => {
            roundTrips++;
            return target.batch(stmts.map((s) => stmtRaw.get(s) ?? s));
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const ctx: DataContext = {
      db: trackedDb,
      userId: OWNER_ID,
      today: () => TODAY,
      images: {
        scrape: async () => ({ ok: false, reason: "unused" }),
        listUrls: async () => ({ ok: false, reason: "unused" }),
        storeFromUrl: async () => ({ ok: false, reason: "unused" }),
        remove: async () => {},
      },
    };

    // 1. SSR loadPricesPage with seller returns only matching seller orders in 1 D1 batch.
    roundTrips = 0;
    const ssrSeller = await loadPricesPage(trackedDb, OWNER_ID, { seller: "Tim Wendelboe" });
    expect(roundTrips).toBe(1);
    expect(ssrSeller.data.orders).toHaveLength(12);
    expect(ssrSeller.data.orders.every((o) => o.seller === "Tim Wendelboe")).toBe(true);
    expect(ssrSeller.data.hasMoreOrders).toBe(true);
    expect(ssrSeller.data.nextOrdersCursor).not.toBeNull();

    // 2. Next page via pricing.ordersPage action executes 1 D1 round-trip and returns remaining 10 Tim Wendelboe orders.
    roundTrips = 0;
    const sellerPage2 = await definitions.pricing.ordersPage.handler(
      definitions.pricing.ordersPage.input.parse({
        limit: 24,
        cursor: ssrSeller.data.nextOrdersCursor,
        seller: "Tim Wendelboe",
      }),
      ctx,
    );
    expect(roundTrips).toBe(1);
    expect(sellerPage2.orders).toHaveLength(10);
    expect(sellerPage2.orders.every((o) => o.seller === "Tim Wendelboe")).toBe(true);
    expect(sellerPage2.hasMore).toBe(false);
    expect(sellerPage2.nextCursor).toBeNull();
    // No duplicate IDs across pages and strictly descending order.
    const combinedTim = [...ssrSeller.data.orders, ...sellerPage2.orders];
    expect(new Set(combinedTim.map((o) => o.id)).size).toBe(22);
    for (let i = 1; i < combinedTim.length; i++) {
      const prev = combinedTim[i - 1];
      const curr = combinedTim[i];
      expect(prev.ordered_on > curr.ordered_on || (prev.ordered_on === curr.ordered_on && prev.id > curr.id)).toBe(
        true,
      );
    }

    // 3. Query filter matches formatted EUR summary (€77.50), case-insensitive seller/label, and ISO date in 1 D1 round-trip.
    roundTrips = 0;
    const amountMatch = await definitions.pricing.ordersPage.handler(
      definitions.pricing.ordersPage.input.parse({ limit: 24, query: "€77.50" }),
      ctx,
    );
    expect(roundTrips).toBe(1);
    expect(amountMatch.orders).toHaveLength(1);
    expect(amountMatch.orders[0].total_cents).toBe(7750);
    expect(amountMatch.hasMore).toBe(false);

    // 4. Query pagination with >24 matches paginates across cursors cleanly.
    roundTrips = 0;
    const queryPage1 = await listOrdersPage(trackedDb, OWNER_ID, { limit: 10, query: "wendelboe" });
    expect(roundTrips).toBe(1);
    expect(queryPage1.orders).toHaveLength(10);
    expect(queryPage1.hasMore).toBe(true);

    roundTrips = 0;
    const queryPage2 = await listOrdersPage(trackedDb, OWNER_ID, {
      limit: 10,
      cursor: queryPage1.nextCursor,
      query: "wendelboe",
    });
    expect(roundTrips).toBe(1);
    expect(queryPage2.orders).toHaveLength(10);
    expect(queryPage2.hasMore).toBe(true);

    roundTrips = 0;
    const queryPage3 = await listOrdersPage(trackedDb, OWNER_ID, {
      limit: 10,
      cursor: queryPage2.nextCursor,
      query: "wendelboe",
    });
    expect(roundTrips).toBe(1);
    expect(queryPage3.orders).toHaveLength(2);
    expect(queryPage3.hasMore).toBe(false);
    expect(new Set([...queryPage1.orders, ...queryPage2.orders, ...queryPage3.orders].map((o) => o.id)).size).toBe(22);

    // 5. Unknown seller returns empty page cleanly.
    const unknownSeller = await listOrdersPage(rawDb, OWNER_ID, { limit: 12, seller: "Nonexistent Roaster" });
    expect(unknownSeller).toEqual({ orders: [], hasMore: false, nextCursor: null });
  });
});
