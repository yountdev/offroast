export interface CostInput {
  id: number;
  amount_g: number;
  item_cents: number | null;
}

export interface BagCost {
  id: number;
  cost_cents: number;
  cost_per_100g_cents: number | null;
}

/**
 * Splits what an order actually charged across its bags: by item price when every bag has one, otherwise by weight.
 * When the order expects more bags than it has, the missing ones keep their share, so a half-entered box doesn't
 * make its first bags look expensive. Leftover cents go to the largest bag.
 */
export function splitOrder(totalCents: number, bags: CostInput[], expected = bags.length): BagCost[] {
  if (bags.length === 0) return [];
  const byItems = bags.every((b) => b.item_cents !== null) && bags.some((b) => (b.item_cents ?? 0) > 0);
  let weights = bags.map((b) => (byItems ? (b.item_cents ?? 0) : b.amount_g));
  if (weights.every((w) => w <= 0)) weights = bags.map(() => 1);
  const known = weights.reduce((a, b) => a + b, 0);
  const missing = Math.max(0, expected - bags.length);
  const denominator = known + missing * (known / bags.length);
  const target = Math.round((totalCents * known) / denominator);
  const shares = weights.map((w) => Math.floor((totalCents * w) / denominator));
  let largest = 0;
  weights.forEach((w, i) => {
    if (w > weights[largest]) largest = i;
  });
  shares[largest] += target - shares.reduce((a, b) => a + b, 0);
  return bags.map((b, i) => ({
    id: b.id,
    cost_cents: shares[i],
    cost_per_100g_cents: b.amount_g > 0 ? Math.round((shares[i] * 100) / b.amount_g) : null,
  }));
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const wholeDollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function formatMoney(cents: number, { whole = false } = {}): string {
  return whole && cents % 100 === 0 ? wholeDollars.format(cents / 100) : dollars.format(cents / 100);
}

/** Dollars typed into a field, as cents: null when empty, undefined when it isn't an amount. "6,50" means 6.50; "1,250" means 1250. */
export function parseMoney(text: string): number | null | undefined {
  let t = text.trim().replace(/^\$/, "");
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t)) t = t.replace(/,/g, "");
  else t = t.replace(/^(\d*),(\d{1,2})$/, "$1.$2");
  if (!t) return null;
  if (!/^\d+(\.\d{0,2})?$|^\.\d{1,2}$/.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

export const moneyInput = (cents: number | null | undefined) =>
  cents == null ? "" : (cents / 100).toFixed(2).replace(/\.00$/, "");

/** Why an order's parts can't fit its total, or null when they can. */
export function orderPartsError(total: number, shipping: number, tax: number, discount: number): string | null {
  if (shipping + tax > total + discount) return "Shipping and tax come to more than the total charged.";
  return null;
}

/** Validates a return path for an order page, allowing only relative /bags/ or /settings/ routes. */
export function safeOrderReturnPath(raw: string | null | undefined): string {
  if (!raw || !/^\/(?:bags|settings)\/[^\s\\]*$/.test(raw) || raw.startsWith("//") || raw.includes("..")) {
    return "/settings/prices";
  }
  try {
    const url = new URL(raw, "https://offroast.local");
    if (url.origin !== "https://offroast.local") return "/settings/prices";
    if (!url.pathname.startsWith("/bags/") && !url.pathname.startsWith("/settings/")) return "/settings/prices";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/settings/prices";
  }
}
