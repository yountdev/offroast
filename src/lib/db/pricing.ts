import { bagTitle } from "../../shared/bag-title";
import { addDays } from "../../shared/dates";
import { DEFAULT_CURRENCY, formatOrderSummary, isCurrencyCode, splitOrder, type BagCost } from "../../shared/cost";
import type {
  OrderChoice,
  OrderCreate,
  OrdersCursor,
  OrderUpdate,
  SubscriptionFields,
  SubscriptionUpdate,
} from "../../shared/schemas";
import { conflict, notFound } from "./errors";

interface OrderRow {
  id: number;
  seller: string | null;
  subscription_id: number | null;
  bags_per_box: number | null;
  subscription_name: string | null;
  ordered_on: string;
  items_cents: number | null;
  shipping_cents: number;
  tax_cents: number;
  discount_cents: number;
  total_cents: number;
  note: string | null;
}

interface OrderBag {
  id: number;
  name: string;
  amount_g: number;
  roast_date: string | null;
  item_cents: number | null;
  order_id: number;
  roaster_id: number | null;
  roaster: string | null;
}

export type PricedBag = OrderBag & BagCost;

const monthYear = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const longMonthYear = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dayMonthYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const shortMonth = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const utc = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);

export const subscriptionTitle = (seller: string, name: string | null) => (name ? `${seller} ${name}` : seller);
const isBox = (o: OrderRow) => o.subscription_id !== null;
const expectedBags = (o: OrderRow, added: number) => Math.max(added, o.bags_per_box ?? 0);

function orderLabel(o: OrderRow, long = false) {
  if (isBox(o)) {
    const seller = subscriptionTitle(o.seller ?? "Subscription", o.subscription_name);
    return `${/box$/i.test(seller) ? seller : `${seller} box`}, ${(long ? longMonthYear : monthYear).format(utc(o.ordered_on))}`;
  }
  if (!o.seller) return `Order, ${dayMonthYear.format(utc(o.ordered_on))}`;
  return long ? `${o.seller} order` : `${o.seller} order, ${dayMonthYear.format(utc(o.ordered_on))}`;
}

function orderSummary(o: OrderRow, added: number, currency: string = DEFAULT_CURRENCY) {
  return formatOrderSummary(added, expectedBags(o, added), o.total_cents, o.shipping_cents, currency);
}

const ORDER_SELECT = `SELECT o.id, s.name AS seller, o.subscription_id, sub.bags_per_box, sub.name AS subscription_name, o.ordered_on, o.items_cents, o.shipping_cents,
                             o.tax_cents, o.discount_cents, o.total_cents, o.note
                        FROM orders o
                        LEFT JOIN sellers s ON s.id = o.seller_id
                        LEFT JOIN subscriptions sub ON sub.id = o.subscription_id`;

const ORDER_SUMMARY_SELECT = `SELECT o.id, s.name AS seller, o.subscription_id, sub.bags_per_box, sub.name AS subscription_name, o.ordered_on, o.items_cents, o.shipping_cents,
                                     o.tax_cents, o.discount_cents, o.total_cents, o.note,
                                     (SELECT COUNT(*) FROM bags b WHERE b.user_id = o.user_id AND b.order_id = o.id) AS bag_count
                                FROM orders o
                                LEFT JOIN sellers s ON s.id = o.seller_id
                                LEFT JOIN subscriptions sub ON sub.id = o.subscription_id`;

type OrderSummaryRow = OrderRow & { bag_count: number };

type RawOrderBag = OrderBag & {
  origin: string | null;
  region: string | null;
  producer: string | null;
  farm: string | null;
};

interface BagTagRow {
  bag_id: number;
  kind: string;
  name: string;
}

interface BagTitleRow {
  id: number;
  name: string;
  roaster: string | null;
  origin: string | null;
  region: string | null;
  producer: string | null;
  farm: string | null;
}

function resolveBagTitle(bag: BagTitleRow, tagsByBag: Map<number, BagTagRow[]>, coffeeNameEnabled: boolean): string {
  const bagTags = tagsByBag.get(bag.id) ?? [];
  return bagTitle(
    {
      name: bag.name,
      roaster: bag.roaster,
      origin: bag.origin,
      region: bag.region,
      producer: bag.producer,
      farm: bag.farm,
      processing: bagTags.filter((t) => t.kind === "processing").map((t) => t.name),
      varietals: bagTags.filter((t) => t.kind === "varietal").map((t) => t.name),
    },
    coffeeNameEnabled,
  );
}

const SELLER_ID_SUBQUERY = "(SELECT id FROM sellers WHERE user_id = ? AND name = ?)";

function prepareSellerUpsert(
  db: D1Database,
  userId: number,
  seller: string,
): { statement: D1PreparedStatement; idSql: string; params: [number, string] } {
  return {
    statement: db
      .prepare("INSERT INTO sellers (user_id, name) VALUES (?, ?) ON CONFLICT (user_id, name) DO NOTHING")
      .bind(userId, seller),
    idSql: SELLER_ID_SUBQUERY,
    params: [userId, seller],
  };
}

function toOrderListItem(o: OrderSummaryRow, currency: string = DEFAULT_CURRENCY) {
  const added = Number(o.bag_count);
  const expected = expectedBags(o, added);
  return {
    id: o.id,
    seller: o.seller,
    label: orderLabel(o),
    summary: orderSummary(o, added, currency),
    box: isBox(o),
    subscription_id: o.subscription_id,
    ordered_on: o.ordered_on,
    bags: added,
    expected,
    total_cents: o.total_cents,
    shipping_cents: o.shipping_cents,
    open: added < expected,
  };
}

