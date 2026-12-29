/** Public server-rendered documentation and legal pages readable by anyone, signed in or not. */
export const OPEN_PAGES = new Set(["/changelog", "/privacy", "/terms"]);

export function isHelpPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return normalized === "/help" || normalized.startsWith("/help/");
}

export function isInternalRoute(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return normalized === "/queue" || normalized === "/in" || normalized.startsWith("/in/");
}

export function signedInRewritePath(pathname: string): string | null {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  if (normalized === "/") return "/queue";
  if ((isHelpPath(normalized) && !normalized.endsWith(".md")) || OPEN_PAGES.has(normalized)) {
    return `/in${normalized}`;
  }
  return null;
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
