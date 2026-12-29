import { parseSettingsAndRest } from "./rest";
import { settingsQuery, type Settings } from "./stats";
import type { RestConfig } from "../../shared/rest-window";
import { isIsoDate, todayIn } from "../../shared/dates";
import { BAG_STATES } from "../../shared/schemas";

export const EXPORT_SECTIONS = ["bags", "places", "tags", "settings", "prices"] as const;
export type ExportSection = (typeof EXPORT_SECTIONS)[number];
export type BagState = (typeof BAG_STATES)[number];

export interface ExportOptions {
  sections?: readonly ExportSection[];
  states?: readonly BagState[];
  roastedFrom?: string;
  roastedTo?: string;
}

export interface ExportFile {
  format: "offroast";
  version: 1;
  exported_at: string;
  partial?: true;
  settings?: Settings;
  rest?: RestConfig;
  roasters?: { id: number; name: string; rest_min_days: number | null }[];
  origins?: { id: number; name: string }[];
  tags?: { id: number; kind: string; name: string; family: string | null }[];
  bags?: Record<string, unknown>[];
  bag_tags?: { bag_id: number; tag_id: number; position: number | null }[];
  freezes?: {
    id: number;
    bag_id: number;
    started_on: string;
    ended_on: string | null;
    state_before: string;
    mode: string;
  }[];
  bag_notes?: { id: number; bag_id: number; body: string; created_at: string }[];
  sellers?: { id: number; name: string }[];
  subscriptions?: Record<string, unknown>[];
  orders?: Record<string, unknown>[];
}

export const isPartialExport = (opts: ExportOptions) =>
  (opts.sections !== undefined && EXPORT_SECTIONS.some((s) => !opts.sections!.includes(s))) ||
  (opts.states !== undefined && BAG_STATES.some((s) => !opts.states!.includes(s))) ||
  !!opts.roastedFrom ||
  !!opts.roastedTo;

function bagFilter(userId: number, opts: ExportOptions): { where: string; binds: unknown[] } {
  const clauses = ["user_id = ?"];
  const binds: unknown[] = [userId];
  if (opts.states) {
    clauses.push(opts.states.length ? `state IN (${opts.states.map(() => "?").join(", ")})` : "0");
    binds.push(...opts.states);
  }
  if (opts.roastedFrom) {
    clauses.push("roast_date >= ?");
    binds.push(opts.roastedFrom);
  }
  if (opts.roastedTo) {
    clauses.push("roast_date <= ?");
    binds.push(opts.roastedTo);
  }
  return { where: `WHERE ${clauses.join(" AND ")}`, binds };
}

export type FullExportFile = ExportFile & Required<Omit<ExportFile, "partial">>;

export function buildExport(db: D1Database, userId: number, now?: Date): Promise<FullExportFile>;
export function buildExport(db: D1Database, userId: number, now: Date, opts: ExportOptions): Promise<ExportFile>;
export async function buildExport(
  db: D1Database,
  userId: number,
  now = new Date(),
  opts: ExportOptions = {},
): Promise<ExportFile> {
  const has = (s: ExportSection) => !opts.sections || opts.sections.includes(s);
  const rows = <T>(r: D1Result) => r.results as unknown as T[];
  const file: ExportFile = { format: "offroast", version: 1, exported_at: now.toISOString() };
  if (isPartialExport(opts)) file.partial = true;

  const queries: [keyof ExportFile, D1PreparedStatement][] = [];
  if (has("places")) {
    queries.push([
      "roasters",
      db.prepare("SELECT id, name, rest_min_days FROM roasters WHERE user_id = ? ORDER BY id").bind(userId),
    ]);
    queries.push(["origins", db.prepare("SELECT id, name FROM origins WHERE user_id = ? ORDER BY id").bind(userId)]);
  }
  if (has("tags"))
    queries.push([
      "tags",
      db.prepare("SELECT id, kind, name, family FROM tags WHERE user_id = ? ORDER BY id").bind(userId),
    ]);
  if (has("bags")) {
    const { where, binds } = bagFilter(userId, opts);
    const hasBagFilter = opts.states !== undefined || Boolean(opts.roastedFrom) || Boolean(opts.roastedTo);
    const inBags = `WHERE bag_id IN (SELECT id FROM bags ${where})`;
    queries.push([
      "bags",
      db
        .prepare(
          `SELECT id, name, state, caffeine, decaf_method, low_caf_reason, product_url, image_key, roaster_id, origin_id, region, producer, farm, amount_g, roast_date, roast_level, agtron, rest_days, opened_on, emptied_on, order_id, item_cents, created_at, updated_at
             FROM bags ${where} ORDER BY id`,
        )
        .bind(...binds),
    ]);
    queries.push([
      "bag_tags",
      db.prepare(`SELECT bag_id, tag_id, position FROM bag_tags ${inBags} ORDER BY bag_id, tag_id`).bind(...binds),
    ]);
    queries.push([
      "freezes",
      hasBagFilter
        ? db
            .prepare(
              `SELECT id, bag_id, started_on, ended_on, state_before, mode FROM freezes ${inBags} ORDER BY bag_id, id`,
            )
            .bind(...binds)
        : db
            .prepare(
              "SELECT id, bag_id, started_on, ended_on, state_before, mode FROM freezes WHERE user_id = ? ORDER BY bag_id, id",
            )
            .bind(userId),
    ]);
    queries.push([
      "bag_notes",
      hasBagFilter
        ? db.prepare(`SELECT id, bag_id, body, created_at FROM bag_notes ${inBags} ORDER BY bag_id, id`).bind(...binds)
        : db
            .prepare("SELECT id, bag_id, body, created_at FROM bag_notes WHERE user_id = ? ORDER BY bag_id, id")
            .bind(userId),
    ]);
  }

  if (has("prices")) {
    queries.push(["sellers", db.prepare("SELECT id, name FROM sellers WHERE user_id = ? ORDER BY id").bind(userId)]);
    queries.push([
      "subscriptions",
      db
        .prepare(
          "SELECT id, seller_id, name, bags_per_box, price_cents, shipping_cents, tax_cents, active, ended FROM subscriptions WHERE user_id = ? ORDER BY id",
        )
        .bind(userId),
    ]);
    queries.push([
      "orders",
      db
        .prepare(
          "SELECT id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note FROM orders WHERE user_id = ? ORDER BY id",
        )
        .bind(userId),
    ]);
  }

  const settingsIndex = has("settings") ? queries.length : -1;
  const statements = queries.map(([, q]) => q);
  if (has("settings")) statements.push(settingsQuery(db, userId));

  const results = statements.length ? await db.batch(statements) : [];
  if (settingsIndex >= 0) {
    const { settings, rest } = parseSettingsAndRest(rows<{ key: string; value: string }>(results[settingsIndex]));
    file.settings = settings;
    file.rest = rest;
  }
  queries.forEach(([key], i) => {
    Object.assign(file, { [key]: rows(results[i]) });
  });
  return file;
}