function resolveOrderBags(rawBags: RawOrderBag[], tagRows: BagTagRow[], coffeeNameEnabled: boolean): OrderBag[] {
  const tagsByBag = Map.groupBy(tagRows, (t) => t.bag_id);
  return rawBags.map((b) => ({
    id: b.id,
    name: resolveBagTitle(b, tagsByBag, coffeeNameEnabled),
    amount_g: b.amount_g,
    roast_date: b.roast_date ?? null,
    item_cents: b.item_cents,
    order_id: b.order_id,
    roaster_id: b.roaster_id ?? null,
    roaster: b.roaster,
  }));
}

function priceOrderBags(order: OrderRow, bags: OrderBag[]): PricedBag[] {
  const costs = splitOrder(order.total_cents, bags, expectedBags(order, bags.length));
  return bags.map((b, i) => ({ ...b, ...costs[i] }));
}

/** Existence pre-check required before linking a bag to an existing order or subscription. */
export function prepareOrderCheck(
  db: D1Database,
  userId: number,
  choice: OrderChoice | undefined,
): { statement: D1PreparedStatement; missingLabel: "Order" | "Subscription" } | null {
  if (!choice || choice.kind === "none") return null;
  if (choice.kind === "existing") {
    return {
      statement: db.prepare("SELECT id FROM orders WHERE user_id = ? AND id = ?").bind(userId, choice.id),
      missingLabel: "Order",
    };
  }
  if (choice.subscription_id !== null) {
    return {
      statement: db
        .prepare("SELECT id FROM subscriptions WHERE user_id = ? AND id = ?")
        .bind(userId, choice.subscription_id),
      missingLabel: "Subscription",
    };
  }
  return null;
}

/** Statements that set up the order a bag is joining, and the SQL for its id in the bag's own statement. */
export function buildOrderStatements(
  db: D1Database,
  userId: number,
  choice: OrderChoice | undefined,
): { statements: D1PreparedStatement[]; idSql: string; params: unknown[] } | null {
  if (!choice) return null;
  if (choice.kind === "none") return { statements: [], idSql: "?", params: [null] };
  if (choice.kind === "existing") return { statements: [], idSql: "?", params: [choice.id] };
  const statements: D1PreparedStatement[] = [];
  let sellerSql = "NULL";
  const sellerParams: unknown[] = [];
  if (choice.subscription_id !== null) {
    sellerSql = "(SELECT seller_id FROM subscriptions WHERE user_id = ? AND id = ?)";
    sellerParams.push(userId, choice.subscription_id);
  } else if (choice.seller) {
    const seller = prepareSellerUpsert(db, userId, choice.seller);
    statements.push(seller.statement);
    sellerSql = seller.idSql;
    sellerParams.push(...seller.params);
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, shipping_cents, tax_cents, discount_cents, total_cents)
         VALUES (?, ${sellerSql}, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        userId,
        ...sellerParams,
        choice.subscription_id,
        choice.ordered_on,
        choice.shipping_cents,
        choice.tax_cents,
        choice.discount_cents,
        choice.total_cents,
      ),
  );
  return { statements, idSql: "(SELECT max(id) FROM orders)", params: [] };
}

/** Statements that set up the order a bag is joining, and the SQL for its id in the bag's own statement. */
export async function prepareOrder(
  db: D1Database,
  userId: number,
  choice: OrderChoice | undefined,
): Promise<{ statements: D1PreparedStatement[]; idSql: string; params: unknown[] } | null> {
  const check = prepareOrderCheck(db, userId, choice);
  if (check) {
    const found = await check.statement.first();
    if (!found) throw notFound(check.missingLabel);
  }
  return buildOrderStatements(db, userId, choice);
}

export async function bagPrice(
  db: D1Database,
  userId: number,
  bagId: number,
  knownOrderId?: number | null,
  currency: string = DEFAULT_CURRENCY,
) {
  if (knownOrderId === null) return null;
  const [orders, siblings] = await db.batch(
    knownOrderId !== undefined
      ? [
          db.prepare(`${ORDER_SELECT} WHERE o.user_id = ? AND o.id = ?`).bind(userId, knownOrderId),
          db
            .prepare("SELECT id, amount_g, item_cents FROM bags WHERE user_id = ? AND order_id = ? ORDER BY id")
            .bind(userId, knownOrderId),
        ]
      : [
          db
            .prepare(
              `SELECT o.id, s.name AS seller, o.subscription_id, sub.bags_per_box, sub.name AS subscription_name, o.ordered_on, o.items_cents, o.shipping_cents,
                      o.tax_cents, o.discount_cents, o.total_cents, o.note
                 FROM bags target
                 JOIN orders o ON o.user_id = target.user_id AND o.id = target.order_id
                 LEFT JOIN sellers s ON s.id = o.seller_id
                 LEFT JOIN subscriptions sub ON sub.id = o.subscription_id
                WHERE target.user_id = ? AND target.id = ?`,
            )
            .bind(userId, bagId),
          db
            .prepare(
              `SELECT b.id, b.amount_g, b.item_cents
                 FROM bags target
                 JOIN bags b ON b.user_id = target.user_id AND b.order_id = target.order_id
                WHERE target.user_id = ? AND target.id = ? AND target.order_id IS NOT NULL
                ORDER BY b.id`,
            )
            .bind(userId, bagId),
        ],
  );
  const order = orders.results[0] as unknown as OrderRow | undefined;
  const bags = siblings.results as unknown as { id: number; amount_g: number; item_cents: number | null }[];
  if (!order) return null;
  const idx = bags.findIndex((b) => b.id === bagId);
  if (idx === -1) return null;
  const costs = splitOrder(order.total_cents, bags, expectedBags(order, bags.length));
  const bag = bags[idx];
  const cost = costs[idx];
  return {
    cost_cents: cost.cost_cents,
    per100_cents: cost.cost_per_100g_cents,
    item_cents: bag.item_cents,
    order: { id: order.id, label: orderLabel(order), summary: orderSummary(order, bags.length, currency) },
  };
}

