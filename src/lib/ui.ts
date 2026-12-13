import type { BagState } from "../shared/rest";
import { FAMILIES, type CaffeineLevel, type Family } from "../shared/schemas";

export const FAMILY_LABEL: Record<Family, string> = {
  pink: "Floral",
  red: "Red fruit",
  orange: "Stone fruit",
  yellow: "Citrus",
  blue: "Tea",
  green: "Green & herbal",
  purple: "Dark berry",
  brown: "Sweet & spice",
};

export const FAMILY_TONE: Record<Family, string> = {
  pink: "pink",
  red: "red",
  orange: "orange",
  yellow: "yellow",
  blue: "olive",
  green: "green",
  purple: "purple",
  brown: "brown",
};

export const compareFamilies = (a: Family, b: Family): number => FAMILIES.indexOf(a) - FAMILIES.indexOf(b);

export const CAFFEINE_LABEL: Record<CaffeineLevel, string> = {
  regular: "Regular",
  low_caf: "Low-caf",
  decaf: "Decaf",
};

export function caffeineSummary(bag: { caffeine: CaffeineLevel; decaf_method: string | null; low_caf_reason: string | null }): string | null {
  if (bag.caffeine === "regular") return null;
  const details = [bag.caffeine === "low_caf" ? bag.low_caf_reason : null, bag.decaf_method].filter(Boolean);
  return details.length ? `${CAFFEINE_LABEL[bag.caffeine]} / ${details.join(", ")}` : CAFFEINE_LABEL[bag.caffeine];
}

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

export const formatGrams = (g: number) => `${g.toLocaleString("en-US")}\u00a0g`;

export function formatWeight(g: number): string {
  if (g >= 1000) {
    const kg = (g / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 });
    return `${kg}\u00a0kg`;
  }
  return formatGrams(g);
}

export function formatRunway(weeks: number): string {
  if (weeks >= 52) return `${(weeks / 52).toLocaleString("en-US", { maximumFractionDigits: 1 })} yr`;
  if (weeks >= 8) return `${(weeks / 4.345).toLocaleString("en-US", { maximumFractionDigits: 1 })} mo`;
  return `${weeks.toLocaleString("en-US", { maximumFractionDigits: 1 })} wk`;
}

export function bagImageSrc(bag: { id: number; image_key: string | null }): string | null {
  return bag.image_key ? `/api/bags/${bag.id}/image?v=${encodeURIComponent(bag.image_key)}` : null;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const possessive = (name: string) => (/[sS]$/.test(name) ? `${name}’` : `${name}’s`);
