import { getOrder, listOrders, listSubscriptions } from "../lib/db/pricing";

async function sellerNames(db: D1Database) {
  const { results } = await db.prepare("SELECT name FROM sellers ORDER BY name COLLATE NOCASE").all<{ name: string }>();
  return results.map((r) => r.name);
}

export async function loadPrices(db: D1Database) {
  const ordersPromise = listOrders(db);
  const [subscriptions, orders, sellers] = await Promise.all([listSubscriptions(db, ordersPromise), ordersPromise, sellerNames(db)]);
  return { subscriptions, orders, sellers };
}

export async function loadOrderPage(db: D1Database, idParam: string) {
  const id = Number(idParam);
  const [order, sellers] = await Promise.all([Number.isInteger(id) && id > 0 ? getOrder(db, id) : null, sellerNames(db)]);
  return { order, sellers };
}
