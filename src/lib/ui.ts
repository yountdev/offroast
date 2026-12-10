import type { BagState } from "../shared/rest";

export const STATE_LABEL: Record<BagState, string> = {
  sealed: "Sealed",
  frozen: "Frozen",
  open: "Open",
  empty: "Empty",
};

export const STATE_TONE: Record<BagState, string> = {
  sealed: "blue",
  frozen: "purple",
  open: "green",
  empty: "gray",
};

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function formatDate(iso: string | null): string {
  return iso ? dateFormat.format(new Date(`${iso}T00:00:00Z`)) : "No roast date";
}

export const formatGrams = (g: number) => `${g.toLocaleString("en-US")} g`;

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