export function orderDetailStatements(
  db: D1Database,
  userId: number,
  id: number,
): [D1PreparedStatement, D1PreparedStatement, D1PreparedStatement] {
  return [
    db.prepare(`${ORDER_SELECT} WHERE o.user_id = ? AND o.id = ?`).bind(userId, id),
    db
      .prepare(
        `SELECT b.id, b.name, b.amount_g, b.roast_date, b.item_cents, b.order_id, b.region, b.producer, b.farm,
                b.roaster_id, r.name AS roaster, o.name AS origin
           FROM bags b
           LEFT JOIN roasters r ON r.id = b.roaster_id
           LEFT JOIN origins o ON o.id = b.origin_id
          WHERE b.user_id = ? AND b.order_id = ?
          ORDER BY b.id`,
      )
      .bind(userId, id),
    db
      .prepare(
        `SELECT bt.bag_id, t.kind, t.name
           FROM bags b
           CROSS JOIN bag_tags bt ON bt.bag_id = b.id
           CROSS JOIN tags t ON t.id = bt.tag_id AND t.user_id = b.user_id AND t.kind IN ('processing', 'varietal')
          WHERE b.user_id = ? AND b.order_id = ?
          ORDER BY t.name COLLATE NOCASE`,
      )
      .bind(userId, id),
  ];
}

export function buildOrderView(orders: D1Result, bagRows: D1Result, tagRows: D1Result, coffeeNameEnabled: boolean) {
  const order = orders.results[0] as unknown as OrderRow | undefined;
  if (!order) return null;
  const bags = priceOrderBags(
    order,
    resolveOrderBags(
      bagRows.results as unknown as RawOrderBag[],
      tagRows.results as unknown as BagTagRow[],
      coffeeNameEnabled,
    ),
  );
  const expected = expectedBags(order, bags.length);
  const added = bags.reduce((a, b) => a + b.cost_cents, 0);
  const lines: { label: string; cents: number; muted?: boolean }[] = [];
  const base = order.items_cents ?? order.total_cents - order.shipping_cents - order.tax_cents + order.discount_cents;
  lines.push({ label: order.items_cents === null ? (isBox(order) ? "Box" : "Coffee") : "Items", cents: base });
  if (order.shipping_cents) lines.push({ label: "Shipping", cents: order.shipping_cents });
  if (order.tax_cents) lines.push({ label: "Tax", cents: order.tax_cents });
  if (order.discount_cents) lines.push({ label: "Discount", cents: -order.discount_cents });
  const other = order.total_cents - (base + order.shipping_cents + order.tax_cents - order.discount_cents);
  if (other) lines.push({ label: "Other (fees, rounding)", cents: other, muted: true });
  return {
    id: order.id,
    title: orderLabel(order, true),
    seller: order.seller,
    box: isBox(order),
    ordered_on: order.ordered_on,
    note: order.note,
    items_cents: order.items_cents,
    shipping_cents: order.shipping_cents,
    tax_cents: order.tax_cents,
    discount_cents: order.discount_cents,
    total_cents: order.total_cents,
    split: bags.length > 0 && bags.every((b) => b.item_cents !== null) ? ("item price" as const) : ("weight" as const),
    bags,
    expected,
    missing: expected - bags.length,
    missing_cents: order.total_cents - added,
    lines,
  };
}

export async function getOrder(db: D1Database, userId: number, id: number) {
  const [orders, bagRows, tagRows, setting] = await db.batch([
    ...orderDetailStatements(db, userId, id),
    db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'coffee_name_enabled'").bind(userId),
  ]);
  const coffeeNameEnabled = ((setting.results[0] as { value?: string } | undefined)?.value ?? "1") === "1";
  return buildOrderView(orders, bagRows, tagRows, coffeeNameEnabled);
}
export type OrderView = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

function currencySettingStatement(db: D1Database, userId: number): D1PreparedStatement {
  return db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'currency'").bind(userId);
}

function parseCurrencySetting(result: D1Result): string {
  const value = (result.results[0] as { value?: string } | undefined)?.value;
  return value && isCurrencyCode(value) ? value : DEFAULT_CURRENCY;
}

export async function listOrders(db: D1Database, userId: number, currency?: string) {
  const statement = db
    .prepare(`${ORDER_SUMMARY_SELECT} WHERE o.user_id = ? ORDER BY o.ordered_on DESC, o.id DESC`)
    .bind(userId);
  if (currency !== undefined) {
    const { results } = await statement.all<OrderSummaryRow>();
    return results.map((o) => toOrderListItem(o, currency));
  }
  const [orderRows, setting] = await db.batch([statement, currencySettingStatement(db, userId)]);
  const resolvedCurrency = parseCurrencySetting(setting);
  return (orderRows.results as unknown as OrderSummaryRow[]).map((o) => toOrderListItem(o, resolvedCurrency));
}
export type OrderListItem = Awaited<ReturnType<typeof listOrders>>[number];

