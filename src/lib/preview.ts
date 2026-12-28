import type { SignupMode } from "./auth/users";
import { plainPage } from "./plain-page";

/** Fixed values for pages that would otherwise read them from the database. */
export interface PreviewState {
  signups: SignupMode;
  /** Shows the page people get when sign-ups are open but the day's emails have run out. */
  paused: boolean;
  /** Which version of /login/email or /signup/email to show. */
  emailLink: "sign-in" | "other-browser" | "code" | "expired" | "missing" | "refused" | "error";
  newAccount: boolean;
}

/** Says that a plain page is part of a preview. Empty in a normal build. */
export const PREVIEW_NOTE = __DEMO_PREVIEW__
  ? `<p style="margin:0;padding:.75rem 1.25rem;background:light-dark(#9a4a1f,#e08a55);color:light-dark(#fff,#121110);font-weight:600">Preview of PR #${__DEMO_PREVIEW__.pr}, not the live site</p>`
  : "";

const PAGES =
  /^\/(?:login|login\/email|signup|signup\/email|account-deleted|changelog|privacy|terms|help(?:\/[^/]+)?|r\/[^/]+)?$/;
const MESSAGE = "This is a preview, so nothing was sent or saved.";

/** Opens the app as the sample member, and says whose copy of the bags to use. It isn't a session, and the live site never reads it. */
export const MEMBER_COOKIE = "preview_member";

/** Only the random IDs that previews give out. */
export const previewVisitor = (cookie: string | undefined) =>
  cookie && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(cookie) ? cookie : null;

/** What the sample member can do. Signing in, passkeys, email and deleting the account stay off. */
const MEMBER_ACTIONS =
  /^(?:(?:bags|notes|options|stats|settings|pricing)\.\w+|account\.setTimeZone|auth\.(?:passkeys|passkeyAccount))$/;

/** A preview has the flag and nothing real attached. The live site has the opposite, and builds without PREVIEW_PR, which leaves this code out. */
export const isPreview = (env: object) =>
  "PREVIEW" in env && env.PREVIEW === "1" && !["DB", "BACKUPS", "EMAIL"].some((name) => name in env);

export function previewState(params: URLSearchParams): PreviewState {
  const signups = params.get("signups");
  const link = params.get("link");
  return {
    signups: signups === "closed" || signups === "invite" ? signups : "open",
    paused: signups === "paused",
    emailLink:
      link === "sign-in" ||
      link === "other-browser" ||
      link === "code" ||
      link === "expired" ||
      link === "refused" ||
      link === "error"
        ? link
        : "missing",
    newAccount: params.has("new"),
  };
}

/** Whether to show the app to the sample member. Following any link into the app is enough to start. */
export function isSampleMember(request: Request, path: string, params: URLSearchParams, returning: boolean) {
  // Lets the homepage links in the pull request comment work after the app has been opened.
  if (path === "/" && params.has("signups")) return false;
  if (returning) return true;
  const opening = params.has("member") || !(PAGES.test(path) || /^\/(?:api|_actions)(?:\/|$)/.test(path));
  return opening && (request.method === "GET" || request.method === "HEAD");
}

/** The answer to any request that isn't for a page or action a preview has, or null. */
export function previewAnswer(request: Request, path: string, member: boolean): Response | null {
  const read = request.method === "GET" || request.method === "HEAD";
  if (member && request.method === "POST" && MEMBER_ACTIONS.test(path.replace("/_actions/", ""))) return null;
  if (member && read && (path === "/api/export" || /^\/api\/bags\/\d+\/image$/.test(path))) return null;
  if (path === "/_actions" || path.startsWith("/_actions/")) {
    return Response.json(
      { type: "AstroActionError", code: "FORBIDDEN", message: MESSAGE, status: 403 },
      { status: 403 },
    );
  }
  if (path === "/api" || path.startsWith("/api/"))
    return Response.json({ error: { code: "FORBIDDEN", message: MESSAGE } }, { status: 403 });
  if (!read) {
    const page = plainPage(
      "This is a preview",
      '<p>Nothing was sent or saved.</p><nav aria-label="Preview"><a href="/login">Back to sign-in</a><a href="/demo">Try the demo</a></nav>',
      PREVIEW_NOTE,
    );
    return new Response(page, { status: 403, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  return null;
}
