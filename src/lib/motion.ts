import { SETTINGS_GROUPS } from "../components/settings/pages";

export const queueViews = ["all", "open", "sealed", "frozen"] as const;
const settings = SETTINGS_GROUPS.flatMap((group) => group.pages.map((page) => page.href));
const path = (url: URL) => url.pathname.replace(/\/+$/, "") || "/";
const detail = (pathname: string) => /^\/(bags|orders)\//.test(pathname);
const section = (pathname: string) =>
  pathname === "/help" || pathname.startsWith("/help/") ? "help" : pathname.startsWith("/settings") ? "settings" : "app";

function direction(order: readonly string[], from: string, to: string) {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0 || a === b) return "fade";
  return b > a ? "left" : "right";
}

export function pageMotion(from: URL, to: URL, desktop: boolean, back: boolean) {
  const a = path(from);
  const b = path(to);
  if (a === b && from.search === to.search) return { target: "main", motion: "none" };
  // Settings, Help and the main app are separate places, so moving between them is instant.
  if (section(a) !== section(b)) return { target: "main", motion: "none" };
  if (a === "/" && b === "/") {
    const view = (url: URL) => url.searchParams.get("view") || "all";
    return { target: "[data-results]", motion: direction(queueViews, view(from), view(to)) };
  }
  if (a === "/all" && b === a) return { target: "[data-results]", motion: "fade" };
  if (settings.includes(a) && settings.includes(b)) {
    const way = direction(settings, a, b);
    // Desktop sections read as one long page that scrolls to the next; the mobile tab row slides sideways.
    if (desktop) return { target: "[data-settings-panel]", motion: way === "left" ? "next" : way === "right" ? "previous" : way };
    return { target: "[data-settings-panel]", motion: way };
  }
  if (b === "/add") return { target: "main", motion: "open" };
  if (a === "/add") return { target: "main", motion: "close" };
  if (detail(a) && detail(b)) return { target: "main", motion: back ? "right" : "left" };
  if (detail(b)) return { target: "main", motion: "left" };
  if (detail(a)) return { target: "main", motion: "right" };
  // Top-level sections are separate places, not a sequence, so they fade without direction.
  return { target: "main", motion: "fade" };
}