interface OrdersPageOptions {
  limit?: number;
  cursor?: OrdersCursor | null;
  seller?: string | null;
  query?: string | null;
}

function matchesOrderQuery(item: OrderListItem, lowerQuery: string): boolean {
  const haystack = `${item.label} ${item.summary} ${item.ordered_on} ${item.seller ?? ""}`.toLowerCase();
  return haystack.includes(lowerQuery);
}

export function ordersPageStatement(
  db: D1Database,
  userId: number,
  options: OrdersPageOptions = {},
): { statement: D1PreparedStatement; limit: number; query: string | null } {
  const limit = Math.max(1, Math.min(100, options.limit ?? 12));
  const cursor = options.cursor ?? null;
  const seller = options.seller?.trim() || null;
  const query = options.query?.trim() || null;
  const where = ["o.user_id = ?"];
  const params: unknown[] = [userId];
  if (seller) {
    where.push(`o.seller_id IS NOT NULL AND o.seller_id = ${SELLER_ID_SUBQUERY}`);
    params.push(userId, seller);
  }
  if (cursor) {
    where.push("(o.ordered_on, o.id) < (?, ?)");
    params.push(cursor.ordered_on, cursor.id);
  }
  let sql = `${ORDER_SUMMARY_SELECT} WHERE ${where.join(" AND ")} ORDER BY o.ordered_on DESC, o.id DESC`;
  if (!query) {
    sql += " LIMIT ?";
    params.push(limit + 1);
  }
  return { statement: db.prepare(sql).bind(...params), limit, query };
}

export function parseOrdersPage(
  result: D1Result,
  limit: number,
  currency: string = DEFAULT_CURRENCY,
  query?: string | null,
) {
  const results = result.results as unknown as OrderSummaryRow[];
  const q = query?.trim().toLowerCase() ?? "";
  let orders: OrderListItem[];
  let hasMore: boolean;
  if (q) {
    const matched: OrderListItem[] = [];
    for (const row of results) {
      const item = toOrderListItem(row, currency);
      if (matchesOrderQuery(item, q)) {
        matched.push(item);
        if (matched.length > limit) break;
      }
    }
    hasMore = matched.length > limit;
    orders = hasMore ? matched.slice(0, limit) : matched;
  } else {
    hasMore = results.length > limit;
    const pageRows = hasMore ? results.slice(0, limit) : results;
    orders = pageRows.map((o) => toOrderListItem(o, currency));
  }
  const last = orders.at(-1);
  const nextCursor: OrdersCursor | null = hasMore && last ? { ordered_on: last.ordered_on, id: last.id } : null;
  return { orders, hasMore, nextCursor };
}

export async function listOrdersPage(
  db: D1Database,
  userId: number,
  options: OrdersPageOptions = {},
  currency?: string,
) {
  const { statement, limit, query } = ordersPageStatement(db, userId, options);
  if (currency !== undefined) return parseOrdersPage(await statement.all(), limit, currency, query);
  const [pageRows, setting] = await db.batch([statement, currencySettingStatement(db, userId)]);
  return parseOrdersPage(pageRows, limit, parseCurrencySetting(setting), query);
}

export async function createOrder(db: D1Database, userId: number, input: OrderCreate) {
  const statements: D1PreparedStatement[] = [];
  let sellerSql = "NULL";
  const sellerParams: unknown[] = [];
  if (input.seller) {
    const seller = prepareSellerUpsert(db, userId, input.seller);
    statements.push(seller.statement);
    sellerSql = seller.idSql;
    sellerParams.push(...seller.params);
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO orders (user_id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note)
         VALUES (?, ${sellerSql}, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        userId,
        ...sellerParams,
        input.ordered_on,
        input.items_cents ?? null,
        input.shipping_cents,
        input.tax_cents,
        input.discount_cents,
        input.total_cents,
        input.note ?? null,
      ),
  );
  const results = await db.batch(statements);
  return { id: results.at(-1)!.meta.last_row_id };
}

export function unlinkedBagsStatements(db: D1Database, userId: number): [D1PreparedStatement, D1PreparedStatement] {
  return [
    db
      .prepare(
        `SELECT b.id, b.name, b.amount_g, b.roast_date, b.region, b.producer, b.farm,
                r.name AS roaster, o.name AS origin
           FROM bags b
           LEFT JOIN roasters r ON r.id = b.roaster_id
           LEFT JOIN origins o ON o.id = b.origin_id
          WHERE b.user_id = ? AND b.order_id IS NULL
          ORDER BY COALESCE(b.roast_date, substr(b.created_at, 1, 10)) DESC, b.id DESC`,
      )
      .bind(userId),
    db
      .prepare(
        `SELECT bt.bag_id, t.kind, t.name
           FROM bags b
           CROSS JOIN bag_tags bt ON bt.bag_id = b.id
           CROSS JOIN tags t ON t.id = bt.tag_id AND t.user_id = b.user_id AND t.kind IN ('processing', 'varietal')
          WHERE b.user_id = ? AND b.order_id IS NULL
          ORDER BY t.name COLLATE NOCASE`,
      )
      .bind(userId),
  ];
}

export function buildUnlinkedBags(bagRows: D1Result, tagRows: D1Result, coffeeNameEnabled: boolean) {
  const tagsByBag = Map.groupBy(tagRows.results as unknown as BagTagRow[], (t) => t.bag_id);
  return (bagRows.results as unknown as Array<BagTitleRow & { amount_g: number; roast_date: string | null }>).map(
    (b) => ({
      id: b.id,
      name: resolveBagTitle(b, tagsByBag, coffeeNameEnabled),
      roaster: b.roaster,
      amount_g: b.amount_g,
      roast_date: b.roast_date,
    }),
  );
}

