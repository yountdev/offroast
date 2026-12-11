import type { Bag } from "../../lib/db/bags";
import type { Options } from "../../lib/db/options";
import { FAMILY_TONE } from "../../lib/ui";
import type { CaffeineLevel } from "../../shared/schemas";

export interface PickerOption {
  name: string;
  tone?: string | null;
}

export interface PickerLists {
  roasters: PickerOption[];
  origins: PickerOption[];
  sources: PickerOption[];
  processing: PickerOption[];
  varietals: PickerOption[];
  tasting_notes: PickerOption[];
}

export interface BagValues {
  name: string;
  state: "sealed" | "open" | "empty";
  caffeine: CaffeineLevel;
  decaf_method: string | null;
  low_caf_reason: string | null;
  product_url: string | null;
  roaster: string | null;
  origin: string | null;
  source: string | null;
  amount_g: number;
  roast_date: string | null;
  processing: string[];
  varietals: string[];
  tasting_notes: string[];
}

export function pickerLists(options: Options): PickerLists {
  const plain = (list: { name: string }[]) => list.map(({ name }) => ({ name }));
  const tags = (kind: string) =>
    options.tags.filter((t) => t.kind === kind).map(({ name, family }) => ({ name, tone: family ? FAMILY_TONE[family] : null }));
  return {
    roasters: plain(options.roasters),
    origins: plain(options.origins),
    sources: plain(options.sources),
    processing: tags("processing"),
    varietals: tags("varietal"),
    tasting_notes: tags("tasting_note"),
  };
}

export const NEW_BAG: BagValues = {
  name: "",
  state: "sealed",
  caffeine: "regular",
  decaf_method: null,
  low_caf_reason: null,
  product_url: null,
  roaster: null,
  origin: null,
  source: null,
  amount_g: 100,
  roast_date: null,
  processing: [],
  varietals: [],
  tasting_notes: [],
};

export function bagValues(bag: Bag): BagValues {
  const names = (list: { name: string }[]) => list.map((t) => t.name);
  return {
    name: bag.name,
    state: bag.state === "frozen" ? "sealed" : bag.state,
    caffeine: bag.caffeine,
    decaf_method: bag.decaf_method,
    low_caf_reason: bag.low_caf_reason,
    product_url: bag.product_url,
    roaster: bag.roaster?.name ?? null,
    origin: bag.origin?.name ?? null,
    source: bag.source?.name ?? null,
    amount_g: bag.amount_g,
    roast_date: bag.roast_date,
    processing: names(bag.processing),
    varietals: names(bag.varietals),
    tasting_notes: names(bag.tasting_notes),
  };
}
