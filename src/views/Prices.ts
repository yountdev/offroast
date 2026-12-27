import { getOrder, listOrders, listSubscriptions } from "../lib/db/pricing";

async function sellerNames(db: D1Database, userId: number) {
  const { results } = await db
    .prepare("SELECT name FROM sellers WHERE user_id = ? ORDER BY name COLLATE NOCASE")
    .bind(userId)
    .all<{ name: string }>();
  return results.map((r) => r.name);
}

export async function loadPrices(db: D1Database, userId: number) {
  const ordersPromise = listOrders(db, userId);
  const [subscriptions, orders, sellers] = await Promise.all([
    listSubscriptions(db, userId, ordersPromise),
    ordersPromise,
    sellerNames(db, userId),
  ]);
  return { subscriptions, orders, sellers };
}

export async function loadOrderPage(db: D1Database, userId: number, idParam: string) {
  const id = Number(idParam);
  const [order, sellers] = await Promise.all([
    Number.isInteger(id) && id > 0 ? getOrder(db, userId, id) : null,
    sellerNames(db, userId),
  ]);
  return { order, sellers };
}