export async function listUnlinkedBags(db: D1Database, userId: number) {
  const [bagRows, tagRows, setting] = await db.batch([
    ...unlinkedBagsStatements(db, userId),
    db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'coffee_name_enabled'").bind(userId),
  ]);
  const coffeeNameEnabled = ((setting.results[0] as { value?: string } | undefined)?.value ?? "1") === "1";
  return buildUnlinkedBags(bagRows, tagRows, coffeeNameEnabled);
}
export type UnlinkedBag = Awaited<ReturnType<typeof listUnlinkedBags>>[number];

export async function updateOrder(db: D1Database, userId: number, patch: OrderUpdate) {
  const found = await db.prepare("SELECT id FROM orders WHERE user_id = ? AND id = ?").bind(userId, patch.id).first();
  if (!found) throw notFound("Order");
  const sets: string[] = [];
  const params: unknown[] = [];
  const statements: D1PreparedStatement[] = [];
  if (patch.seller !== undefined) {
    if (patch.seller) {
      const seller = prepareSellerUpsert(db, userId, patch.seller);
      statements.push(seller.statement);
      sets.push(`seller_id = ${seller.idSql}`);
      params.push(...seller.params);
    } else sets.push("seller_id = NULL");
  }
  for (const key of [
    "ordered_on",
    "items_cents",
    "shipping_cents",
    "tax_cents",
    "discount_cents",
    "total_cents",
    "note",
  ] as const) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(patch[key]);
    }
  }
  if (!sets.length) return;
  statements.push(
    db.prepare(`UPDATE orders SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`).bind(...params, userId, patch.id),
  );
  await db.batch(statements);
}

export async function deleteOrder(db: D1Database, userId: number, id: number) {
  const [, , deleted] = await db.batch([
    db.prepare("UPDATE bags SET order_id = NULL WHERE user_id = ? AND order_id = ?").bind(userId, id),
    // A later order can get this id, and a restored bag must not join it.
    db
      .prepare(
        "UPDATE deleted_bags SET bag = json_remove(bag, '$.order_id') WHERE user_id = ? AND bag ->> 'order_id' = ?",
      )
      .bind(userId, id),
    db.prepare("DELETE FROM orders WHERE user_id = ? AND id = ?").bind(userId, id),
  ]);
  if (deleted.meta.changes === 0) throw notFound("Order");
}

const SUBSCRIPTION_LIST_SQL = `SELECT sub.id, s.name AS seller, sub.name, sub.bags_per_box, sub.price_cents, sub.shipping_cents, sub.tax_cents, sub.active, sub.ended
  FROM subscriptions sub JOIN sellers s ON s.id = sub.seller_id
 WHERE sub.user_id = ?
 ORDER BY sub.active DESC, s.name COLLATE NOCASE, sub.name COLLATE NOCASE`;

interface SubscriptionRow {
  id: number;
  seller: string;
  name: string | null;
  bags_per_box: number;
  price_cents: number;
  shipping_cents: number;
  tax_cents: number;
  active: number;
  ended: number;
}

function hydrateSubscriptionRow(sub: SubscriptionRow) {
  return {
    ...sub,
    active: sub.active === 1,
    ended: sub.ended === 1,
    box_cents: sub.price_cents + sub.shipping_cents + sub.tax_cents,
  };
}

export async function listSubscriptions(db: D1Database, userId: number, currency?: string) {
  const statements: D1PreparedStatement[] = [
    db.prepare(SUBSCRIPTION_LIST_SQL).bind(userId),
    db
      .prepare(
        `${ORDER_SUMMARY_SELECT} WHERE o.user_id = ? AND o.subscription_id IS NOT NULL ORDER BY o.subscription_id, o.ordered_on DESC, o.id DESC`,
      )
      .bind(userId),
  ];
  if (currency === undefined) statements.push(currencySettingStatement(db, userId));
  const [subRows, boxRows, setting] = await db.batch(statements);
  const resolvedCurrency = currency ?? parseCurrencySetting(setting);
  const boxes = (boxRows.results as unknown as OrderSummaryRow[]).map((o) => toOrderListItem(o, resolvedCurrency));
  const boxesBySubscription = Map.groupBy(boxes, (o) => o.subscription_id);
  return (subRows.results as unknown as SubscriptionRow[]).map((sub) => ({
    ...hydrateSubscriptionRow(sub),
    boxes: boxesBySubscription.get(sub.id) ?? [],
  }));
}
export type SubscriptionView = Awaited<ReturnType<typeof listSubscriptions>>[number];

export function subscriptionsWithRecentBoxesStatements(
  db: D1Database,
  userId: number,
  maxBoxes = 6,
): [D1PreparedStatement, D1PreparedStatement] {
  return [
    db.prepare(SUBSCRIPTION_LIST_SQL).bind(userId),
    db
      .prepare(
        `WITH ranked AS (
           SELECT o.id,
                  ROW_NUMBER() OVER (PARTITION BY o.subscription_id ORDER BY o.ordered_on DESC, o.id DESC) AS rn
             FROM orders o
            WHERE o.user_id = ? AND o.subscription_id IS NOT NULL
         )
         SELECT o.id, s.name AS seller, o.subscription_id, sub.bags_per_box, sub.name AS subscription_name,
                o.ordered_on, o.items_cents, o.shipping_cents, o.tax_cents, o.discount_cents, o.total_cents, o.note,
                (SELECT COUNT(*) FROM bags b WHERE b.user_id = o.user_id AND b.order_id = o.id) AS bag_count
           FROM ranked r
           JOIN orders o ON o.id = r.id
           JOIN subscriptions sub ON sub.id = o.subscription_id AND sub.user_id = o.user_id
           LEFT JOIN sellers s ON s.id = o.seller_id
          WHERE r.rn <= ?
          ORDER BY o.ordered_on DESC, o.id DESC`,
      )
      .bind(userId, maxBoxes),
  ];
}

