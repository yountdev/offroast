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

export const DEFAULT_CURRENCY = "USD" as const;

export const MAX_MONEY_UNITS = 10_000_000;

export const CURRENCIES = [
  { code: "USD", name: "US Dollar" },
  { code: "EUR", name: "Euro" },
  { code: "GBP", name: "British Pound" },
  { code: "CAD", name: "Canadian Dollar" },
  { code: "AUD", name: "Australian Dollar" },
  { code: "JPY", name: "Japanese Yen" },
  { code: "CHF", name: "Swiss Franc" },
  { code: "SEK", name: "Swedish Krona" },
  { code: "NOK", name: "Norwegian Krone" },
  { code: "DKK", name: "Danish Krone" },
  { code: "NZD", name: "New Zealand Dollar" },
  { code: "SGD", name: "Singapore Dollar" },
  { code: "KRW", name: "South Korean Won" },
  { code: "HKD", name: "Hong Kong Dollar" },
  { code: "MXN", name: "Mexican Peso" },
  { code: "BRL", name: "Brazilian Real" },
  { code: "PLN", name: "Polish Zloty" },
] as const;

export const CURRENCY_CODES = [
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "AUD",
  "JPY",
  "CHF",
  "SEK",
  "NOK",
  "DKK",
  "NZD",
  "SGD",
  "KRW",
  "HKD",
  "MXN",
  "BRL",
  "PLN",
] as const;

export type CurrencyCode = (typeof CURRENCY_CODES)[number];

const CURRENCY_CODE_SET: ReadonlySet<string> = new Set(CURRENCY_CODES);

export function isCurrencyCode(value: string): value is CurrencyCode {
  return CURRENCY_CODE_SET.has(value);
}

interface CurrencyFormatterEntry {
  code: CurrencyCode;
  decimals: number;
  factor: number;
  symbol: string;
  narrowSymbol: string;
  standard: Intl.NumberFormat;
  whole: Intl.NumberFormat;
  tokens: string[];
}

const formatterCache = new Map<CurrencyCode, CurrencyFormatterEntry>();

function normalizeCurrency(currency?: string | null): CurrencyCode {
  if (currency && isCurrencyCode(currency)) return currency;
  return DEFAULT_CURRENCY;
}

function getCurrencyEntry(currency?: string | null): CurrencyFormatterEntry {
  const code = normalizeCurrency(currency);
  const cached = formatterCache.get(code);
  if (cached) return cached;

  const standard = new Intl.NumberFormat("en-US", { style: "currency", currency: code });
  const decimals = standard.resolvedOptions().maximumFractionDigits ?? 2;
  const factor = 10 ** decimals;
  const whole =
    decimals === 0
      ? standard
      : new Intl.NumberFormat("en-US", { style: "currency", currency: code, maximumFractionDigits: 0 });
  const symbol = standard.formatToParts(0).find((part) => part.type === "currency")?.value ?? code;
  const narrowSymbol =
    new Intl.NumberFormat("en-US", { style: "currency", currency: code, currencyDisplay: "narrowSymbol" })
      .formatToParts(0)
      .find((part) => part.type === "currency")?.value ?? symbol;

  const tokenSet = new Set<string>([code, symbol, narrowSymbol]);
  if (code === "JPY") tokenSet.add("￥");
  if (code === "KRW") tokenSet.add("￦");
  const tokens = [...tokenSet].filter(Boolean).sort((a, b) => b.length - a.length);

  const entry: CurrencyFormatterEntry = { code, decimals, factor, symbol, narrowSymbol, standard, whole, tokens };
  formatterCache.set(code, entry);
  return entry;
}

export function currencyDecimals(currency?: string | null): number {
  return getCurrencyEntry(currency).decimals;
}

export function moneyInputMode(currency?: string | null): "numeric" | "decimal" {
  return currencyDecimals(currency) === 0 ? "numeric" : "decimal";
}

export function currencySymbol(currency?: string | null): string {
  return getCurrencyEntry(currency).symbol;
}

export function currencyOptionLabel(code: CurrencyCode): string {
  const meta = CURRENCIES.find((c) => c.code === code);
  const { symbol, narrowSymbol } = getCurrencyEntry(code);
  const displaySymbol = symbol !== code ? symbol : narrowSymbol !== code ? narrowSymbol : null;
  const prefix = displaySymbol ? `${code} (${displaySymbol})` : code;
  return meta ? `${prefix} — ${meta.name}` : prefix;
}

export function formatMoney(
  cents: number,
  { whole = false, currency = DEFAULT_CURRENCY }: { whole?: boolean; currency?: string } = {},
): string {
  const entry = getCurrencyEntry(currency);
  const value = cents / entry.factor;
  if (entry.decimals === 0) return entry.standard.format(value);
  return whole && cents % entry.factor === 0 ? entry.whole.format(value) : entry.standard.format(value);
}

