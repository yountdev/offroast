export const BAG_STATES = ["sealed", "frozen", "open", "empty"] as const;
export const CAFFEINE_LEVELS = ["regular", "low_caf", "decaf"] as const;
export const TAG_KINDS = ["processing", "varietal", "tasting_note"] as const;
/** In rainbow order by the color each one shows, then brown and gray. Lists, menus and Rewind's flavor bar all follow it. */
export const FAMILIES = [
  "pink",
  "red",
  "yellow",
  "stone",
  "tropical",
  "green_fruit",
  "green",
  "purple",
  "brown",
  "sweet",
] as const;
export const OPTION_TABLES = ["roasters", "origins", "tags"] as const;

export type CaffeineLevel = (typeof CAFFEINE_LEVELS)[number];
export type TagKind = (typeof TAG_KINDS)[number];
export type Family = (typeof FAMILIES)[number];
export type OptionTable = (typeof OPTION_TABLES)[number];

/** Where a note saved as Orchard fruit (`orange`) belongs now, by the first of these its name contains. That family once held oranges and mangoes too. */
export const ORCHARD: readonly (readonly [Family, readonly string[]])[] = [
  ["red", ["watermelon", "tree tomato"]],
  ["green_fruit", ["green apple", "honeydew", "kiwi"]],
  [
    "tropical",
    [
      "pineapple",
      "mango",
      "papaya",
      "passion",
      "guava",
      "lychee",
      "banana",
      "coconut",
      "tamarind",
      "starfruit",
      "star fruit",
      "melon",
      "canteloupe",
      "cantaloupe",
      "tropical",
    ],
  ],
  [
    "yellow",
    [
      "orange",
      "mandarin",
      "tangerine",
      "clementine",
      "satsuma",
      "tangelo",
      "kumquat",
      "grapefruit",
      "marmalade",
      "citrus",
      "lemon",
      "lime",
    ],
  ],
  ["stone", ["peach", "apricot", "nectarine", "stone fruit", "georgia fuzzy"]],
  ["red", ["apple"]],
  ["green_fruit", ["pear", "grape", "chasselas", "quince"]],
];

/** The family a stored value means now. `blue` was Tea, which joined Tea & herbal, `orange` was Orchard fruit, and a value this code doesn't know is no family. */
export function readFamily(value: unknown, name = ""): Family | null {
  if (value === "blue") return "green";
  if (value === "orange")
    return ORCHARD.find(([, parts]) => parts.some((part) => name.toLowerCase().includes(part)))?.[0] ?? null;
  return FAMILIES.find((f) => f === value) ?? null;
}
