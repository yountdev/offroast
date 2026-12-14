// Read-only pricing preview for the demo (plans/07-pricing.md). Reads the demo-only tables from pricing.sql.
import { splitOrder, formatMoney, type BagCost } from "../shared/cost";

interface OrderRow {
  id: number;
  seller: string | null;
  subscription_id: number | null;
  bags_per_box: number | null;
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
  item_cents: number | null;
  order_id: number;
  roaster: string | null;
}

export type PricedBag = OrderBag & BagCost;

const monthYear = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const longMonthYear = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dayMonthYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const shortMonth = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const utc = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);

export const isBox = (o: OrderRow) => o.subscription_id !== null;
export const expectedBags = (o: OrderRow, added: number) => Math.max(added, o.bags_per_box ?? 0);

export function orderLabel(o: OrderRow, long = false) {
  const seller = o.seller ?? "Unknown seller";
  if (isBox(o)) return `${seller} box, ${(long ? longMonthYear : monthYear).format(utc(o.ordered_on))}`;
  return long ? `${seller} order` : `${seller} order, ${dayMonthYear.format(utc(o.ordered_on))}`;
}

export function orderSummary(o: OrderRow, added: number) {
  const expected = expectedBags(o, added);
  const count = expected > added ? `${added} of ${expected} bags added` : `${added} ${added === 1 ? "bag" : "bags"}`;
  const extra = o.shipping_cents > 0 ? ` incl. ${formatMoney(o.shipping_cents, { whole: true })} shipping` : "";
  return `${count}, ${formatMoney(o.total_cents, { whole: true })}${extra}`;
}

async function readAll(db: D1Database) {
  const [orders, bags] = await Promise.all([
    db
      .prepare(
        `SELECT o.id, s.name AS seller, o.subscription_id, sub.bags_per_box, o.ordered_on, o.items_cents, o.shipping_cents,
                o.tax_cents, o.discount_cents, o.total_cents, o.note
           FROM orders o
           LEFT JOIN sellers s ON s.id = o.seller_id
           LEFT JOIN subscriptions sub ON sub.id = o.subscription_id
          ORDER BY o.ordered_on DESC, o.id DESC`,
      )
      .all<OrderRow>(),
    db
      .prepare(
        `SELECT b.id, b.name, b.amount_g, b.item_cents, b.order_id, r.name AS roaster
           FROM bags b LEFT JOIN roasters r ON r.id = b.roaster_id
          WHERE b.order_id IS NOT NULL
          ORDER BY b.id`,
      )
      .all<OrderBag>(),
  ]);
  const byOrder = new Map<number, PricedBag[]>();
  for (const o of orders.results) {
    const members = bags.results.filter((b) => b.order_id === o.id);
    const costs = splitOrder(o.total_cents, members, expectedBags(o, members.length));
    byOrder.set(
      o.id,
      members.map((b, i) => ({ ...b, ...costs[i] })),
    );
  }
  return { orders: orders.results, byOrder };
}

export async function bagPrice(db: D1Database, bagId: number) {
  const row = await db.prepare("SELECT order_id FROM bags WHERE id = ?").bind(bagId).first<{ order_id: number | null }>();
  if (!row?.order_id) return null;
  const { orders, byOrder } = await readAll(db);
  const order = orders.find((o) => o.id === row.order_id);
  const bags = byOrder.get(row.order_id) ?? [];
  const bag = bags.find((b) => b.id === bagId);
  if (!order || !bag) return null;
  return {
    cost_cents: bag.cost_cents,
    per100_cents: bag.cost_per_100g_cents,
    order: { id: order.id, label: orderLabel(order), summary: orderSummary(order, bags.length) },
  };
}
export type BagPrice = NonNullable<Awaited<ReturnType<typeof bagPrice>>>;

