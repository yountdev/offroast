import type { RoastLevel } from "./rest-window.ts";

/**
 * Roasters with a published rest or a known roast style (research, Dec 2026: docs/research/roaster-rest.md).
 * rest_days is set only when the roaster itself states a rest that fits its roast style.
 */
export interface CatalogRoaster {
  name: string;
  aliases?: string[];
  rest_days?: number;
  /** The roaster's own wording, shortened. */
  stated?: string;
  level?: RoastLevel;
  url?: string;
}

export const ROASTER_CATALOG: CatalogRoaster[] = [
  {
    name: "Sey",
    rest_days: 14,
    stated: "at least 14 days",
    level: "extralight",
    url: "https://www.seycoffee.com/pages/faq",
  },
  {
    name: "H&S",
    aliases: ["H and S"],
    rest_days: 40,
    stated: "30 to 60+ days, set per coffee",
    level: "ultralight",
    url: "https://hscoffeeroasters.com/products/labwork",
  },
  { name: "Shoebox", level: "ultralight" },
  {
    name: "Flower Child",
    rest_days: 14,
    stated: "2 to 10+ weeks, peak 3 to 8 weeks",
    level: "light",
    url: "https://flowerchildcoffee.com/blogs/brewing-tips-guides-extrapolation/brew-guides",
  },
  {
    name: "Hydrangea",
    rest_days: 21,
    stated: "2 to 3 weeks, most peak in weeks 4 to 6",
    level: "extralight",
    url: "https://hydrangea.coffee/pages/faq",
  },
  { name: "norml", level: "ultralight" },
  { name: "Aviary", level: "ultralight" },
  { name: "Substance Café", aliases: ["Substance", "Substance Cafe"], level: "ultralight" },
  { name: "The Picky Chemist", aliases: ["Picky Chemist"], level: "ultralight" },
  {
    name: "September",
    rest_days: 45,
    stated: "45+ days for its XL roasts",
    level: "ultralight",
    url: "https://uselesscoffeeblog.com/ultra-light-roast-coffee-explained/",
  },
  {
    name: "Prodigal",
    rest_days: 21,
    stated: "3 to 4 weeks",
    url: "https://getprodigal.com/pages/shipping-information",
  },
  { name: "Thankfully", level: "extralight" },
  { name: "Tim Wendelboe", aliases: ["Wendelboe"], level: "light" },
  {
    name: "DAK",
    rest_days: 14,
    stated: "at least 14 days",
    level: "light",
    url: "https://www.dakcoffeeroasters.com/frequently-asked/",
  },
  { name: "Big Sur", level: "ultralight" },
  { name: "XLIII", level: "ultralight" },
  { name: "Luminous", level: "light" },
  {
    name: "Subtext",
    rest_days: 14,
    stated: "2 to 3 weeks, good to 8 weeks",
    url: "https://www.subtext.coffee/collections/rested-coffee",
  },
  { name: "April", rest_days: 14, stated: "at least 14 days", url: "https://www.aprilcoffeeroasters.com/pages/faq" },
  { name: "Manhattan", rest_days: 14, stated: "2 to 3 weeks", url: "https://manhattancoffeeroasters.com/faqs/" },
  { name: "Goût & Co", aliases: ["Gout & Co", "Goût and Co", "Gout and Co"], level: "extralight" },
  { name: "Kabuki", level: "ultralight" },
  { name: "Exposure Therapy", level: "ultralight" },
];

const SUFFIX =
  /\s+(coffee roasters|coffee roastery|coffee roasting|craft roasting|roasters|roastery|coffee co\.?|coffee)$/;

function key(name: string): string {
  return name.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").replace(SUFFIX, "");
}

const INDEX = new Map(ROASTER_CATALOG.flatMap((r) => [r.name, ...(r.aliases ?? [])].map((n) => [key(n), r] as const)));

export function findRoaster(name: string | null | undefined): CatalogRoaster | null {
  return name?.trim() ? (INDEX.get(key(name)) ?? null) : null;
}
