import type { BagState } from "../shared/rest";
import type { Family } from "../shared/schemas";
import type { Bag } from "./db/bags";
import { summarizeOpening, type DaySpread } from "./opening";
import { FAMILY_LABEL, formatDate, formatGrams, formatWeight, plural } from "./ui";

export interface RankedEntity {
  id: number;
  name: string;
  bags: number;
  grams: number;
  share: number;
}

export interface RankedTag {
  id: number;
  name: string;
  bags: number;
}

export interface RankedNote extends RankedTag {
  family: Family | null;
}

export interface FlavorFamilyEntry {
  family: Family;
  label: string;
  bags: number;
  share: number;
}

export interface MonthBagSummary {
  id: number;
  name: string;
  roaster: string | null;
  amount_g: number;
  date: string;
}

export interface MonthBucket {
  month: number; // 1..12
  label: string;
  fullLabel: string;
  bags: number;
  grams: number;
  items: MonthBagSummary[];
}

export interface SeasonPalate {
  season: "Winter" | "Spring" | "Summer" | "Fall";
  bags: number;
  dominantFamily: Family | null;
  dominantLabel: string | null;
}

export interface RoasterTriviaOption {
  id: number;
  name: string;
  bags: number;
}

export interface BagHighlight {
  id: number;
  name: string;
  roaster: string | null;
  metric: string;
  detail: string;
}

export interface PalatePersona {
  title: string;
  summary: string;
  dominantFamily: Family | null;
}

export interface BusiestRoastDay {
  date: string;
  bags: number;
  grams: number;
}

