import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBag, getBag, updateBag } from "../src/lib/db/bags";
import { DbError } from "../src/lib/db/errors";
import {
  bagPrice,
  createSubscription,
  deleteOrder,
  deleteSubscription,
  getOrder,
  listOrders,
  listSubscriptions,
  loadSpend,
  orderChoices,
  updateSubscription,
  updateOrder,
} from "../src/lib/db/pricing";
import { getSettings, updateSettings } from "../src/lib/db/stats";
import { buildExport } from "../src/lib/db/export";
import { bagCreate, orderChoice, subscriptionFields, subscriptionUpdate } from "../src/shared/schemas";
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
const newOrder = (fields: Record<string, unknown>) => orderChoice.parse({ kind: "new", ordered_on: TODAY, total_cents: 0, ...fields });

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
    const first = await add({ amount_g: 250, item_cents: 3000, order: newOrder({ seller: "Sey", total_cents: 5400, shipping_cents: 900 }) });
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
    expect(choices.orders).toEqual([expect.objectContaining({ id: bag.order_id, summary: "1 of 2 bags added, $32", open: true })]);
    expect(choices.subscriptions).toEqual([]);
    expect((await orderChoices(db(), OWNER_ID, "2027-01-05")).subscriptions).toEqual([expect.objectContaining({ id: sub })]);
    await expect(deleteSubscription(db(), OWNER_ID, sub)).rejects.toBeInstanceOf(DbError);
  });

  it("names a subscription and ends it", async () => {
    const { id } = await createSubscription(db(), OWNER_ID, { seller: "Airworks", name: "Decaf", bags_per_box: 1, price_cents: 2000, shipping_cents: 0, tax_cents: 0, active: true });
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
      subscriptionFields.parse({ seller: "Airworks", bags_per_box: 2, price_cents: 3500, shipping_cents: 678, tax_cents: 120 }),
    );
    const update = (patch: Record<string, unknown>) => updateSubscription(db(), OWNER_ID, subscriptionUpdate.parse({ id, ...patch }));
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
    await updateBag(db(), OWNER_ID, { id: bag.id, order: newOrder({ seller: "Onyx", total_cents: 3000 }) }, TODAY);
    const moved = await getBag(db(), OWNER_ID, bag.id, TODAY);
    expect(moved.order_id).not.toBe(first);
    expect((await getOrder(db(), OWNER_ID, first))!.bags).toHaveLength(0);
    await updateBag(db(), OWNER_ID, { id: bag.id, order: { kind: "none" }, item_cents: null }, TODAY);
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
    await add({ roast_date: "2026-11-01", amount_g: 200, order: newOrder({ seller: "Sey", total_cents: 4000, shipping_cents: 1000 }) });
    await add({ roast_date: "2026-11-02" });
    const spend = await loadSpend(db(), OWNER_ID, TODAY);
    expect(spend).toMatchObject({ total: 4000, orders: 1, per100: 2000, extrasShare: 0.25, pricedBags: 1 });
    expect(spend.months.at(-1)).toMatchObject({ key: "2026-12", cents: 4000 });
  });

  it("exports orders, subscriptions and sellers", async () => {
    await add({ item_cents: 2000, order: newOrder({ seller: "Sey", total_cents: 2000 }) });
    const file = await buildExport(db(), OWNER_ID);
    expect(file.sellers).toEqual([{ id: 1, name: "Sey" }]);
    expect(file.orders).toHaveLength(1);
    expect(file.subscriptions).toEqual([]);
    expect(file.bags[0]).toMatchObject({ order_id: file.orders[0].id, item_cents: 2000 });
  });
});
