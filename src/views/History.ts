import { loadCollection, type Bag, type Named } from "../lib/db/bags";
import { bagsWithNote } from "../lib/db/notes";
import type { TextOption } from "../lib/db/options";
import type { TagKind } from "../shared/schemas";
import { byName, mergeSpellings } from "../shared/text-values";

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

export async function loadHistory(db: D1Database, userId: number, day: string, search = "") {
  const q = (new URLSearchParams(search).get("q") ?? "").trim();
  const [{ bags: all, settings }, inNotes] = await Promise.all([
    loadCollection(db, userId, day, "all", { sort: "none" }),
    q ? bagsWithNote(db, userId, q) : new Set<number>(),
  ]);

  return { all, options: deriveHistoryOptions(all), settings, inNotes };
}
