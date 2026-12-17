export const BAG_STATES = ["sealed", "frozen", "open", "empty"] as const;
export const CAFFEINE_LEVELS = ["regular", "low_caf", "decaf"] as const;
export const TAG_KINDS = ["processing", "varietal", "tasting_note"] as const;
export const FAMILIES = ["pink", "red", "orange", "yellow", "blue", "green", "purple", "brown"] as const;
export const OPTION_TABLES = ["roasters", "origins", "tags"] as const;

export type CaffeineLevel = (typeof CAFFEINE_LEVELS)[number];
export type TagKind = (typeof TAG_KINDS)[number];
export type Family = (typeof FAMILIES)[number];
export type OptionTable = (typeof OPTION_TABLES)[number];
