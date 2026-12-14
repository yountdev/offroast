export type ListKey = "roasters" | "origins" | "processing" | "varietal" | "tasting_note";
export type SettingsPage = "tracking" | "rest" | "prices" | ListKey | "account";

export const LIST_PAGES: Record<ListKey, { href: string; label: string; singular: string; intro: string }> = {
  roasters: {
    href: "/settings/roasters",
    label: "Roasters",
    singular: "roaster",
    intro: "Select a roaster to rename, merge or set its minimum rest.",
  },
  origins: { href: "/settings/origins", label: "Origins", singular: "origin", intro: "Select an origin to rename or merge it." },
  processing: { href: "/settings/processes", label: "Processes", singular: "process", intro: "Select a process to rename or merge it." },
  varietal: { href: "/settings/varieties", label: "Varieties", singular: "variety", intro: "Select a variety to rename or merge it." },
  tasting_note: {
    href: "/settings/notes",
    label: "Tasting notes",
    singular: "tasting note",
    intro: "Select a note to rename it or pick its flavor family. The family sets the note’s color.",
  },
};

export const SETTINGS_GROUPS: { label: string | null; pages: { key: SettingsPage; href: string; label: string }[] }[] = [
  {
    label: "Preferences",
    pages: [
      { key: "tracking", href: "/settings", label: "Tracking" },
      { key: "rest", href: "/settings/rest", label: "Rest" },
      { key: "prices", href: "/settings/prices", label: "Prices" },
    ],
  },
  {
    label: "Lists",
    pages: (Object.keys(LIST_PAGES) as ListKey[]).map((key) => ({ key, href: LIST_PAGES[key].href, label: LIST_PAGES[key].label })),
  },
  { label: null, pages: [{ key: "account", href: "/settings/account", label: "Account" }] },
];
