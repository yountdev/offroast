export interface BagTitleFields {
  name?: string | null;
  roaster?: { name: string } | string | null;
  origin?: { name: string } | string | null;
  region?: string | null;
  producer?: string | null;
  farm?: string | null;
  processing?: readonly ({ name: string } | string)[];
  varietals?: readonly ({ name: string } | string)[];
}

const textOf = (value: { name: string } | string | null | undefined): string => {
  if (!value) return "";
  return (typeof value === "string" ? value : value.name).trim();
};

const listOf = (items: readonly ({ name: string } | string)[] | undefined): string[] =>
  (items ?? []).map((item) => (typeof item === "string" ? item : item.name).trim()).filter(Boolean);

/** True when the bag has enough identifying fields to be saved without a Name. */
export function hasBagIdentity(bag: BagTitleFields): boolean {
  return Boolean(
    textOf(bag.name) ||
      textOf(bag.origin) ||
      listOf(bag.processing).length > 0 ||
      listOf(bag.varietals).length > 0 ||
      textOf(bag.roaster) ||
      textOf(bag.region) ||
      textOf(bag.producer) ||
      textOf(bag.farm),
  );
}

/** True when this bag renders its stored explicit name rather than a composed title. */
export function usesExplicitName(bag: BagTitleFields, coffeeNameEnabled = true): boolean {
  return coffeeNameEnabled && textOf(bag.name).length > 0;
}

function composeTitle(bag: BagTitleFields): { text: string; usedExtra: boolean; usedRoaster: boolean } {
  const origin = textOf(bag.origin);
  const processes = listOf(bag.processing);
  const varietals = listOf(bag.varietals);
  const extra = textOf(bag.region) || textOf(bag.farm) || textOf(bag.producer);

  const processPart = processes.join(", ");
  const varietyPart = varietals.join(", ");

  if (!processPart && !varietyPart && origin && extra) {
    return { text: `${origin}, ${extra}`, usedExtra: true, usedRoaster: false };
  }

  const core = [processPart, origin, varietyPart].filter(Boolean).join(" ");
  if (core) return { text: core, usedExtra: false, usedRoaster: false };

  if (extra) return { text: extra, usedExtra: true, usedRoaster: false };

  const roaster = textOf(bag.roaster);
  if (roaster) return { text: roaster, usedExtra: false, usedRoaster: true };

  return { text: textOf(bag.name) || "Untitled bag", usedExtra: false, usedRoaster: false };
}

/** Composed title from structured fields: "[Process] [Origin] [Variety]", with clean fallbacks. */
export function composedBagTitle(bag: BagTitleFields): string {
  return composeTitle(bag).text;
}

/** Display title for a bag when the roaster is shown separately (cards, table rows, page headings). */
export function bagTitle(bag: BagTitleFields, coffeeNameEnabled = true): string {
  if (usesExplicitName(bag, coffeeNameEnabled)) return textOf(bag.name);
  return composedBagTitle(bag);
}

/** Standalone bag label: prefaces the title with the roaster whenever the roaster isn't shown separately. */
export function bagFullTitle(bag: BagTitleFields, coffeeNameEnabled = true): string {
  const title = bagTitle(bag, coffeeNameEnabled);
  const roaster = textOf(bag.roaster);
  if (!roaster) return title;
  const lowerTitle = title.toLocaleLowerCase();
  const lowerRoaster = roaster.toLocaleLowerCase();
  if (lowerTitle === lowerRoaster || lowerTitle.startsWith(`${lowerRoaster} `)) return title;
  return `${roaster} ${title}`;
}

/** Secondary metadata line under the bag title ("Roaster / Origin" when named; omits Origin when composed). */
export function bagSubtitle(
  bag: BagTitleFields,
  coffeeNameEnabled = true,
  options?: { includeRegion?: boolean },
): string {
  const roaster = textOf(bag.roaster);
  const origin = textOf(bag.origin);

  if (usesExplicitName(bag, coffeeNameEnabled)) {
    return [roaster, origin].filter(Boolean).join(" / ");
  }

  const composed = composeTitle(bag);
  const parts: string[] = [];
  if (roaster && !composed.usedRoaster) {
    parts.push(roaster);
  }
  if (options?.includeRegion) {
    const extra = textOf(bag.region) || textOf(bag.farm);
    if (extra && !composed.usedExtra) parts.push(extra);
  }
  return parts.join(" / ");
}

/** Primary link text for the desktop table's Origin / Roaster column when Coffee name is off. */
export function bagTablePrimary(bag: BagTitleFields): { text: string; usedRoaster: boolean } {
  const origin = textOf(bag.origin);
  if (origin) return { text: origin, usedRoaster: false };

  const extra = textOf(bag.region) || textOf(bag.farm) || textOf(bag.producer);
  if (extra) return { text: extra, usedRoaster: false };

  const fallback = [listOf(bag.processing).join(", "), listOf(bag.varietals).join(", ")].filter(Boolean).join(" ");
  if (fallback) return { text: fallback, usedRoaster: false };

  const roaster = textOf(bag.roaster);
  if (roaster) return { text: roaster, usedRoaster: true };

  return { text: textOf(bag.name) || "Untitled bag", usedRoaster: false };
}
