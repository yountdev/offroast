/** Public server-rendered documentation and legal pages readable by anyone, signed in or not. */
export const OPEN_PAGES = new Set(["/changelog", "/privacy", "/terms"]);

export function isHelpPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return normalized === "/help" || normalized.startsWith("/help/");
}

export function isPublicRoute(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  let pathname: string;
  try {
    const url = new URL(path, "https://offroast.invalid");
    if (url.origin !== "https://offroast.invalid") return false;
    pathname = url.pathname;
  } catch {
    return false;
  }
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return isHelpPath(normalized) || OPEN_PAGES.has(normalized);
}
