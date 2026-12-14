export const TOP_LINKS = [
  { href: "/", label: "Queue" },
  { href: "/board", label: "Board" },
  { href: "/all", label: "History" },
  { href: "/roasters", label: "Roasters" },
  { href: "/stats", label: "Stats" },
] as const;

export const TABS = [
  { href: "/", label: "Queue", icon: "coffee-bean" },
  { href: "/board", label: "Board", icon: "kanban" },
  { href: "/all", label: "History", icon: "clock-counter-clockwise" },
] as const;

export const MORE_LINKS = [
  { href: "/roasters", label: "Roasters", icon: "storefront" },
  { href: "/stats", label: "Stats", icon: "chart-bar" },
  { href: "/settings", label: "Settings", icon: "gear" },
] as const;

export const MAIN_CLASS =
  "mx-auto max-w-[76rem] px-5 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] outline-none md:pb-12";

export function normalizePath(path: string) {
  return path.replace(/\/+$/, "") || "/";
}

export function isOn(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

export function currentFor(path: string, href: string) {
  return isOn(path, href) ? ("page" as const) : undefined;
}