export function buildSubscriptionsWithRecentBoxes(
  [subRes, boxRes]: [D1Result, D1Result],
  currency: string = DEFAULT_CURRENCY,
) {
  const subs = subRes.results as unknown as SubscriptionRow[];
  const boxes = (boxRes.results as unknown as OrderSummaryRow[]).map((o) => toOrderListItem(o, currency));
  const boxIdsBySub = new Map<number, number[]>();
  for (const box of boxes) {
    if (box.subscription_id === null) continue;
    const list = boxIdsBySub.get(box.subscription_id) ?? [];
    list.push(box.id);
    boxIdsBySub.set(box.subscription_id, list);
  }
  const subscriptions = subs.map((sub) => ({
    ...hydrateSubscriptionRow(sub),
    boxIds: boxIdsBySub.get(sub.id) ?? [],
  }));
  return { subscriptions, boxes };
}

export async function listSubscriptionsWithRecentBoxes(db: D1Database, userId: number, maxBoxes = 6) {
  const results = (await db.batch(subscriptionsWithRecentBoxesStatements(db, userId, maxBoxes))) as [
    D1Result,
    D1Result,
  ];
  return buildSubscriptionsWithRecentBoxes(results);
}
export type CompactSubscriptionView = Awaited<
  ReturnType<typeof listSubscriptionsWithRecentBoxes>
>["subscriptions"][number];

