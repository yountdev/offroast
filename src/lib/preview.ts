import type { SignupMode } from "./auth/users";
import { plainPage } from "./plain-page";

/** Fixed values for pages that would otherwise read them from the database. */
export interface PreviewState {
  signups: SignupMode;
  /** Shows the page people get when sign-ups are open but the day's emails have run out. */
  paused: boolean;
  /** Which version of /login/email to show. */
  emailLink: "sign-in" | "code" | "expired" | "missing" | "refused";
  newAccount: boolean;
}

/** Says that a plain page is part of a preview. Empty in a normal build. */
export const PREVIEW_NOTE = __DEMO_PREVIEW__ ? `<p style="margin:0;padding:.75rem 1.25rem;background:light-dark(#9a4a1f,#e08a55);color:light-dark(#fff,#121110);font-weight:600">Preview of PR #${__DEMO_PREVIEW__.pr}, not the live site</p>` : "";

const PAGES = /^\/(?:login|login\/email|signup|changelog|privacy|terms|help(?:\/[^/]+)?|r\/[^/]+)?$/;
const MESSAGE = "This is a preview, so nothing was sent or saved.";

/** A preview has the flag and no database. The live site has the opposite, and builds without PREVIEW_PR, which leaves this code out. */
export const isPreview = (env: object) => "PREVIEW" in env && env.PREVIEW === "1" && !("DB" in env);

export function previewState(params: URLSearchParams): PreviewState {
  const signups = params.get("signups");
  const link = params.get("link");
  return {
    signups: signups === "closed" || signups === "invite" ? signups : "open",
    paused: signups === "paused",
    emailLink: link === "sign-in" || link === "code" || link === "expired" || link === "refused" ? link : "missing",
    newAccount: params.has("new"),
  };
}

/** The answer to any request that isn't for a page a preview can show, or null. */
export function previewAnswer(request: Request, path: string): Response | null {
  if (path === "/_actions" || path.startsWith("/_actions/")) {
    return Response.json({ type: "AstroActionError", code: "FORBIDDEN", message: MESSAGE, status: 403 }, { status: 403 });
  }
  if (path === "/api" || path.startsWith("/api/")) return Response.json({ error: { code: "FORBIDDEN", message: MESSAGE } }, { status: 403 });
  if (request.method !== "GET" && request.method !== "HEAD") {
    const page = plainPage("This is a preview", '<p>Nothing was sent or saved.</p><nav aria-label="Preview"><a href="/login">Back to sign-in</a><a href="/demo">Try the demo</a></nav>', PREVIEW_NOTE);
    return new Response(page, { status: 403, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  // The signed-in pages need an account. The demo has its own version of most of them.
  return PAGES.test(path) ? null : new Response(null, { status: 302, headers: { Location: "/demo" } });
}