export interface RewindReport {
  year: number;
  availableYears: number[];
  totalBags: number;
  totalGrams: number;
  estimatedCups: number;
  weeklyGrams: number;
  avgBagGrams: number;
  uniqueRoasters: number;
  uniqueOrigins: number;
  uniqueTastingNotes: number;
  months: MonthBucket[];
  peakMonth: MonthBucket | null;
  activeMonths: number;
  avgBagsPerActiveMonth: number;
  busiestRoastDay: BusiestRoastDay | null;
  topRoasters: RankedEntity[];
  oneOffRoasters: number;
  roasterTrivia: RoasterTriviaOption[];
  roasterStyle: string;
  topOrigins: RankedEntity[];
  topProcesses: RankedTag[];
  topVarietals: RankedTag[];
  flavorFamilies: FlavorFamilyEntry[];
  seasons: SeasonPalate[];
  topNotes: RankedNote[];
  persona: PalatePersona;
  states: Record<BagState, number>;
  caffeine: {
    regular: number;
    low_caf: number;
    decaf: number;
    topDecafMethod: string | null;
  };
  frozenBagsCount: number;
  totalFreezeCycles: number;
  totalDaysFrozen: number;
  avgDaysRested: number | null;
  restAtOpen: DaySpread | null;
  daysToFinish: DaySpread | null;
  highlights: {
    firstBag: BagHighlight | null;
    latestBag: BagHighlight | null;
    heaviestBag: BagHighlight | null;
    smallestBag: BagHighlight | null;
    mostComplexBag: BagHighlight | null;
    longestRestedBag: BagHighlight | null;
    deepestFreezeBag: BagHighlight | null;
    fastestFinishBag: BagHighlight | null;
  };
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_FULL = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const GRAMS_PER_CUP = 15;
const ISO_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;

/** Rewind stays hidden until the earliest roast date is more than this many days ago. */
export const REWIND_MIN_DAYS = 30;

export function hasRewindHistory(firstRoast: string | null, today: string): boolean {
  const first = firstRoast ? ISO_PREFIX.exec(firstRoast) : null;
  const now = ISO_PREFIX.exec(today);
  if (!first || !now) return false;
  const days = (Date.UTC(+now[1], +now[2] - 1, +now[3]) - Date.UTC(+first[1], +first[2] - 1, +first[3])) / 86_400_000;
  return days > REWIND_MIN_DAYS;
}

export function isRewindSeason(today: string): boolean {
  const match = ISO_PREFIX.exec(today);
  if (!match) return false;
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month === 12 || (month === 1 && day <= 15);
}

export function rewindYearFor(today: string): number {
  const match = ISO_PREFIX.exec(today);
  if (!match) return new Date().getFullYear();
  const year = Number(match[1]);
  const month = Number(match[2]);
  return month === 1 ? year - 1 : year;
}

export function pastRewindYears(allBags: readonly Pick<Bag, "roast_date" | "created_at">[], today: string): number[] {
  const match = ISO_PREFIX.exec(today);
  const currentYear = match ? Number(match[1]) : new Date().getFullYear();
  const years = new Set<number>();
  for (const bag of allBags) {
    const y = bagYear(bag);
    if (y !== null && y < currentYear) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

export function bagAnchorDate(bag: Pick<Bag, "roast_date" | "created_at">): string | null {
  if (bag.roast_date && ISO_PREFIX.test(bag.roast_date)) return bag.roast_date;
  const match = ISO_PREFIX.exec(bag.created_at);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

function dayOfYear(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `Day ${Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1} of the year`;
}

export function bagYear(bag: Pick<Bag, "roast_date" | "created_at">): number | null {
  const anchor = bagAnchorDate(bag);
  if (!anchor) return null;
  return Number(anchor.slice(0, 4));
}

export function availableRewindYears(allBags: readonly Bag[], currentYear: number): number[] {
  const years = new Set<number>([currentYear]);
  for (const bag of allBags) {
    const y = bagYear(bag);
    if (y !== null && Number.isFinite(y)) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

function rankEntities(
  bags: readonly Bag[],
  pick: (bag: Bag) => { id: number; name: string } | null,
  limit: number,
): { top: RankedEntity[]; unique: number } {
  const total = Math.max(1, bags.length);
  const map = new Map<number, { id: number; name: string; bags: number; grams: number }>();
  for (const bag of bags) {
    const item = pick(bag);
    if (!item) continue;
    const prev = map.get(item.id) ?? { id: item.id, name: item.name, bags: 0, grams: 0 };
    prev.bags += 1;
    prev.grams += bag.amount_g;
    map.set(item.id, prev);
  }
  const sorted = [...map.values()].sort(
    (a, b) => b.bags - a.bags || b.grams - a.grams || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
  return {
    unique: sorted.length,
    top: sorted.slice(0, limit).map((e) => ({
      ...e,
      share: Math.round((e.bags / total) * 100),
    })),
  };
}

function rankTags(
  bags: readonly Bag[],
  pick: (bag: Bag) => readonly { id: number; name: string }[],
  limit: number,
): { top: RankedTag[]; unique: number } {
  const map = new Map<number, RankedTag>();
  for (const bag of bags) {
    for (const tag of pick(bag)) {
      const prev = map.get(tag.id) ?? { id: tag.id, name: tag.name, bags: 0 };
      prev.bags += 1;
      map.set(tag.id, prev);
    }
  }
  const sorted = [...map.values()].sort(
    (a, b) => b.bags - a.bags || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
  return { unique: sorted.length, top: sorted.slice(0, limit) };
}

function derivePersona(input: {
  totalBags: number;
  uniqueRoasters: number;
  flavorFamilies: FlavorFamilyEntry[];
  topProcesses: RankedTag[];
  decafShare: number;
}): PalatePersona {
  const dominant = input.flavorFamilies[0] ?? null;
  const topProcess = input.topProcesses[0]?.name.toLowerCase() ?? "";

  if (input.totalBags === 0) {
    return {
      title: "Fresh Ledger",
      summary: "No bags logged for this year yet. Add one to start your Rewind.",
      dominantFamily: null,
    };
  }

  if (input.decafShare >= 0.3 && input.totalBags >= 4) {
    return {
      title: "The All-Hours Brewer",
      summary: `${Math.round(input.decafShare * 100)}% of your bags were decaf or low-caf, so any hour was coffee hour.`,
      dominantFamily: dominant?.family ?? null,
    };
  }

  if (dominant) {
    switch (dominant.family) {
      case "pink":
      case "blue":
        return {
          title: "The Clarity Purist",
          summary: `${dominant.label} notes led ${plural(dominant.bags, "bag")}${topProcess.includes("washed") ? " with washed lots at the top" : ""}. You went for light, tea-like cups.`,
          dominantFamily: dominant.family,
        };
      case "yellow":
      case "orange":
        return {
          title: "The Bright-Cup Chaser",
          summary: `${dominant.label} notes anchored your year across ${plural(dominant.bags, "bag")} of bright, sweet coffee.`,
          dominantFamily: dominant.family,
        };
      case "red":
      case "purple":
        return {
          title: "The Fruit-Forward Hunter",
          summary: `${dominant.label} notes showed up in ${plural(dominant.bags, "bag")}, most of them juicy and loud.`,
          dominantFamily: dominant.family,
        };
      case "brown":
        return {
          title: "The Comfort Dialer",
          summary: `${dominant.label} notes led ${plural(dominant.bags, "bag")}: syrupy coffees you could drink every day.`,
          dominantFamily: dominant.family,
        };
      case "green":
        return {
          title: "The Botanical Explorer",
          summary: `${dominant.label} notes stood out in ${plural(dominant.bags, "bag")}.`,
          dominantFamily: dominant.family,
        };
    }
  }

  if (input.totalBags >= 5 && input.uniqueRoasters / input.totalBags >= 0.65) {
    return {
      title: "The Roaster Nomad",
      summary: `${plural(input.uniqueRoasters, "roaster")} across ${plural(input.totalBags, "bag")}. You rarely bought from the same roaster twice.`,
      dominantFamily: null,
    };
  }

  return {
    title: "The Steady Rotation",
    summary: `${plural(input.totalBags, "bag")} logged at a steady pace.`,
    dominantFamily: null,
  };
}

function deriveRoasterStyle(totalBags: number, uniqueRoasters: number, topRoaster: RankedEntity | undefined): string {
  if (!topRoaster || totalBags === 0) return "No roasters logged";
  if (totalBags >= 4 && topRoaster.share >= 35) return "Loyal regular";
  if (totalBags >= 5 && uniqueRoasters / totalBags >= 0.65) return "Restless explorer";
  return "Curated rotation";
}

export function buildRewind(
  allBags: readonly Bag[],
  year: number,
  weeklyGrams: number,
  currentYear: number = year,
): RewindReport {
  const availableYears = availableRewindYears(allBags, currentYear);
  const bags = allBags.filter((b) => bagYear(b) === year);

  const totalBags = bags.length;
  const totalGrams = bags.reduce((sum, b) => sum + b.amount_g, 0);
  const estimatedCups = Math.round(totalGrams / GRAMS_PER_CUP);
  const safeWeekly = Math.max(1, weeklyGrams);
  const avgBagGrams = totalBags ? Math.round(totalGrams / totalBags) : 0;

  const months: MonthBucket[] = MONTH_SHORT.map((label, idx) => ({
    month: idx + 1,
    label,
    fullLabel: MONTH_FULL[idx],
    bags: 0,
    grams: 0,
    items: [],
  }));
  for (const bag of bags) {
    const anchor = bagAnchorDate(bag);
    if (!anchor) continue;
    const m = Number(anchor.slice(5, 7));
    if (m >= 1 && m <= 12) {
      months[m - 1].bags += 1;
      months[m - 1].grams += bag.amount_g;
      months[m - 1].items.push({
        id: bag.id,
        name: bag.name,
        roaster: bag.roaster?.name ?? null,
        amount_g: bag.amount_g,
        date: anchor,
      });
    }
  }
  for (const bucket of months) {
    bucket.items.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }
  const activeMonths = months.filter((m) => m.bags > 0).length;
  const avgBagsPerActiveMonth = activeMonths > 0 ? Math.round((totalBags / activeMonths) * 10) / 10 : 0;

  const byRoastDate = new Map<string, { date: string; bags: number; grams: number }>();
  for (const bag of bags) {
    if (!bag.roast_date || !ISO_PREFIX.test(bag.roast_date)) continue;
    const prev = byRoastDate.get(bag.roast_date) ?? { date: bag.roast_date, bags: 0, grams: 0 };
    prev.bags += 1;
    prev.grams += bag.amount_g;
    byRoastDate.set(bag.roast_date, prev);
  }
  const busiestRoastDay =
    [...byRoastDate.values()]
      .filter((d) => d.bags >= 2)
      .sort((a, b) => b.bags - a.bags || b.grams - a.grams || a.date.localeCompare(b.date))[0] ?? null;
  const peakMonth =
    totalBags > 0
      ? [...months].sort((a, b) => b.bags - a.bags || b.grams - a.grams || a.month - b.month)[0]
      : null;

  const roasters = rankEntities(bags, (b) => b.roaster, 5);
  const roasterBagCounts = new Map<number, number>();
  for (const bag of bags) {
    if (bag.roaster) roasterBagCounts.set(bag.roaster.id, (roasterBagCounts.get(bag.roaster.id) ?? 0) + 1);
  }
  const oneOffRoasters = [...roasterBagCounts.values()].filter((c) => c === 1).length;
  const origins = rankEntities(bags, (b) => b.origin, 5);
  const processes = rankTags(bags, (b) => b.processing, 5);
  const varietals = rankTags(bags, (b) => b.varietals, 5);

  // A seeded shuffle, so the top roaster isn't always the first choice.
  const roasterTrivia: RoasterTriviaOption[] =
    roasters.top.length >= 3 && roasters.top[0].bags > roasters.top[1].bags
      ? (() => {
          const candidates = roasters.top.slice(0, 4).map(({ id, name, bags: count }) => ({ id, name, bags: count }));
          let seed = year * 31 + totalBags * 17 + candidates.length;
          for (let i = candidates.length - 1; i > 0; i--) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            const j = seed % (i + 1);
            [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
          }
          return candidates;
        })()
      : [];

  const seasonDefs: { season: SeasonPalate["season"]; months: Set<number> }[] = [
    { season: "Winter", months: new Set([12, 1, 2]) },
    { season: "Spring", months: new Set([3, 4, 5]) },
    { season: "Summer", months: new Set([6, 7, 8]) },
    { season: "Fall", months: new Set([9, 10, 11]) },
  ];
  const seasons: SeasonPalate[] = seasonDefs.map(({ season, months: mSet }) => {
    const seasonBags = bags.filter((b) => {
      const a = bagAnchorDate(b);
      return a ? mSet.has(Number(a.slice(5, 7))) : false;
    });
    const famCounts = new Map<Family, Set<number>>();
    for (const bag of seasonBags) {
      for (const note of bag.tasting_notes) {
        if (!note.family) continue;
        let set = famCounts.get(note.family);
        if (!set) {
          set = new Set<number>();
          famCounts.set(note.family, set);
        }
        set.add(bag.id);
      }
    }
    const topFam =
      [...famCounts.entries()].sort(
        (a, b) => b[1].size - a[1].size || FAMILY_LABEL[a[0]].localeCompare(FAMILY_LABEL[b[0]]),
      )[0]?.[0] ?? null;
    return {
      season,
      bags: seasonBags.length,
      dominantFamily: topFam,
      dominantLabel: topFam ? FAMILY_LABEL[topFam] : null,
    };
  });

  const noteMap = new Map<number, RankedNote>();
  const familyBagSets = new Map<Family, Set<number>>();
  for (const bag of bags) {
    for (const note of bag.tasting_notes) {
      const prev = noteMap.get(note.id) ?? { id: note.id, name: note.name, family: note.family, bags: 0 };
      prev.bags += 1;
      noteMap.set(note.id, prev);
      if (note.family) {
        let set = familyBagSets.get(note.family);
        if (!set) {
          set = new Set<number>();
          familyBagSets.set(note.family, set);
        }
        set.add(bag.id);
      }
    }
  }
  const allNotesSorted = [...noteMap.values()].sort(
    (a, b) => b.bags - a.bags || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
  const topNotes = allNotesSorted.slice(0, 10);

  const familyEntriesRaw = [...familyBagSets.entries()]
    .map(([family, bagIds]) => ({
      family,
      label: FAMILY_LABEL[family],
      bags: bagIds.size,
    }))
    .sort((a, b) => b.bags - a.bags || a.label.localeCompare(b.label));
  const totalFamilyHits = familyEntriesRaw.reduce((sum, f) => sum + f.bags, 0);
  const flavorFamilies: FlavorFamilyEntry[] = familyEntriesRaw.map((f) => ({
    ...f,
    share: totalFamilyHits > 0 ? Math.round((f.bags / totalFamilyHits) * 100) : 0,
  }));

  const states: Record<BagState, number> = { empty: 0, open: 0, sealed: 0, frozen: 0 };
  let regular = 0;
  let low_caf = 0;
  let decaf = 0;
  const decafMethods = new Map<string, number>();
  let frozenBagsCount = 0;
  let totalFreezeCycles = 0;
  let totalDaysFrozen = 0;
  const restedValues: number[] = [];

  for (const bag of bags) {
    states[bag.state] += 1;
    if (bag.caffeine === "regular") regular += 1;
    else if (bag.caffeine === "low_caf") low_caf += 1;
    else decaf += 1;
    if (bag.decaf_method) {
      decafMethods.set(bag.decaf_method, (decafMethods.get(bag.decaf_method) ?? 0) + 1);
    }
    if (bag.freezes.length > 0) {
      frozenBagsCount += 1;
      totalFreezeCycles += bag.freezes.length;
      totalDaysFrozen += bag.days_frozen;
    }
    // Rest on hand only means something for this year's Rewind; past years would be measured from today.
    if (year === currentYear && bag.days_rested !== null && bag.days_rested >= 0) {
      restedValues.push(bag.days_rested);
    }
  }

  const topDecafMethod =
    [...decafMethods.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  const avgDaysRested =
    restedValues.length >= 2
      ? Math.round(restedValues.reduce((sum, v) => sum + v, 0) / restedValues.length)
      : null;

  const byDate = [...bags]
    .map((bag) => ({ bag, date: bagAnchorDate(bag) ?? "" }))
    .filter((x) => x.date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.bag.id - b.bag.id);

  const firstEntry = byDate[0] ?? null;
  const lastEntry = byDate.length > 1 ? byDate[byDate.length - 1] : null;

  const byWeightDesc = [...bags].sort((a, b) => b.amount_g - a.amount_g || a.id - b.id);
  const heaviest = byWeightDesc[0] ?? null;
  const smallest =
    byWeightDesc.length > 1 && byWeightDesc[byWeightDesc.length - 1].amount_g < heaviest.amount_g
      ? byWeightDesc[byWeightDesc.length - 1]
      : null;

  const avgBagGrams = totalBags ? Math.round(totalGrams / totalBags) : 0;

  const months: MonthBucket[] = MONTH_SHORT.map((label, idx) => ({
    month: idx + 1,
    label,
    fullLabel: MONTH_FULL[idx],
    bags: 0,
    grams: 0,
    items: [],
  }));
  for (const bag of bags) {
    const anchor = bagAnchorDate(bag);
    if (!anchor) continue;
    const m = Number(anchor.slice(5, 7));
    if (m >= 1 && m <= 12) {
      months[m - 1].bags += 1;
      months[m - 1].grams += bag.amount_g;
      months[m - 1].items.push({
        id: bag.id,
        name: bag.name,
        roaster: bag.roaster?.name ?? null,
        amount_g: bag.amount_g,
        date: anchor,
      });
    }
  }
  for (const bucket of months) {
    bucket.items.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }
  const activeMonths = months.filter((m) => m.bags > 0).length;
  const avgBagsPerActiveMonth = activeMonths > 0 ? Math.round((totalBags / activeMonths) * 10) / 10 : 0;

  const byRoastDate = new Map<string, { date: string; bags: number; grams: number }>();
  for (const bag of bags) {
    if (!bag.roast_date || !ISO_PREFIX.test(bag.roast_date)) continue;
    const prev = byRoastDate.get(bag.roast_date) ?? { date: bag.roast_date, bags: 0, grams: 0 };
    prev.bags += 1;
    prev.grams += bag.amount_g;
    byRoastDate.set(bag.roast_date, prev);
  }
  const busiestRoastDay =
    [...byRoastDate.values()]
      .filter((d) => d.bags >= 2)
      .sort((a, b) => b.bags - a.bags || b.grams - a.grams || a.date.localeCompare(b.date))[0] ?? null;
  const peakMonth =
    totalBags > 0
      ? [...months].sort((a, b) => b.bags - a.bags || b.grams - a.grams || a.month - b.month)[0]
      : null;

  const roasters = rankEntities(bags, (b) => b.roaster, 5);
  const roasterBagCounts = new Map<number, number>();
  for (const bag of bags) {
    if (bag.roaster) roasterBagCounts.set(bag.roaster.id, (roasterBagCounts.get(bag.roaster.id) ?? 0) + 1);
  }
  const oneOffRoasters = [...roasterBagCounts.values()].filter((c) => c === 1).length;
  const origins = rankEntities(bags, (b) => b.origin, 5);
  const processes = rankTags(bags, (b) => b.processing, 5);
  const varietals = rankTags(bags, (b) => b.varietals, 5);

  // A seeded shuffle, so the top roaster isn't always the first choice.
  const roasterTrivia: RoasterTriviaOption[] =
    roasters.top.length >= 3 && roasters.top[0].bags > roasters.top[1].bags
      ? (() => {
          const candidates = roasters.top.slice(0, 4).map(({ id, name, bags: count }) => ({ id, name, bags: count }));
          let seed = year * 31 + totalBags * 17 + candidates.length;
          for (let i = candidates.length - 1; i > 0; i--) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            const j = seed % (i + 1);
            [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
          }
          return candidates;
        })()
      : [];

  const seasonDefs: { season: SeasonPalate["season"]; months: Set<number> }[] = [
    { season: "Winter", months: new Set([12, 1, 2]) },
    { season: "Spring", months: new Set([3, 4, 5]) },
    { season: "Summer", months: new Set([6, 7, 8]) },
    { season: "Fall", months: new Set([9, 10, 11]) },
  ];
  const seasons: SeasonPalate[] = seasonDefs.map(({ season, months: mSet }) => {
    const seasonBags = bags.filter((b) => {
      const a = bagAnchorDate(b);
      return a ? mSet.has(Number(a.slice(5, 7))) : false;
    });
    const famCounts = new Map<Family, Set<number>>();
    for (const bag of seasonBags) {
      for (const note of bag.tasting_notes) {
        if (!note.family) continue;
        let set = famCounts.get(note.family);
        if (!set) {
          set = new Set<number>();
          famCounts.set(note.family, set);
        }
        set.add(bag.id);
      }
    }
    const topFam =
      [...famCounts.entries()].sort(
        (a, b) => b[1].size - a[1].size || FAMILY_LABEL[a[0]].localeCompare(FAMILY_LABEL[b[0]]),
      )[0]?.[0] ?? null;
    return {
      season,
      bags: seasonBags.length,
      dominantFamily: topFam,
      dominantLabel: topFam ? FAMILY_LABEL[topFam] : null,
    };
  });

  const noteMap = new Map<number, RankedNote>();
  const familyBagSets = new Map<Family, Set<number>>();
  for (const bag of bags) {
    for (const note of bag.tasting_notes) {
      const prev = noteMap.get(note.id) ?? { id: note.id, name: note.name, family: note.family, bags: 0 };
      prev.bags += 1;
      noteMap.set(note.id, prev);
      if (note.family) {
        let set = familyBagSets.get(note.family);
        if (!set) {
          set = new Set<number>();
          familyBagSets.set(note.family, set);
        }
        set.add(bag.id);
      }
    }
  }
  const allNotesSorted = [...noteMap.values()].sort(
    (a, b) => b.bags - a.bags || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
  const topNotes = allNotesSorted.slice(0, 10);

  const familyEntriesRaw = [...familyBagSets.entries()]
    .map(([family, bagIds]) => ({
      family,
      label: FAMILY_LABEL[family],
      bags: bagIds.size,
    }))
    .sort((a, b) => b.bags - a.bags || a.label.localeCompare(b.label));
  const totalFamilyHits = familyEntriesRaw.reduce((sum, f) => sum + f.bags, 0);
  const flavorFamilies: FlavorFamilyEntry[] = familyEntriesRaw.map((f) => ({
    ...f,
    share: totalFamilyHits > 0 ? Math.round((f.bags / totalFamilyHits) * 100) : 0,
  }));

  const states: Record<BagState, number> = { empty: 0, open: 0, sealed: 0, frozen: 0 };
  let regular = 0;
  let low_caf = 0;
  let decaf = 0;
  const decafMethods = new Map<string, number>();
  let frozenBagsCount = 0;
  let totalFreezeCycles = 0;
  let totalDaysFrozen = 0;
  const restedValues: number[] = [];

  for (const bag of bags) {
    states[bag.state] += 1;
    if (bag.caffeine === "regular") regular += 1;
    else if (bag.caffeine === "low_caf") low_caf += 1;
    else decaf += 1;
    if (bag.decaf_method) {
      decafMethods.set(bag.decaf_method, (decafMethods.get(bag.decaf_method) ?? 0) + 1);
    }
    if (bag.freezes.length > 0) {
      frozenBagsCount += 1;
      totalFreezeCycles += bag.freezes.length;
      totalDaysFrozen += bag.days_frozen;
    }
    // Rest on hand only means something for this year's Rewind; past years would be measured from today.
    if (year === currentYear && bag.days_rested !== null && bag.days_rested >= 0) {
      restedValues.push(bag.days_rested);
    }
  }

  const topDecafMethod =
    [...decafMethods.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  const avgDaysRested =
    restedValues.length >= 2
      ? Math.round(restedValues.reduce((sum, v) => sum + v, 0) / restedValues.length)
      : null;

  const byDate = [...bags]
    .map((bag) => ({ bag, date: bagAnchorDate(bag) ?? "" }))
    .filter((x) => x.date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.bag.id - b.bag.id);

  const firstEntry = byDate[0] ?? null;
  const lastEntry = byDate.length > 1 ? byDate[byDate.length - 1] : null;

  const byWeightDesc = [...bags].sort((a, b) => b.amount_g - a.amount_g || a.id - b.id);
  const heaviest = byWeightDesc[0] ?? null;
  const medianG = byWeightDesc.length ? byWeightDesc[Math.floor(byWeightDesc.length / 2)].amount_g : 0;
  const smallestBagCandidate = byWeightDesc.length > 1 ? byWeightDesc[byWeightDesc.length - 1] : null;
  // Only a real outlier counts as a micro-lot.
  const smallest = smallestBagCandidate && smallestBagCandidate.amount_g < medianG * 0.75 ? smallestBagCandidate : null;

  const avgBagG = bags.length > 1 ? bags.reduce((n, b) => n + b.amount_g, 0) / bags.length : null;
  const versusAvgG = (g: number, word: "above" | "below") =>
    avgBagG !== null && Math.round(Math.abs(g - avgBagG)) > 0 ? `${formatGrams(Math.round(Math.abs(g - avgBagG)))} ${word} average` : "";

  const mostComplex =
    [...bags]
      .filter((b) => b.tasting_notes.length >= 2)
      .sort((a, b) => b.tasting_notes.length - a.tasting_notes.length || a.id - b.id)[0] ?? null;

  // Rest before opening; bags not opened yet count their rest so far, but only in this year's Rewind.
  const patience = (b: Bag) => b.rest_at_open ?? (year === currentYear && b.state !== "empty" ? b.days_rested : null);
  const patient = bags
    .map((bag) => ({ bag, days: patience(bag) }))
    .filter((x): x is { bag: Bag; days: number } => x.days !== null && x.days > 0);
  const avgPatience = patient.length > 1 ? patient.reduce((n, x) => n + x.days, 0) / patient.length : null;
  const longestRested =
    [...patient]
      .sort((a, b) => b.days - a.days || a.bag.id - b.bag.id)[0] ?? null;

  const deepestFreeze =
    [...bags]
      .filter((b) => b.days_frozen > 0)
      .sort((a, b) => b.days_frozen - a.days_frozen || b.freezes.length - a.freezes.length || a.id - b.id)[0] ?? null;

  const frozen = bags.filter((b) => b.days_frozen > 0);
  const avgFrozen = frozen.length > 1 ? frozen.reduce((n, b) => n + b.days_frozen, 0) / frozen.length : null;

  const opening = summarizeOpening(bags);
  const fastest = opening.fastest;

  const persona = derivePersona({
    totalBags,
    uniqueRoasters: roasters.unique,
    flavorFamilies,
    topProcesses: processes.top,
    decafShare: totalBags ? (decaf + low_caf) / totalBags : 0,
  });

  return {
    year,
    availableYears,
    totalBags,
    totalGrams,
    estimatedCups,
    weeklyGrams: safeWeekly,
    avgBagGrams,
    uniqueRoasters: roasters.unique,
    uniqueOrigins: origins.unique,
    uniqueTastingNotes: allNotesSorted.length,
    months,
    peakMonth,
    activeMonths,
    avgBagsPerActiveMonth,
    busiestRoastDay,
    topRoasters: roasters.top,
    oneOffRoasters,
    roasterTrivia,
    roasterStyle: deriveRoasterStyle(totalBags, roasters.unique, roasters.top[0]),
    topOrigins: origins.top,
    topProcesses: processes.top,
    topVarietals: varietals.top,
    flavorFamilies,
    seasons,
    topNotes,
    persona,
    states,
    caffeine: { regular, low_caf, decaf, topDecafMethod },
    frozenBagsCount,
    totalFreezeCycles,
    totalDaysFrozen,
    avgDaysRested,
    restAtOpen: opening.rest,
    daysToFinish: opening.finish,
    highlights: {
      firstBag: firstEntry
        ? {
            id: firstEntry.bag.id,
            name: firstEntry.bag.name,
            roaster: firstEntry.bag.roaster?.name ?? null,
            metric: formatDate(firstEntry.date),
            detail: dayOfYear(firstEntry.date),
          }
        : null,
      latestBag: lastEntry
        ? {
            id: lastEntry.bag.id,
            name: lastEntry.bag.name,
            roaster: lastEntry.bag.roaster?.name ?? null,
            metric: formatDate(lastEntry.date),
            detail: dayOfYear(lastEntry.date),
          }
        : null,
      heaviestBag: heaviest
        ? {
            id: heaviest.id,
            name: heaviest.name,
            roaster: heaviest.roaster?.name ?? null,
            metric: formatGrams(heaviest.amount_g),
            detail: versusAvgG(heaviest.amount_g, "above"),
          }
        : null,
      smallestBag: smallest
        ? {
            id: smallest.id,
            name: smallest.name,
            roaster: smallest.roaster?.name ?? null,
            metric: formatGrams(smallest.amount_g),
            detail: versusAvgG(smallest.amount_g, "below"),
          }
        : null,
      mostComplexBag: mostComplex
        ? {
            id: mostComplex.id,
            name: mostComplex.name,
            roaster: mostComplex.roaster?.name ?? null,
            metric: plural(mostComplex.tasting_notes.length, "note"),
            detail:
              mostComplex.tasting_notes.length > 4
                ? `${mostComplex.tasting_notes
                    .slice(0, 4)
                    .map((n) => n.name)
                    .join(", ")} +${mostComplex.tasting_notes.length - 4} more`
                : mostComplex.tasting_notes.map((n) => n.name).join(", "),
          }
        : null,
      longestRestedBag: longestRested
        ? {
            id: longestRested.bag.id,
            name: longestRested.bag.name,
            roaster: longestRested.bag.roaster?.name ?? null,
            metric: plural(longestRested.days, "day"),
            detail:
              avgPatience !== null && Math.round(longestRested.days - avgPatience) > 0
                ? `${plural(Math.round(longestRested.days - avgPatience), "day")} above average`
                : "",
          }
        : null,
      deepestFreezeBag: deepestFreeze
        ? {
            id: deepestFreeze.id,
            name: deepestFreeze.name,
            roaster: deepestFreeze.roaster?.name ?? null,
            metric: plural(deepestFreeze.days_frozen, "day"),
            detail:
              deepestFreeze.freezes.length > 1
                ? `Frozen across ${plural(deepestFreeze.freezes.length, "cycle")}`
                : avgFrozen !== null && Math.round(deepestFreeze.days_frozen - avgFrozen) > 0
                  ? `${plural(Math.round(deepestFreeze.days_frozen - avgFrozen), "day")} above average`
                  : "",
          }
        : null,
      fastestFinishBag: fastest
        ? {
            id: fastest.id,
            name: fastest.name,
            roaster: fastest.roaster?.name ?? null,
            metric: plural(fastest.days_open ?? 0, "day"),
            detail:
              opening.finish && Math.round(opening.finish.average - (fastest.days_open ?? 0)) > 0
                ? `${plural(Math.round(opening.finish.average - (fastest.days_open ?? 0)), "day")} faster than average`
                : "",
          }
        : null,
    },
  };
}

export function houseLotHeadline(report: Pick<RewindReport, "topRoasters" | "topOrigins" | "topProcesses" | "topVarietals">): string {
  const detail = [report.topProcesses[0]?.name, report.topVarietals[0]?.name].filter(Boolean).join(", ");
  return [report.topOrigins[0]?.name, detail].filter(Boolean).join(" / ") || report.topRoasters[0]?.name || "";
}

export function formatRewindText(report: RewindReport): string {
  const lines = [
    `Off Roast Rewind ${report.year}: ${report.persona.title}`,
    `${plural(report.totalBags, "bag")} / ${formatWeight(report.totalGrams)} / ~${report.estimatedCups.toLocaleString("en-US")} cups`,
  ];
  if (report.topRoasters[0]) {
    lines.push(`Top roaster: ${report.topRoasters[0].name} (${plural(report.topRoasters[0].bags, "bag")})`);
  }
  if (report.topOrigins[0]) {
    lines.push(`Top origin: ${report.topOrigins[0].name} (${plural(report.topOrigins[0].bags, "bag")})`);
  }
  if (report.topProcesses[0]) {
    lines.push(`Top process: ${report.topProcesses[0].name}`);
  }
  if (report.flavorFamilies[0]) {
    lines.push(`Top flavor family: ${report.flavorFamilies[0].label}`);
  }
  if (report.topNotes.length > 0) {
    lines.push(
      `Top notes: ${report.topNotes
        .slice(0, 5)
        .map((n) => n.name)
        .join(", ")}`,
    );
  }
  return lines.join("\n");
}
