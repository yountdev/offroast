import { SETTINGS_GROUPS } from "../components/settings/pages";

export const queueViews = ["all", "open", "sealed", "frozen"] as const;
const settings = SETTINGS_GROUPS.flatMap((group) => group.pages.map((page) => page.href));
const path = (url: URL) => url.pathname.replace(/\/+$/, "") || "/";
const section = (pathname: string) =>
  pathname === "/help" || pathname.startsWith("/help/") ? "help" : pathname.startsWith("/settings") ? "settings" : "app";

// Page content always swaps instantly; only the tab and sidebar markers glide, and only within a section.
export function pageMotion(from: URL, to: URL) {
  const a = path(from);
  const b = path(to);
  if (a === b && from.search === to.search) return "none";
  if (section(a) !== section(b)) return "none";
  return settings.includes(a) && settings.includes(b) ? "settings" : "markers";
}
