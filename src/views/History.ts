import { queryHistoryPage, type Bag, type HistoryFilters, type Named } from "../lib/db/bags";
import type { TextOption } from "../lib/db/options";
import { BAG_STATES, CAFFEINE_LEVELS, readFamily } from "../shared/enums";
import { ROAST_LEVELS } from "../shared/rest-window";
import type { TagKind } from "../shared/schemas";
import { byName, mergeSpellings, sameText } from "../shared/text-values";

export const HISTORY_PAGE_SIZE = 50;

export interface HistoryTagOption extends Named {
  kind: TagKind;
}

export interface HistoryOptions {
  roasters: Named[];
  origins: Named[];
  tags: HistoryTagOption[];
  regions: TextOption[];
  producers: TextOption[];
}

const NON_ASCII = /[^\x00-\x7F]/;

function mergeTextOptions(counts: Map<string, number>): TextOption[] {
  const rows = [...counts.entries()]
    .map(([name, bags]) => ({ name, bags }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return mergeSpellings(rows).sort(byName);
}

export function deriveHistoryOptions(bags: readonly Bag[]): HistoryOptions {
  const roasters = new Map<number, Named>();
  const origins = new Map<number, Named>();
  const tags = new Map<number, HistoryTagOption>();
  const regions = new Map<string, number>();
  const producers = new Map<string, number>();

  for (const bag of bags) {
    if (bag.roaster && !roasters.has(bag.roaster.id)) roasters.set(bag.roaster.id, bag.roaster);
    if (bag.origin && !origins.has(bag.origin.id)) origins.set(bag.origin.id, bag.origin);
    for (const t of bag.processing) if (!tags.has(t.id)) tags.set(t.id, { id: t.id, name: t.name, kind: "processing" });
    for (const t of bag.varietals) if (!tags.has(t.id)) tags.set(t.id, { id: t.id, name: t.name, kind: "varietal" });
    for (const t of bag.tasting_notes) if (!tags.has(t.id)) tags.set(t.id, { id: t.id, name: t.name, kind: "tasting_note" });
    if (bag.region !== null) regions.set(bag.region, (regions.get(bag.region) ?? 0) + 1);
    if (bag.producer !== null) producers.set(bag.producer, (producers.get(bag.producer) ?? 0) + 1);
  }

  return {
    roasters: [...roasters.values()].sort(byName),
    origins: [...origins.values()].sort(byName),
    tags: [...tags.values()].sort(byName),
    regions: mergeTextOptions(regions),
    producers: mergeTextOptions(producers),
  };
}

export function parseHistorySearch(search: string): { filters: HistoryFilters; page: number } {
  const params = new URLSearchParams(search);
  const num = (key: string) => {
    const n = Number(params.get(key));
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const text = (key: string) => (params.get(key) ?? "").trim() || null;

  const filters: HistoryFilters = {
    state: BAG_STATES.find((s) => s === params.get("state")) ?? null,
    caffeine: CAFFEINE_LEVELS.find((c) => c === params.get("caffeine")) ?? null,
    level: ROAST_LEVELS.find((l) => l === params.get("level")) ?? null,
    family: readFamily(params.get("family")),
    roaster: num("roaster"),
    origin: num("origin"),
    region: text("region"),
    producer: text("producer"),
    processing: num("processing"),
    varietal: num("varietal"),
    note: num("note"),
    q: text("q"),
  };
  const page = num("page") ?? 1;
  return { filters, page };
}

async function resolveNonAsciiMatches(db: D1Database, userId: number, column: "region" | "producer", target: string): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT DISTINCT ${column} AS value FROM bags WHERE user_id = ? AND ${column} IS NOT NULL`)
    .bind(userId)
    .all<{ value: string }>();
  return results.map((r) => r.value).filter((v) => sameText(v, target));
}

export async function loadHistory(db: D1Database, userId: number, day: string, search = "", pageSize = HISTORY_PAGE_SIZE) {
  const { filters, page } = parseHistorySearch(search);

  const [regionExact, producerExact] = await Promise.all([
    filters.region && NON_ASCII.test(filters.region) ? resolveNonAsciiMatches(db, userId, "region", filters.region) : undefined,
    filters.producer && NON_ASCII.test(filters.producer) ? resolveNonAsciiMatches(db, userId, "producer", filters.producer) : undefined,
  ]);
  if (regionExact !== undefined) filters.regionExact = regionExact;
  if (producerExact !== undefined) filters.producerExact = producerExact;

  const result = await queryHistoryPage(db, userId, day, filters, page, pageSize);

  const regions = new Map<string, number>();
  const producers = new Map<string, number>();
  for (const row of result.textRows) {
    if (row.region !== null) regions.set(row.region, (regions.get(row.region) ?? 0) + 1);
    if (row.producer !== null) producers.set(row.producer, (producers.get(row.producer) ?? 0) + 1);
  }

  const options: HistoryOptions = {
    roasters: [...result.roasters].sort(byName),
    origins: [...result.origins].sort(byName),
    tags: [...result.tags].sort(byName),
    regions: mergeTextOptions(regions),
    producers: mergeTextOptions(producers),
  };

  return {
    bags: result.bags,
    totalCount: result.totalCount,
    filteredCount: result.filteredCount,
    totalGrams: result.totalGrams,
    gramsOnHand: result.gramsOnHand,
    firstRoast: result.firstRoast,
    page: result.page,
    pageSize: result.pageSize,
    totalPages: result.totalPages,
    options,
    settings: result.settings,
    inNotes: result.inNotes,
  };
}
