import type { BagState } from "../shared/rest";
import { FAMILIES, type CaffeineLevel, type Family } from "../shared/enums";

export const FAMILY_LABEL: Record<Family, string> = {
  pink: "Floral",
  red: "Red fruit",
  yellow: "Citrus",
  stone: "Stone fruit",
  tropical: "Tropical fruit",
  green_fruit: "Green fruit",
  green: "Tea & herbal",
  purple: "Dark fruit",
  brown: "Cocoa & spice",
  sweet: "Sugar",
};

// The stored value isn't the color: Citrus is stored as `yellow` and shown in orange.
export const FAMILY_TONE = {
  pink: "pink",
  red: "red",
  yellow: "orange",
  stone: "apricot",
  tropical: "yellow",
  green_fruit: "olive",
  green: "green",
  purple: "purple",
  brown: "brown",
  sweet: "slate",
} as const satisfies Record<Family, string>;

export type FamilyTone = (typeof FAMILY_TONE)[Family];

export const compareFamilies = (a: Family, b: Family): number => FAMILIES.indexOf(a) - FAMILIES.indexOf(b);

export const CAFFEINE_LABEL: Record<CaffeineLevel, string> = {
  regular: "Regular",
  low_caf: "Low-caf",
  decaf: "Decaf",
};

export function caffeineSummary(bag: {
  caffeine: CaffeineLevel;
  decaf_method: string | null;
  low_caf_reason: string | null;
}): string | null {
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

const shortDateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function formatDate(iso: string | null): string {
  return iso ? dateFormat.format(new Date(`${iso}T00:00:00Z`)) : "No roast date";
}

/** "Dec 25, 2026, 9:05 AM", in the reader's own time zone unless one is given. */
export function formatDateTime(iso: string, timeZone?: string): string {
  const at = new Date(iso);
  // Safari joins a date and time with "at" and uses other spaces before AM and PM, which would break hydration.
  const date = at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone });
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  return `${date}, ${time.replace(/\s/g, "\u00a0")}`;
}

export function formatShortDate(iso: string, today: string): string {
  return (iso.slice(0, 4) === today.slice(0, 4) ? shortDateFormat : dateFormat).format(new Date(`${iso}T00:00:00Z`));
}

export const formatGrams = (g: number) => `${g.toLocaleString("en-US")}g`;

export function formatWeight(g: number): string {
  if (g >= 1000) {
    const kg = (g / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 });
    return `${kg}kg`;
  }
  return formatGrams(g);
}

export function formatRunway(weeks: number): string {
  if (weeks <= 0) return "0wk of coffee";
  if (weeks < 1) return "<1wk of coffee";
  const roundedWeeks = Math.round(weeks);
  if (roundedWeeks > 8) {
    const months = Math.max(2, Math.round((weeks * 7) / 30.4375));
    return `~${months.toLocaleString("en-US")}mo of coffee`;
  }
  return `~${roundedWeeks.toLocaleString("en-US")}wk of coffee`;
}

export function bagImageSrc(bag: { id: number; image_key: string | null }): string | null {
  return bag.image_key ? `/api/bags/${bag.id}/image?v=${encodeURIComponent(bag.image_key)}` : null;
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const upperFirst = (text: string) => text.replace(/^./, (c) => c.toUpperCase());

export const possessive = (name: string) => (/[sS]$/.test(name) ? `${name}’` : `${name}’s`);
