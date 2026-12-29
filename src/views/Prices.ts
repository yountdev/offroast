import {
  buildOrderView,
  buildUnlinkedBags,
  listOrdersPage,
  listSubscriptionsWithRecentBoxes,
  orderDetailStatements,
  unlinkedBagsStatements,
  type CompactSubscriptionView,
  type OrderListItem,
} from "../lib/db/pricing";
import { parseSettings, settingsQuery } from "../lib/db/stats";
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

function sellerNamesStatement(db: D1Database, userId: number) {
  return db.prepare("SELECT name FROM sellers WHERE user_id = ? ORDER BY name COLLATE NOCASE").bind(userId);
}

async function sellerNames(db: D1Database, userId: number) {
  const { results } = await sellerNamesStatement(db, userId).all<{ name: string }>();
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

export async function loadOrderPageWithSettings(db: D1Database, userId: number, idParam: string) {
  const id = Number(idParam);
  const validId = Number.isInteger(id) && id > 0;
  if (!validId) {
    const [settingsRes, sellersRes] = await db.batch([settingsQuery(db, userId), sellerNamesStatement(db, userId)]);
    const settings = parseSettings(settingsRes.results as unknown as { key: string; value: string }[]);
    const sellers = (sellersRes.results as unknown as { name: string }[]).map((r) => r.name);
    return { settings, order: null, sellers, unlinkedBags: [] };
  }
  const [orderRes, bagsRes, tagsRes, sellersRes, unlinkedRes, unlinkedTagsRes, settingsRes] = await db.batch([
    ...orderDetailStatements(db, userId, id),
    sellerNamesStatement(db, userId),
    ...unlinkedBagsStatements(db, userId),
    settingsQuery(db, userId),
  ]);
  const settings = parseSettings(settingsRes.results as unknown as { key: string; value: string }[]);
  const order = buildOrderView(orderRes, bagsRes, tagsRes, settings.coffee_name_enabled);
  const sellers = (sellersRes.results as unknown as { name: string }[]).map((r) => r.name);
  const unlinkedBags = buildUnlinkedBags(unlinkedRes, unlinkedTagsRes, settings.coffee_name_enabled);
  return { settings, order, sellers, unlinkedBags };
}

export async function loadOrderPage(
  db: D1Database,
  userId: number,
  idParam: string,
  options?: { coffeeNameEnabled?: boolean },
) {
  if (options?.coffeeNameEnabled === undefined) {
    const { order, sellers, unlinkedBags } = await loadOrderPageWithSettings(db, userId, idParam);
    return { order, sellers, unlinkedBags };
  }
  const id = Number(idParam);
  const validId = Number.isInteger(id) && id > 0;
  if (!validId) {
    const sellers = await sellerNames(db, userId);
    return { order: null, sellers, unlinkedBags: [] };
  }
  const [orderRes, bagsRes, tagsRes, sellersRes, unlinkedRes, unlinkedTagsRes] = await db.batch([
    ...orderDetailStatements(db, userId, id),
    sellerNamesStatement(db, userId),
    ...unlinkedBagsStatements(db, userId),
  ]);
  const order = buildOrderView(orderRes, bagsRes, tagsRes, options.coffeeNameEnabled);
  const sellers = (sellersRes.results as unknown as { name: string }[]).map((r) => r.name);
  const unlinkedBags = buildUnlinkedBags(unlinkedRes, unlinkedTagsRes, options.coffeeNameEnabled);
  return { order, sellers, unlinkedBags };
}
