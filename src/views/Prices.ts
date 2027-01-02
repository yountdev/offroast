import {
  buildOrderView,
  buildSubscriptionsWithRecentBoxes,
  buildUnlinkedBags,
  orderDetailStatements,
  ordersPageStatement,
  parseOrdersPage,
  subscriptionsWithRecentBoxesStatements,
  unlinkedBagsStatements,
  type CompactSubscriptionView,
  type OrderListItem,
} from "../lib/db/pricing";
import { parseSettingsAndRest } from "../lib/db/rest";
import { parseSettings, settingsQuery, type Settings } from "../lib/db/stats";
import { DEFAULT_CURRENCY } from "../shared/cost";
import type { RestConfig } from "../shared/rest-window";
import type { OrdersCursor } from "../shared/schemas";

interface PricesData {
  subscriptions: CompactSubscriptionView[];
  orders: OrderListItem[];
  subscriptionBoxes: OrderListItem[];
  sellers: string[];
  hasMoreOrders: boolean;
  nextOrdersCursor: OrdersCursor | null;
  hasPricedBags: boolean;
}

export function emptyPrices(): PricesData {
  return {
    subscriptions: [],
    orders: [],
    subscriptionBoxes: [],
    sellers: [],
    hasMoreOrders: false,
    nextOrdersCursor: null,
    hasPricedBags: false,
  };
}

const PRICES_ORDER_LIMIT = 12;
const PRICES_RECENT_BOXES = 6;

const sellerNamesStatement = (db: D1Database, userId: number) =>
  db.prepare("SELECT name FROM sellers WHERE user_id = ? ORDER BY name COLLATE NOCASE").bind(userId);

const hasPricedBagsStatement = (db: D1Database, userId: number) =>
  db.prepare("SELECT EXISTS(SELECT 1 FROM bags WHERE user_id = ? AND item_cents IS NOT NULL) AS priced").bind(userId);

const parseSellerNames = (result: D1Result) => (result.results as unknown as { name: string }[]).map((r) => r.name);

const parseHasPricedBags = (result: D1Result) =>
  Boolean((result.results[0] as unknown as { priced?: number } | undefined)?.priced);

async function sellerNames(db: D1Database, userId: number) {
  return parseSellerNames(await sellerNamesStatement(db, userId).all());
}

function buildPricesData(
  [ordersRes, subRes, boxRes, sellersRes, pricedBagsRes]: [D1Result, D1Result, D1Result, D1Result, D1Result],
  orderLimit: number,
  currency: string = DEFAULT_CURRENCY,
): PricesData {
  const ordersPage = parseOrdersPage(ordersRes, orderLimit, currency);
  const subsData = buildSubscriptionsWithRecentBoxes([subRes, boxRes], currency);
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
    hasPricedBags: parseHasPricedBags(pricedBagsRes),
  };
}

export async function loadPrices(
  db: D1Database,
  userId: number,
  currency: string = DEFAULT_CURRENCY,
  options?: { seller?: string | null },
): Promise<PricesData> {
  const { statement: ordersStmt, limit } = ordersPageStatement(db, userId, {
    limit: PRICES_ORDER_LIMIT,
    seller: options?.seller,
  });
  const [subStmt, boxStmt] = subscriptionsWithRecentBoxesStatements(db, userId, PRICES_RECENT_BOXES);
  const [ordersRes, subRes, boxRes, sellersRes, pricedBagsRes] = await db.batch([
    ordersStmt,
    subStmt,
    boxStmt,
    sellerNamesStatement(db, userId),
    hasPricedBagsStatement(db, userId),
  ]);
  return buildPricesData([ordersRes, subRes, boxRes, sellersRes, pricedBagsRes], limit, currency);
}

export async function loadPricesPage(
  db: D1Database,
  userId: number,
  options?: { seller?: string | null },
): Promise<{ settings: Settings; rest: RestConfig; data: PricesData }> {
  const { statement: ordersStmt, limit } = ordersPageStatement(db, userId, {
    limit: PRICES_ORDER_LIMIT,
    seller: options?.seller,
  });
  const [subStmt, boxStmt] = subscriptionsWithRecentBoxesStatements(db, userId, PRICES_RECENT_BOXES);
  const [settingsRes, ordersRes, subRes, boxRes, sellersRes, pricedBagsRes] = await db.batch([
    settingsQuery(db, userId),
    ordersStmt,
    subStmt,
    boxStmt,
    sellerNamesStatement(db, userId),
    hasPricedBagsStatement(db, userId),
  ]);
  const { settings, rest } = parseSettingsAndRest(settingsRes.results as unknown as { key: string; value: string }[]);
  const data = settings.price_tracking
    ? buildPricesData([ordersRes, subRes, boxRes, sellersRes, pricedBagsRes], limit, settings.currency)
    : emptyPrices();
  return { settings, rest, data };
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
