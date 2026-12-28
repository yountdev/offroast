import {
  getOrder,
  listOrdersPage,
  listSubscriptionsWithRecentBoxes,
  listUnlinkedBags,
  type CompactSubscriptionView,
  type OrderListItem,
} from "../lib/db/pricing";
import type { OrdersCursor } from "../shared/schemas";

interface PricesData {
  subscriptions: CompactSubscriptionView[];
  orders: OrderListItem[];
  subscriptionBoxes: OrderListItem[];
  sellers: string[];
  hasMoreOrders: boolean;
  nextOrdersCursor: OrdersCursor | null;
}

export function emptyPrices(): PricesData {
  return {
    subscriptions: [],
    orders: [],
    subscriptionBoxes: [],
    sellers: [],
    hasMoreOrders: false,
    nextOrdersCursor: null,
  };
}

async function sellerNames(db: D1Database, userId: number) {
  const { results } = await db
    .prepare("SELECT name FROM sellers WHERE user_id = ? ORDER BY name COLLATE NOCASE")
    .bind(userId)
    .all<{ name: string }>();
  return results.map((r) => r.name);
}

export async function loadPrices(db: D1Database, userId: number): Promise<PricesData> {
  const [ordersPage, subsData, sellers] = await Promise.all([
    listOrdersPage(db, userId, { limit: 12 }),
    listSubscriptionsWithRecentBoxes(db, userId, 6),
    sellerNames(db, userId),
  ]);
  const orderIds = new Set(ordersPage.orders.map((o) => o.id));
  const subscriptionBoxes = subsData.boxes.filter((b) => !orderIds.has(b.id));
  return {
    subscriptions: subsData.subscriptions,
    orders: ordersPage.orders,
    subscriptionBoxes,
    sellers,
    hasMoreOrders: ordersPage.hasMore,
    nextOrdersCursor: ordersPage.nextCursor,
  };
}

export async function loadOrderPage(db: D1Database, userId: number, idParam: string) {
  const id = Number(idParam);
  const validId = Number.isInteger(id) && id > 0;
  const [order, sellers, unlinkedBags] = await Promise.all([
    validId ? getOrder(db, userId, id) : null,
    sellerNames(db, userId),
    validId ? listUnlinkedBags(db, userId) : [],
  ]);
  return { order, sellers, unlinkedBags };
}