export const exportFileName = (date: string, partial = false) => `offroast-${date}${partial ? "-partial" : ""}.json`;

export interface ExportBagBucket {
  state: BagState;
  roast_date: string | null;
  count: number;
}

export interface ExportCounts {
  roasters: number;
  origins: number;
  tags: number;
  orders: number;
}

export interface ExportSummary {
  bags: ExportBagBucket[];
  counts: ExportCounts;
}

/** What the export form needs to preview a file: aggregated bag counts by state and roast date, and how many of everything else. */
export async function exportSummary(db: D1Database, userId: number): Promise<ExportSummary> {
  const count = (table: string) => `(SELECT count(*) FROM ${table} WHERE user_id = ?1) AS ${table}`;
  const [bags, counts] = await db.batch([
    db
      .prepare("SELECT state, roast_date, count(*) AS count FROM bags WHERE user_id = ? GROUP BY state, roast_date")
      .bind(userId),
    db.prepare(`SELECT ${["roasters", "origins", "tags", "orders"].map(count).join(", ")}`).bind(userId),
  ]);
  const row = counts.results[0] as ExportCounts | undefined;
  return {
    bags: bags.results as unknown as ExportBagBucket[],
    counts: row ?? { roasters: 0, origins: 0, tags: 0, orders: 0 },
  };
}

const pick = <T extends string>(params: URLSearchParams, key: string, allowed: readonly T[]) =>
  params.getAll(key).filter((v): v is T => (allowed as readonly string[]).includes(v));

export function exportOptionsFrom(params: URLSearchParams): ExportOptions | string {
  // `scoped` marks a submitted form, so an empty checkbox group means "none", not "all"
  const scoped = params.has("scoped");
  const opts: ExportOptions = {};
  if (scoped || params.has("include")) opts.sections = pick<ExportSection>(params, "include", EXPORT_SECTIONS);
  if (scoped || params.has("state")) opts.states = pick<BagState>(params, "state", BAG_STATES);
  for (const [key, field] of [
    ["from", "roastedFrom"],
    ["to", "roastedTo"],
  ] as const) {
    const value = params.get(key)?.trim();
    if (!value) continue;
    if (!isIsoDate(value)) return `Use a YYYY-MM-DD date for "${key}".`;
    opts[field] = value;
  }
  if (opts.sections && !opts.sections.length) return "Pick at least one thing to export.";
  const withBags = !opts.sections || opts.sections.includes("bags");
  if (withBags && opts.roastedFrom && opts.roastedTo && opts.roastedFrom > opts.roastedTo)
    return "The start date is after the end date.";
  return opts;
}

/** The download the website and the app's API both answer with. */
export async function exportResponse(db: D1Database, userId: number, timeZone: string, opts: ExportOptions) {
  const file = await buildExport(db, userId, new Date(), opts);
  return new Response(JSON.stringify(file, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFileName(todayIn(timeZone), isPartialExport(opts))}"`,
    },
  });
}