export async function createSubscription(db: D1Database, userId: number, input: SubscriptionFields) {
  const seller = prepareSellerUpsert(db, userId, input.seller);
  const [, inserted] = await db.batch([
    seller.statement,
    db
      .prepare(
        `INSERT INTO subscriptions (user_id, seller_id, name, bags_per_box, price_cents, shipping_cents, tax_cents, active)
         VALUES (?, ${seller.idSql}, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        userId,
        ...seller.params,
        input.name ?? null,
        input.bags_per_box,
        input.price_cents,
        input.shipping_cents,
        input.tax_cents,
        input.active ? 1 : 0,
      ),
  ]);
  return { id: inserted.meta.last_row_id };
}

export async function updateSubscription(db: D1Database, userId: number, patch: SubscriptionUpdate) {
  const sets: string[] = [];
  const params: unknown[] = [];
  const statements: D1PreparedStatement[] = [];
  if (patch.seller !== undefined) {
    const seller = prepareSellerUpsert(db, userId, patch.seller);
    statements.push(seller.statement);
    sets.push(`seller_id = ${seller.idSql}`);
    params.push(...seller.params);
  }
  for (const key of ["name", "bags_per_box", "price_cents", "shipping_cents", "tax_cents"] as const) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(patch[key]);
    }
  }
  // Ending stops new boxes; resuming brings an ended subscription back.
  const ended = patch.ended ?? (patch.active ? false : undefined);
  const active = patch.ended ? false : patch.active;
  if (ended !== undefined) {
    sets.push("ended = ?");
    params.push(ended ? 1 : 0);
  }
  if (active !== undefined) {
    sets.push("active = ?");
    params.push(active ? 1 : 0);
  }
  if (!sets.length) return;
  statements.push(
    db
      .prepare(`UPDATE subscriptions SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`)
      .bind(...params, userId, patch.id),
  );
  const results = await db.batch(statements);
  if (results.at(-1)!.meta.changes === 0) throw notFound("Subscription");
}

export async function deleteSubscription(db: D1Database, userId: number, id: number) {
  const used = await db
    .prepare("SELECT count(*) AS n FROM orders WHERE user_id = ? AND subscription_id = ?")
    .bind(userId, id)
    .first<{ n: number }>();
  if (used?.n) throw conflict("This subscription has boxes. End it instead, so its boxes keep their history.");
  const res = await db.prepare("DELETE FROM subscriptions WHERE user_id = ? AND id = ?").bind(userId, id).run();
  if (res.meta.changes === 0) throw notFound("Subscription");
}

/** What the bag form's Order field offers. */
export async function orderChoices(
  db: D1Database,
  userId: number,
  today: string,
  current: number | null = null,
  currency?: string,
) {
  const since = addDays(today, -60);
  const ordersStatement =
    current === null
      ? db
          .prepare(
            `${ORDER_SUMMARY_SELECT} WHERE o.user_id = ? AND o.ordered_on >= ? ORDER BY o.ordered_on DESC, o.id DESC`,
          )
          .bind(userId, since)
      : db
          .prepare(
            `SELECT * FROM (
               ${ORDER_SUMMARY_SELECT} WHERE o.user_id = ? AND o.ordered_on >= ?
               UNION ALL
               ${ORDER_SUMMARY_SELECT} WHERE o.user_id = ? AND o.id = ? AND o.ordered_on < ?
             ) ORDER BY ordered_on DESC, id DESC`,
          )
          .bind(userId, since, userId, current, since);
  const statements: D1PreparedStatement[] = [
    ordersStatement,
    db
      .prepare(
        `SELECT sub.id, s.name AS seller, sub.name, sub.bags_per_box, sub.price_cents, sub.shipping_cents, sub.tax_cents
           FROM subscriptions sub JOIN sellers s ON s.id = sub.seller_id
          WHERE sub.user_id = ? AND sub.active = 1
          ORDER BY s.name COLLATE NOCASE, sub.name COLLATE NOCASE`,
      )
      .bind(userId),
    db.prepare("SELECT name FROM sellers WHERE user_id = ? ORDER BY name COLLATE NOCASE").bind(userId),
  ];
  if (currency === undefined) statements.push(currencySettingStatement(db, userId));
  const [orderRows, subRows, sellerRows, setting] = await db.batch(statements);
  const resolvedCurrency = currency ?? parseCurrencySetting(setting);
  const orders = (orderRows.results as unknown as OrderSummaryRow[]).map((o) => toOrderListItem(o, resolvedCurrency));
  const recent = orders
    .filter((o) => o.id === current || (o.ordered_on >= since && (o.open || !o.box)))
    .sort((a, b) => Number(b.open) - Number(a.open) || b.ordered_on.localeCompare(a.ordered_on));
  const thisMonth = today.slice(0, 7);
  const openThisMonth = new Set(
    orders
      .filter((o) => o.subscription_id !== null && o.open && o.ordered_on.slice(0, 7) === thisMonth)
      .map((o) => o.subscription_id),
  );
  const subscriptions = subRows.results as unknown as {
    id: number;
    seller: string;
    name: string | null;
    bags_per_box: number;
    price_cents: number;
    shipping_cents: number;
    tax_cents: number;
  }[];
  return {
    orders: recent.map(({ id, label, summary, open }) => ({ id, label, summary, open })),
    // A subscription whose box for this month is already open is offered through that box instead, so it isn't started twice.
    subscriptions: subscriptions
      .filter((s) => !openThisMonth.has(s.id))
      .map((s) => ({
        id: s.id,
        seller: s.seller,
        name: s.name,
        bags_per_box: s.bags_per_box,
        box_cents: s.price_cents + s.shipping_cents + s.tax_cents,
        shipping_cents: s.shipping_cents,
        tax_cents: s.tax_cents,
      })),
    sellers: (sellerRows.results as unknown as { name: string }[]).map((s) => s.name),
  };
}
export type OrderChoices = Awaited<ReturnType<typeof orderChoices>>;

const per100 = (cents: number, grams: number) => (grams > 0 ? Math.round((cents * 100) / grams) : 0);

const FOUR_DIGIT_YEAR = /^\d{4}$/;

export function orderYearsStatement(db: D1Database, userId: number): D1PreparedStatement {
  return db
    .prepare(
      `WITH RECURSIVE years(ordered_on) AS (
         SELECT MAX(ordered_on)
           FROM orders
          WHERE user_id = ?1
         UNION ALL
         SELECT (
           SELECT MAX(ordered_on)
             FROM orders
            WHERE user_id = ?1 AND ordered_on < substr(years.ordered_on, 1, 4) || '-01-01'
         )
           FROM years
          WHERE years.ordered_on IS NOT NULL
       )
       SELECT substr(ordered_on, 1, 4) AS year FROM years WHERE ordered_on IS NOT NULL`,
    )
    .bind(userId);
}

export function parseOrderYears(result: D1Result): string[] {
  const rows = result.results as unknown as { year?: unknown }[];
  return [
    ...new Set(rows.map((r) => (typeof r.year === "string" ? r.year : "")).filter((y) => FOUR_DIGIT_YEAR.test(y))),
  ].sort((a, b) => b.localeCompare(a));
}

export function spendStatements(
  db: D1Database,
  userId: number,
  year: string,
): [D1PreparedStatement, D1PreparedStatement, D1PreparedStatement] {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  return [
    db
      .prepare(
        `${ORDER_SELECT} WHERE o.user_id = ? AND o.ordered_on >= ? AND o.ordered_on <= ? ORDER BY o.ordered_on DESC, o.id DESC`,
      )
      .bind(userId, yearStart, yearEnd),
    db
      .prepare(
        `SELECT b.id, b.name, b.amount_g, b.roast_date, b.item_cents, b.order_id, b.region, b.producer, b.farm,
                b.roaster_id, r.name AS roaster, orig.name AS origin
           FROM orders ord
           CROSS JOIN bags b ON b.order_id = ord.id AND b.user_id = ord.user_id
           LEFT JOIN roasters r ON r.id = b.roaster_id
           LEFT JOIN origins orig ON orig.id = b.origin_id
          WHERE ord.user_id = ? AND ord.ordered_on >= ? AND ord.ordered_on <= ?
          ORDER BY b.id`,
      )
      .bind(userId, yearStart, yearEnd),
    db
      .prepare(
        `SELECT b.id AS bag_id, t.kind, t.name
           FROM orders ord
           CROSS JOIN bags b ON b.order_id = ord.id AND b.user_id = ord.user_id
           CROSS JOIN bag_tags bt ON bt.bag_id = b.id
           CROSS JOIN tags t ON t.id = bt.tag_id AND t.user_id = ord.user_id AND t.kind IN ('processing', 'varietal')
          WHERE ord.user_id = ? AND ord.ordered_on >= ? AND ord.ordered_on <= ?
          ORDER BY t.name COLLATE NOCASE`,
      )
      .bind(userId, yearStart, yearEnd),
  ];
}

export function buildSpend(
  [orderRows, bagRows, tagRows]: [D1Result, D1Result, D1Result],
  today: string,
  year: string,
  coffeeNameEnabled: boolean,
) {
  const inYear = orderRows.results as unknown as OrderRow[];
  const resolvedBags = resolveOrderBags(
    bagRows.results as unknown as RawOrderBag[],
    tagRows.results as unknown as BagTagRow[],
    coffeeNameEnabled,
  );
  const members = Map.groupBy(resolvedBags, (b) => b.order_id);

  const total = inYear.reduce((a, o) => a + o.total_cents, 0);
  const lastMonth = year === today.slice(0, 4) ? Number(today.slice(5, 7)) : 12;
  const monthTotals = new Array<number>(lastMonth).fill(0);
  for (const o of inYear) {
    const monthIndex = Number(o.ordered_on.slice(5, 7)) - 1;
    if (monthIndex >= 0 && monthIndex < lastMonth) monthTotals[monthIndex] += o.total_cents;
  }
  const months = Array.from({ length: lastMonth }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, "0")}`;
    return {
      key,
      label: shortMonth.format(utc(`${key}-01`)),
      cents: monthTotals[i],
    };
  });

  const sellers = new Map<string, number>();
  for (const o of inYear)
    sellers.set(o.seller ?? "No seller", (sellers.get(o.seller ?? "No seller") ?? 0) + o.total_cents);

  const priced = inYear.flatMap((o) =>
    priceOrderBags(o, members.get(o.id) ?? []).map((b) => ({ ...b, box: isBox(o) })),
  );
  const NO_ROASTER = "No roaster";
  const roasters = new Map<number | null, { name: string; cents: number; grams: number; bags: number }>();
  for (const b of priced) {
    const key = b.roaster ? b.roaster_id : null;
    const r = roasters.get(key) ?? { name: b.roaster ?? NO_ROASTER, cents: 0, grams: 0, bags: 0 };
    roasters.set(key, { name: r.name, cents: r.cents + b.cost_cents, grams: r.grams + b.amount_g, bags: r.bags + 1 });
  }
  const roasterSpend = [...roasters].map(([roaster_id, r]) => ({
    roaster_id,
    name: r.name,
    cents: r.cents,
    per100: per100(r.cents, r.grams),
    bags: r.bags,
  }));

  function kind(box: boolean) {
    const kindOrders = inYear.filter((o) => isBox(o) === box);
    const kindBags = priced.filter((b) => b.box === box);
    const spent = kindOrders.reduce((a, o) => a + o.total_cents, 0);
    const extras = kindOrders.reduce((a, o) => a + o.shipping_cents + o.tax_cents, 0);
    return {
      orders: kindOrders.length,
      spent,
      bags: kindBags.length,
      per100: per100(
        kindBags.reduce((a, b) => a + b.cost_cents, 0),
        kindBags.reduce((a, b) => a + b.amount_g, 0),
      ),
      extrasShare: spent ? extras / spent : 0,
    };
  }

  const byValue = priced
    .filter((b) => b.cost_per_100g_cents !== null && b.cost_cents > 0)
    .sort((a, b) => a.cost_per_100g_cents! - b.cost_per_100g_cents!);
  const extras = inYear.reduce((a, o) => a + o.shipping_cents + o.tax_cents, 0);

  return {
    year,
    total,
    orders: inYear.length,
    pricedBags: priced.length,
    per100: per100(
      priced.reduce((a, b) => a + b.cost_cents, 0),
      priced.reduce((a, b) => a + b.amount_g, 0),
    ),
    extrasShare: total ? extras / total : 0,
    months,
    sellers: [...sellers].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents),
    roasterSpend: roasterSpend.filter((r) => r.name !== NO_ROASTER).sort((a, b) => b.cents - a.cents),
    roasters: [...roasterSpend].sort((a, b) => b.per100 - a.per100),
    box: kind(true),
    oneOff: kind(false),
    best: byValue[0] ?? null,
    priciest: byValue.at(-1) ?? null,
  };
}

