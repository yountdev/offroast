import { getRestConfig } from "./rest";
import { getSettings, type Settings } from "./stats";
import type { RestConfig } from "../../shared/rest-window";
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
  bag_tags?: { bag_id: number; tag_id: number }[];
  freezes?: { id: number; bag_id: number; started_on: string; ended_on: string | null; state_before: string; mode: string }[];
  sellers?: { id: number; name: string }[];
  subscriptions?: Record<string, unknown>[];
  orders?: Record<string, unknown>[];
}

export const isPartialExport = (opts: ExportOptions) =>
  (opts.sections !== undefined && EXPORT_SECTIONS.some((s) => !opts.sections!.includes(s))) ||
  (opts.states !== undefined && BAG_STATES.some((s) => !opts.states!.includes(s))) ||
  !!opts.roastedFrom ||
  !!opts.roastedTo;

function bagFilter(opts: ExportOptions): { where: string; binds: unknown[] } {
  const clauses: string[] = [];
  const binds: unknown[] = [];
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
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", binds };
}

export type FullExportFile = ExportFile & Required<Omit<ExportFile, "partial">>;

export function buildExport(db: D1Database, now?: Date): Promise<FullExportFile>;
export function buildExport(db: D1Database, now: Date, opts: ExportOptions): Promise<ExportFile>;
export async function buildExport(db: D1Database, now = new Date(), opts: ExportOptions = {}): Promise<ExportFile> {
  const has = (s: ExportSection) => !opts.sections || opts.sections.includes(s);
  const rows = <T>(r: D1Result) => r.results as unknown as T[];
  const file: ExportFile = { format: "offroast", version: 1, exported_at: now.toISOString() };
  if (isPartialExport(opts)) file.partial = true;

  const queries: [keyof ExportFile, D1PreparedStatement][] = [];
  if (has("places")) {
    queries.push(["roasters", db.prepare("SELECT id, name, rest_min_days FROM roasters ORDER BY id")]);
    queries.push(["origins", db.prepare("SELECT id, name FROM origins ORDER BY id")]);
  }
  if (has("tags")) queries.push(["tags", db.prepare("SELECT id, kind, name, family FROM tags ORDER BY id")]);
  if (has("bags")) {
    const { where, binds } = bagFilter(opts);
    const inBags = where ? `WHERE bag_id IN (SELECT id FROM bags ${where})` : "";
    queries.push([
      "bags",
      db
        .prepare(
          `SELECT id, name, state, caffeine, decaf_method, low_caf_reason, product_url, image_key, roaster_id, origin_id, region, producer, farm, amount_g, roast_date, roast_level, agtron, rest_days, opened_on, emptied_on, notion_page_id, order_id, item_cents, created_at, updated_at
             FROM bags ${where} ORDER BY id`,
        )
        .bind(...binds),
    ]);
    queries.push(["bag_tags", db.prepare(`SELECT bag_id, tag_id FROM bag_tags ${inBags} ORDER BY bag_id, tag_id`).bind(...binds)]);
    queries.push([
      "freezes",
      db
        .prepare(`SELECT id, bag_id, started_on, ended_on, state_before, mode FROM freezes ${inBags} ORDER BY bag_id, id`)
        .bind(...binds),
    ]);
  }

  if (has("prices")) {
    queries.push(["sellers", db.prepare("SELECT id, name FROM sellers ORDER BY id")]);
    queries.push([
      "subscriptions",
      db.prepare("SELECT id, seller_id, bags_per_box, price_cents, shipping_cents, tax_cents, active FROM subscriptions ORDER BY id"),
    ]);
    queries.push([
      "orders",
      db.prepare(
        "SELECT id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note FROM orders ORDER BY id",
      ),
    ]);
  }

  const [settings, rest, results] = await Promise.all([
    has("settings") ? getSettings(db) : undefined,
    has("settings") ? getRestConfig(db) : undefined,
    queries.length ? db.batch(queries.map(([, q]) => q)) : [],
  ]);
  if (settings) file.settings = settings;
  if (rest) file.rest = rest;
  queries.forEach(([key], i) => Object.assign(file, { [key]: rows(results[i]) }));
  return file;
}

export const exportFileName = (date: string, partial = false) => `offroast-${date}${partial ? "-partial" : ""}.json`;
