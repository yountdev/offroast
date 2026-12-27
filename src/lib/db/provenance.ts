import { mergeSpellings } from "../../shared/text-values";

interface TextBagCount {
  name: string;
  bags: number;
}

interface RegionBagCount extends TextBagCount {
  origin_id: number | null;
  origin: string | null;
}

const compareByNameBinary = (a: { name: string }, b: { name: string }) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

export function aggregateTextValues<T>(rows: readonly T[], getValue: (row: T) => string | null): TextBagCount[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = getValue(row);
    if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const entries = [...counts].map(([name, bags]) => ({ name, bags })).sort(compareByNameBinary);
  return mergeSpellings(entries);
}

export function aggregateRegions(
  rows: readonly { region: string | null; origin_id: number | null }[],
  originById: ReadonlyMap<number, string>,
  groupKey: (row: RegionBagCount) => string,
): RegionBagCount[] {
  const counts = new Map<string, RegionBagCount>();
  for (const row of rows) {
    if (row.region === null) continue;
    const key = `${row.region}\u0000${row.origin_id ?? ""}`;
    const existing = counts.get(key);
    if (existing) existing.bags += 1;
    else {
      counts.set(key, {
        name: row.region,
        origin_id: row.origin_id,
        origin: row.origin_id !== null ? (originById.get(row.origin_id) ?? null) : null,
        bags: 1,
      });
    }
  }
  const entries = [...counts.values()].sort(compareByNameBinary);
  return mergeSpellings(entries, groupKey);
}
