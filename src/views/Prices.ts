import {
  buildSubscriptionsWithRecentBoxes,
  getOrder,
  listUnlinkedBags,
  ordersPageStatement,
  parseOrdersPage,
  subscriptionsWithRecentBoxesStatements,
  type CompactSubscriptionView,
  type OrderListItem,
} from "../lib/db/pricing";
import { parseSettings, settingsQuery, type Settings } from "../lib/db/stats";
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

const PRICES_ORDER_LIMIT = 12;
const PRICES_RECENT_BOXES = 6;

const sellerNamesStatement = (db: D1Database, userId: number) =>
  db.prepare("SELECT name FROM sellers WHERE user_id = ? ORDER BY name COLLATE NOCASE").bind(userId);

const parseSellerNames = (result: D1Result) => (result.results as unknown as { name: string }[]).map((r) => r.name);

async function sellerNames(db: D1Database, userId: number) {
  return parseSellerNames(await sellerNamesStatement(db, userId).all());
}

function buildPricesData(
  [ordersRes, subRes, boxRes, sellersRes]: [D1Result, D1Result, D1Result, D1Result],
  orderLimit: number,
): PricesData {
  const ordersPage = parseOrdersPage(ordersRes, orderLimit);
  const subsData = buildSubscriptionsWithRecentBoxes([subRes, boxRes]);
  const sellers = parseSellerNames(sellersRes);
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

export async function loadPrices(db: D1Database, userId: number): Promise<PricesData> {
  const { statement: ordersStmt, limit } = ordersPageStatement(db, userId, { limit: PRICES_ORDER_LIMIT });
  const [subStmt, boxStmt] = subscriptionsWithRecentBoxesStatements(db, userId, PRICES_RECENT_BOXES);
  const [ordersRes, subRes, boxRes, sellersRes] = await db.batch([
    ordersStmt,
    subStmt,
    boxStmt,
    sellerNamesStatement(db, userId),
  ]);
  return buildPricesData([ordersRes, subRes, boxRes, sellersRes], limit);
}

export async function loadPricesPage(
  db: D1Database,
  userId: number,
): Promise<{ settings: Settings; data: PricesData }> {
  const { statement: ordersStmt, limit } = ordersPageStatement(db, userId, { limit: PRICES_ORDER_LIMIT });
  const [subStmt, boxStmt] = subscriptionsWithRecentBoxesStatements(db, userId, PRICES_RECENT_BOXES);
  const [settingsRes, ordersRes, subRes, boxRes, sellersRes] = await db.batch([
    settingsQuery(db, userId),
    ordersStmt,
    subStmt,
    boxStmt,
    sellerNamesStatement(db, userId),
  ]);
  const settings = parseSettings(settingsRes.results as unknown as { key: string; value: string }[]);
  const data = settings.price_tracking
    ? buildPricesData([ordersRes, subRes, boxRes, sellersRes], limit)
    : emptyPrices();
  return { settings, data };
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