export async function loadOrder(db: D1Database, id: number) {
  const { orders, byOrder } = await readAll(db);
  const order = orders.find((o) => o.id === id);
  if (!order) return null;
  const bags = byOrder.get(id) ?? [];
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
    total_cents: order.total_cents,
    split: bags.every((b) => b.item_cents !== null) && bags.length > 0 ? "item price" : "weight",
    bags,
    expected,
    missing: expected - bags.length,
    missing_cents: order.total_cents - added,
    lines,
  };
}
export type OrderView = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

export async function listSubscriptions(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT sub.id, s.name AS seller, sub.bags_per_box, sub.price_cents, sub.shipping_cents, sub.tax_cents, sub.active
         FROM subscriptions sub JOIN sellers s ON s.id = sub.seller_id
        ORDER BY s.name COLLATE NOCASE`,
    )
    .all<{
      id: number;
      seller: string;
      bags_per_box: number;
      price_cents: number;
      shipping_cents: number;
      tax_cents: number;
      active: number;
    }>();
  const { orders, byOrder } = await readAll(db);
  return results.map((sub) => ({
    ...sub,
    boxes: orders
      .filter((o) => o.subscription_id === sub.id)
      .map((o) => {
        const added = byOrder.get(o.id)?.length ?? 0;
        return { id: o.id, label: orderLabel(o), summary: orderSummary(o, added), open: added < expectedBags(o, added) };
      }),
  }));
}
export type SubscriptionView = Awaited<ReturnType<typeof listSubscriptions>>[number];

const per100 = (cents: number, grams: number) => (grams > 0 ? Math.round((cents * 100) / grams) : 0);

export async function loadSpend(db: D1Database, today: string) {
  const year = today.slice(0, 4);
  const { orders, byOrder } = await readAll(db);
  const inYear = orders.filter((o) => o.ordered_on.startsWith(year));
  const total = inYear.reduce((a, o) => a + o.total_cents, 0);
  const months = Array.from({ length: Number(today.slice(5, 7)) }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, "0")}`;
    return {
      key,
      label: shortMonth.format(utc(`${key}-01`)),
      cents: inYear.filter((o) => o.ordered_on.startsWith(key)).reduce((a, o) => a + o.total_cents, 0),
    };
  });

  const sellers = new Map<string, number>();
  for (const o of inYear) sellers.set(o.seller ?? "Unknown", (sellers.get(o.seller ?? "Unknown") ?? 0) + o.total_cents);

  const priced = inYear.flatMap((o) => (byOrder.get(o.id) ?? []).map((b) => ({ ...b, box: isBox(o) })));
  const roasters = new Map<string, { cents: number; grams: number; bags: number }>();
  for (const b of priced) {
    const key = b.roaster ?? "Unknown";
    const r = roasters.get(key) ?? { cents: 0, grams: 0, bags: 0 };
    roasters.set(key, { cents: r.cents + b.cost_cents, grams: r.grams + b.amount_g, bags: r.bags + 1 });
  }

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

  const byValue = [...priced].filter((b) => b.cost_per_100g_cents !== null).sort((a, b) => a.cost_per_100g_cents! - b.cost_per_100g_cents!);
  const unpriced = await db.prepare("SELECT COUNT(*) AS n FROM bags WHERE order_id IS NULL").first<{ n: number }>();
  const extras = inYear.reduce((a, o) => a + o.shipping_cents + o.tax_cents, 0);

  return {
    year,
    total,
    orders: inYear.length,
    per100: per100(
      priced.reduce((a, b) => a + b.cost_cents, 0),
      priced.reduce((a, b) => a + b.amount_g, 0),
    ),
    extrasShare: total ? extras / total : 0,
    months,
    sellers: [...sellers].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents),
    roasters: [...roasters]
      .map(([name, r]) => ({ name, per100: per100(r.cents, r.grams), bags: r.bags }))
      .sort((a, b) => b.per100 - a.per100),
    box: kind(true),
    oneOff: kind(false),
    best: byValue[0] ?? null,
    priciest: byValue.at(-1) ?? null,
    unpriced: unpriced?.n ?? 0,
  };
}
export type SpendView = Awaited<ReturnType<typeof loadSpend>>;
