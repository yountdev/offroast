import { plainPage } from "./plain-page";

/** A Worker variable, because a restore replaces everything in the database. */
export const inMaintenance = (env: { MAINTENANCE?: string }) => env.MAINTENANCE === "1";

const MESSAGE = "Off Roast is down for maintenance. Try again in a little while.";
const PAGE = plainPage("Down for maintenance", "<p>Off Roast will be back in a little while.</p>");

const HEADERS = {
  "Cache-Control": "no-store",
  "Retry-After": "600",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'",
};

/** Answers every request without touching the database, in the shape each caller expects. */
export function maintenanceResponse(request: Request): Response {
  const { pathname } = new URL(request.url);
  const init = { status: 503, headers: HEADERS };
  if (pathname.startsWith("/_actions/"))
    return Response.json(
      { type: "AstroActionError", code: "SERVICE_UNAVAILABLE", message: MESSAGE, status: 503 },
      init,
    );
  if (pathname.startsWith("/api/"))
    return Response.json({ error: { code: "SERVICE_UNAVAILABLE", message: MESSAGE } }, init);
  return new Response(PAGE, { status: 503, headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" } });
}
