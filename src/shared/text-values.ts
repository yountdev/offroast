export const foldText = (s: string | null | undefined) => (s ?? "").toLocaleLowerCase();

export const sameText = (a: string | null | undefined, b: string | null | undefined) => foldText(a) === foldText(b);

// Rows come one per exact spelling; ties keep the first row, so callers sort by name in binary order to favor capitals.
export function mergeSpellings<T extends { name: string; bags: number }>(
  rows: T[],
  groupKey: (row: T) => string = () => "",
): T[] {
  const groups = new Map<string, { best: T; bags: number }>();
  for (const row of rows) {
    const key = `${foldText(row.name)}\u0000${groupKey(row)}`;
    const group = groups.get(key);
    if (!group) groups.set(key, { best: row, bags: row.bags });
    else {
      if (row.bags > group.best.bags) group.best = row;
      group.bags += row.bags;
    }
  }
  return [...groups.values()].map(({ best, bags }) => ({ ...best, bags }));
}

const baseCollator = new Intl.Collator(undefined, { sensitivity: "base" });

export const compareBaseText = (a: string, b: string) => baseCollator.compare(a, b);

export const byName = (a: { name: string }, b: { name: string }) => compareBaseText(a.name, b.name);