export async function loadSpend(db: D1Database, userId: number, today: string, year = today.slice(0, 4)) {
  const [orderRows, bagRows, tagRows, setting] = await db.batch([
    ...spendStatements(db, userId, year),
    db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'coffee_name_enabled'").bind(userId),
  ]);
  const coffeeNameEnabled = ((setting.results[0] as { value?: string } | undefined)?.value ?? "1") === "1";
  return buildSpend([orderRows, bagRows, tagRows], today, year, coffeeNameEnabled);
}
export type SpendView = Awaited<ReturnType<typeof loadSpend>>;

/** Spending for one year, and the years that have orders. Without a year: this one, else the latest with orders. */
export async function loadSpendYear(db: D1Database, userId: number, today: string, year?: string) {
  const current = today.slice(0, 4);
  const initial = year ?? current;
  const [yearsRes, orderRows, bagRows, tagRows, setting] = await db.batch([
    orderYearsStatement(db, userId),
    ...spendStatements(db, userId, initial),
    db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'coffee_name_enabled'").bind(userId),
  ]);
  const recorded = parseOrderYears(yearsRes);
  const selected = year ?? (recorded.includes(current) ? current : (recorded[0] ?? current));
  const years = recorded.length ? [...new Set([current, ...recorded])].sort((a, b) => b.localeCompare(a)) : [];
  const coffeeNameEnabled = ((setting.results[0] as { value?: string } | undefined)?.value ?? "1") === "1";
  const spendRows: [D1Result, D1Result, D1Result] =
    selected !== initial
      ? ((await db.batch(spendStatements(db, userId, selected))) as [D1Result, D1Result, D1Result])
      : [orderRows, bagRows, tagRows];
  return { years, spend: buildSpend(spendRows, today, selected, coffeeNameEnabled) };
}