/** Rounds minor units to the nearest major unit and formats without decimals. */
export function formatWholeMoney(cents: number, currency: string = DEFAULT_CURRENCY): string {
  const entry = getCurrencyEntry(currency);
  const rounded = Math.round(cents / entry.factor) * entry.factor;
  return formatMoney(rounded, { whole: true, currency: entry.code });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripActiveCurrency(text: string, entry: CurrencyFormatterEntry): string {
  let t = text.trim();
  const stripOnce = (side: "start" | "end") => {
    for (const token of entry.tokens) {
      const escaped = escapeRegExp(token);
      const isAlpha = /^[A-Za-z]+$/.test(token);
      const pattern =
        side === "start"
          ? new RegExp(`^${escaped}${isAlpha ? "(?=$|[\\s\\d.,+-])" : ""}\\s*`, isAlpha ? "i" : "")
          : new RegExp(`\\s*${isAlpha ? "(?<=^|[\\s\\d.,])" : ""}${escaped}$`, isAlpha ? "i" : "");
      if (pattern.test(t)) {
        t = t.replace(pattern, "").trim();
        return true;
      }
    }
    return false;
  };
  stripOnce("start");
  stripOnce("end");
  return t;
}

/** Money typed into a field, as minor units: null when empty, undefined when it isn't an amount. "6,50" means 6.50; "1,250" means 1250. */
export function parseMoney(text: string, currency: string = DEFAULT_CURRENCY): number | null | undefined {
  const entry = getCurrencyEntry(currency);
  let t = stripActiveCurrency(text, entry);
  if (!t) return null;
  if (entry.decimals === 0) {
    if (/^\d{1,3}(,\d{3})+$/.test(t)) t = t.replace(/,/g, "");
    if (!/^\d+$/.test(t)) return undefined;
    return Number(t);
  }
  const maxDecimals = entry.decimals;
  if (new RegExp(`^\\d{1,3}(,\\d{3})+(\\.\\d{1,${maxDecimals}})?$`).test(t)) t = t.replace(/,/g, "");
  else t = t.replace(new RegExp(`^(\\d*),(\\d{1,${maxDecimals}})$`), "$1.$2");
  if (!new RegExp(`^\\d+(\\.\\d{0,${maxDecimals}})?$|^\\.\\d{1,${maxDecimals}}$`).test(t)) return undefined;
  return Math.round(Number(t) * entry.factor);
}

export function moneyInput(cents: number | null | undefined, currency: string = DEFAULT_CURRENCY): string {
  if (cents == null) return "";
  const entry = getCurrencyEntry(currency);
  if (entry.decimals === 0) return String(Math.round(cents));
  return (cents / entry.factor).toFixed(entry.decimals).replace(new RegExp(`\\.${"0".repeat(entry.decimals)}$`), "");
}

/** Rescales a non-negative minor-unit integer across currency decimal precision boundaries, preserving face value with half-up rounding. */
export function rescaleMinorUnits(amount: number, fromCurrency: string, toCurrency: string): number {
  const fromDecimals = currencyDecimals(fromCurrency);
  const toDecimals = currencyDecimals(toCurrency);
  if (fromDecimals === toDecimals) return amount;
  if (toDecimals > fromDecimals) {
    return amount * 10 ** (toDecimals - fromDecimals);
  }
  const factor = 10 ** (fromDecimals - toDecimals);
  return Math.floor((amount + factor / 2) / factor);
}

/** Reformats a money form string from one currency to another, leaving empty or unparseable text unchanged. */
export function reformatMoneyInput(text: string, fromCurrency: string, toCurrency: string): string {
  const parsed = parseMoney(text, fromCurrency);
  if (parsed === null || parsed === undefined) return text;
  return moneyInput(rescaleMinorUnits(parsed, fromCurrency, toCurrency), toCurrency);
}

export function formatOrderSummary(
  added: number,
  expected: number,
  totalCents: number,
  shippingCents: number,
  currency: string = DEFAULT_CURRENCY,
): string {
  const count =
    added === 0
      ? "No bags"
      : expected > added
        ? `${added} of ${expected} bags added`
        : `${added} ${added === 1 ? "bag" : "bags"}`;
  const extra = shippingCents > 0 ? ` incl. ${formatMoney(shippingCents, { whole: true, currency })} shipping` : "";
  return `${count}, ${formatMoney(totalCents, { whole: true, currency })}${extra}`;
}

/** Why an order's parts can't fit its total, or null when they can. */
export function orderPartsError(total: number, shipping: number, tax: number, discount: number): string | null {
  if (shipping + tax > total + discount) return "Shipping and tax come to more than the total charged.";
  return null;
}

export interface MoneyFieldOptions {
  label: string;
  currency?: string;
  required?: boolean;
  requiredMessage?: string;
  example?: { decimal: string; whole: string };
}

export type MoneyFieldResult<T extends number | null = number | null> =
  { ok: true; value: T } | { ok: false; error: string };

/** Parses and validates a single money input against currency rules and MAX_MONEY_UNITS. */
export function validateMoneyField(
  text: string,
  options: MoneyFieldOptions & { required: true },
): MoneyFieldResult<number>;
export function validateMoneyField(
  text: string,
  options: MoneyFieldOptions & { required?: false },
): MoneyFieldResult<number | null>;
export function validateMoneyField(
  text: string,
  {
    label,
    currency = DEFAULT_CURRENCY,
    required = false,
    requiredMessage,
    example = required ? { decimal: "64 or 64.50", whole: "2800" } : { decimal: "6 or 6.50", whole: "600" },
  }: MoneyFieldOptions,
): MoneyFieldResult<number | null> {
  const parsed = parseMoney(text, currency);
  if (parsed === null) {
    if (required) return { ok: false, error: requiredMessage ?? `Enter ${label.toLowerCase()}.` };
    return { ok: true, value: null };
  }
  if (parsed === undefined) {
    const suffix = required ? ", with no minus sign." : ".";
    return {
      ok: false,
      error:
        currencyDecimals(currency) === 0
          ? `${label} needs to be a whole amount like ${example.whole}${suffix}`
          : `${label} needs to be an amount like ${example.decimal}${suffix}`,
    };
  }
  if (parsed > MAX_MONEY_UNITS) {
    return {
      ok: false,
      error: `${label} can be at most ${formatMoney(MAX_MONEY_UNITS, { currency, whole: true })}.`,
    };
  }
  return { ok: true, value: parsed };
}

export type OrderMoneyField = "total" | "items" | "shipping" | "tax" | "discount";
export type OrderMoneyErrorKey = OrderMoneyField | "parts";

export interface OrderMoneyInput {
  total: string;
  items?: string;
  shipping?: string;
  tax?: string;
  discount?: string;
}

export interface OrderMoneyValues {
  total_cents: number;
  items_cents: number | null;
  shipping_cents: number;
  tax_cents: number;
  discount_cents: number;
}

export type OrderMoneyValidationResult =
  | { ok: true; values: OrderMoneyValues; errors: Record<never, never>; firstError: null }
  | {
      ok: false;
      values: null;
      errors: Partial<Record<OrderMoneyErrorKey, string>>;
      firstError: { field: OrderMoneyErrorKey; message: string };
    };

const ORDER_MONEY_ERROR_ORDER: readonly OrderMoneyErrorKey[] = [
  "total",
  "items",
  "shipping",
  "tax",
  "discount",
  "parts",
];

/** Validates an order's total, optional breakdown fields, and orderPartsError in one pass. */
export function validateOrderMoney(
  input: OrderMoneyInput,
  currency: string = DEFAULT_CURRENCY,
): OrderMoneyValidationResult {
  const errors: Partial<Record<OrderMoneyErrorKey, string>> = {};

  const total = validateMoneyField(input.total, {
    label: "Total",
    currency,
    required: true,
    requiredMessage: "Enter what the order cost in total.",
  });
  if (!total.ok) errors.total = total.error;

  const items =
    input.items === undefined
      ? ({ ok: true, value: null } as const)
      : validateMoneyField(input.items, { label: "Items", currency });
  if (!items.ok) errors.items = items.error;

  const shipping = validateMoneyField(input.shipping ?? "", { label: "Shipping", currency });
  if (!shipping.ok) errors.shipping = shipping.error;

  const tax = validateMoneyField(input.tax ?? "", { label: "Tax", currency });
  if (!tax.ok) errors.tax = tax.error;

  const discount = validateMoneyField(input.discount ?? "", { label: "Discount", currency });
  if (!discount.ok) errors.discount = discount.error;

  if (total.ok && shipping.ok && tax.ok && discount.ok) {
    const parts = orderPartsError(total.value, shipping.value ?? 0, tax.value ?? 0, discount.value ?? 0);
    if (parts) errors.parts = parts;
    else if (items.ok) {
      return {
        ok: true,
        values: {
          total_cents: total.value,
          items_cents: items.value,
          shipping_cents: shipping.value ?? 0,
          tax_cents: tax.value ?? 0,
          discount_cents: discount.value ?? 0,
        },
        errors: {},
        firstError: null,
      };
    }
  }

  const firstField = ORDER_MONEY_ERROR_ORDER.find((key) => key in errors)!;
  return {
    ok: false,
    values: null,
    errors,
    firstError: { field: firstField, message: errors[firstField]! },
  };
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
