export interface DropSpot {
  /** Where the item would go, counted before it's taken out of the list. */
  index: number;
  /** The item to draw the marker next to, and on which side. */
  beside: number;
  side: "before" | "after";
}

export type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

/** Finds the gap nearest the pointer among items that wrap onto rows. */
export function dropSpot(boxes: Box[], x: number, y: number): DropSpot | null {
  if (!boxes.length) return null;
  const away = (b: Box) => Math.max(b.top - y, y - b.bottom, 0);
  const nearest = boxes.reduce((a, b) => (away(b) < away(a) ? b : a));
  const middle = (nearest.top + nearest.bottom) / 2;
  const row = boxes.flatMap((b, i) => (b.top < middle && b.bottom > middle ? [i] : []));
  const next = row.find((i) => x < (boxes[i].left + boxes[i].right) / 2);
  if (next !== undefined) return { index: next, beside: next, side: "before" };
  const last = row[row.length - 1];
  return { index: last + 1, beside: last, side: "after" };
}

/** Moves an item so it ends up at `to`. */
export function move<T>(list: T[], from: number, to: number): T[] {
  const next = list.toSpliced(from, 1);
  next.splice(to, 0, list[from]);
  return next;
}
