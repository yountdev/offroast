export type ListKey = "roasters" | "origins" | "processing" | "varietal" | "tasting_note";
export type SettingsPage = "bags" | "rest" | "prices" | "lists" | "app" | "data" | "account";

export const LIST_PAGES: Record<ListKey, { href: string; label: string; singular: string; intro: string }> = {
  roasters: {
    href: "/settings/roasters",
    label: "Roasters",
    singular: "roaster",
    intro: "Select a roaster to rename, merge or set its minimum rest.",
  },
  origins: {
    href: "/settings/origins",
    label: "Origins",
    singular: "origin",
    intro: "Select an origin to rename or merge it.",
  },
  processing: {
    href: "/settings/processes",
    label: "Processes",
    singular: "process",
    intro: "Select a process to rename or merge it.",
  },
  varietal: {
    href: "/settings/varieties",
    label: "Varieties",
    singular: "variety",
    intro: "Select a variety to rename or merge it.",
  },
  tasting_note: {
    href: "/settings/notes",
    label: "Tasting notes",
    singular: "tasting note",
    intro: "Select a note to rename it or pick its flavor family. The family sets the note’s color.",
  },
};

type MenuPage = { key: SettingsPage; href: string; label: string; icon: string };

export const SETTINGS_GROUPS: { label: string; pages: MenuPage[] }[] = [
  {
    label: "Coffee",
    pages: [
      { key: "bags", href: "/settings/bags", label: "Bags", icon: "coffee-bean" },
      { key: "rest", href: "/settings/rest", label: "Rest windows", icon: "hourglass" },
      { key: "prices", href: "/settings/prices", label: "Prices", icon: "currency-dollar" },
      { key: "lists", href: LIST_PAGES.roasters.href, label: "Coffee lists", icon: "list-bullets" },
    ],
  },
  {
    label: "App and account",
    pages: [
      { key: "app", href: "/settings/app", label: "App preferences", icon: "sliders-horizontal" },
      { key: "data", href: "/settings/data", label: "Data", icon: "database" },
      { key: "account", href: "/settings/account", label: "Account", icon: "user-circle" },
    ],
  },
];

/** Every address that shows the Settings menu. */
export const SETTINGS_PATHS = [
  "/settings",
  ...SETTINGS_GROUPS.flatMap((g) => g.pages.map((p) => p.href)),
  ...Object.values(LIST_PAGES).map((p) => p.href),
];

/** Sections that have moved, from /settings, /settings/general or /settings/account. */
const MOVED: Record<string, string> = {
  brewing: "/settings/bags#queue",
  display: "/settings/bags#display",
  charts: "/settings/app#charts",
  rewind: "/settings/app#rewind",
  keyboard: "/settings/app#keyboard",
  export: "/settings/data#export",
  deleted: "/settings/data#deleted",
  rest: "/settings/rest",
  prices: "/settings/prices",
  "rest-roasters": "/settings/roasters",
};

/** Where an old link to a section leads now, or null to stay on the Settings menu. */
export function settingsTarget(search: string, hash: string) {
  const section = hash.slice(1);
  if (!section) return null;
  if (section === "tags") return `/settings/tags${search}`;
  return Object.hasOwn(MOVED, section) ? MOVED[section] : `/settings/account${hash}`;
}
