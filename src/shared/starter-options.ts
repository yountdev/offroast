import { foldText } from "./text-values";

/** Common choices the bag form suggests. They're saved only once a bag uses them. */
export const STARTER_OPTIONS = {
  origins: [
    "Bolivia",
    "Brazil",
    "Burundi",
    "China",
    "Colombia",
    "Costa Rica",
    "Ecuador",
    "El Salvador",
    "Ethiopia",
    "Guatemala",
    "Honduras",
    "Indonesia",
    "Kenya",
    "Mexico",
    "Nicaragua",
    "Panama",
    "Peru",
    "Rwanda",
    "Tanzania",
    "Yemen",
  ],
  processing: [
    "Washed",
    "Natural",
    "Honey",
    "Anaerobic",
    "Carbonic Maceration",
    "Coferment",
    "Thermal Shock",
    "Wet-hulled",
  ],
  varietals: [
    "Bourbon",
    "Pink Bourbon",
    "Red Bourbon",
    "Yellow Bourbon",
    "Castillo",
    "Catuai",
    "Caturra",
    "Chiroso",
    "Gesha",
    "Heirloom",
    "Landrace",
    "Maragogipe",
    "Mundo Novo",
    "Pacamara",
    "Ruiru 11",
    "Sidra",
    "SL-28",
    "SL-34",
    "Typica",
    "Typica Mejorado",
  ],
};

const squash = (name: string) =>
  foldText(name)
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, "");

const SAME_AS: Record<string, string> = {
  geisha: "gesha",
  cofermented: "coferment",
  cofermentation: "coferment",
  gilingbasah: "wethulled",
  maragogype: "maragogipe",
};

/** Equal for spellings of the same thing, such as SL28 and SL-28, or Geisha and Gesha. */
export function spellingKey(name: string) {
  const key = squash(name);
  return SAME_AS[key] ?? key;
}

/** The person's own entries, then the suggestions they don't already have under any spelling. */
export function withStarters<T extends { name: string }>(
  own: T[],
  starters: string[],
): (T | { name: string; suggested: true })[] {
  const have = new Set(own.map((o) => spellingKey(o.name)));
  return [
    ...own,
    ...starters.filter((name) => !have.has(spellingKey(name))).map((name) => ({ name, suggested: true as const })),
  ];
}
