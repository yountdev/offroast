export type ListKey = "roasters" | "origins" | "processing" | "varietal" | "tasting_note";
export type SettingsPage = "general" | "rest" | "prices" | ListKey | "account";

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

export const SETTINGS_GROUPS: { label: string | null; pages: { key: SettingsPage; href: string; label: string }[] }[] =
  [
    { label: null, pages: [{ key: "account", href: "/settings/account", label: "Account" }] },
    {
      label: "Preferences",
      pages: [
        { key: "general", href: "/settings/general", label: "General" },
        { key: "rest", href: "/settings/rest", label: "Rest" },
        { key: "prices", href: "/settings/prices", label: "Prices" },
      ],
    },
    {
      label: "Lists",
      pages: (Object.keys(LIST_PAGES) as ListKey[]).map((key) => ({
        key,
        href: LIST_PAGES[key].href,
        label: LIST_PAGES[key].label,
      })),
    },
  ];

/** Sections that were on /settings before each page had its own address. The rest are on Account. */
const MOVED: Record<string, string> = {
  brewing: "/settings/general#brewing",
  display: "/settings/general#display",
  charts: "/settings/general#charts",
  rewind: "/settings/general#rewind",
  rest: "/settings/rest",
  prices: "/settings/prices",
  "rest-roasters": "/settings/roasters",
};

/** Where a link to /settings leads now. */
export function settingsTarget(search: string, hash: string) {
  const section = hash.slice(1);
  if (section === "tags") return `/settings/tags${search}`;
  return Object.hasOwn(MOVED, section) ? MOVED[section] : `/settings/account${hash}`;
}
