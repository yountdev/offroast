import { getActionContext } from "astro:actions";
import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { readSession } from "./lib/auth/sessions";
import { OWNER_ID } from "./lib/auth/users";
import { plainPage } from "./lib/plain-page";
import { referralCode } from "./lib/referral";
import { HOME_TIME_ZONE } from "./shared/dates";

const PUBLIC_PAGES = new Set(["/login", "/login/email", "/signup"]);
/** Readable by anyone, signed in or not. */
const OPEN_PAGES = new Set(["/changelog", "/privacy", "/terms"]);
const PUBLIC_ACTIONS = new Set(["auth.signInOptions", "auth.signIn", "auth.requestEmailLink", "auth.redeemEmailCode"]);

const CLOSING_PAGE = "/closing";
const CLOSING_ACTIONS = new Set(["account.keep", "auth.signOut"]);

/** `readsDemo` allows WebAssembly, which reads the demo's saved database. */
function secure(response: Response, readsDemo = false) {
  const headers = response.headers;
  try {
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    // The dev server adds inline scripts of its own.
    if (import.meta.env.PROD) headers.set("Content-Security-Policy", readsDemo ? __CSP__.replace("script-src ", "script-src 'wasm-unsafe-eval' ") : __CSP__);
    if (!headers.has("Cache-Control")) headers.set("Cache-Control", "private, no-store");
  } catch {
    // immutable headers on redirects
  }
  return response;
}

const NOT_FOUND = plainPage(
  "Page not found",
  '<p>The link may be old or mistyped.</p><nav aria-label="Page not found"><a href="/">Go to Off Roast</a><a href="/help">Help</a><a href="/demo">Try the demo</a></nav>',
);

const notFound = () =>
  new Response(NOT_FOUND, {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });

const isNativeApi = (pathname: string) => pathname === "/api/v1" || pathname.startsWith("/api/v1/");

export const onRequest = defineMiddleware(async (context, next) => {
  // Prerendered pages (the demo) are built once with no request, session or bindings.
  if (context.isPrerendered) return next();

  // Missing discovery files should return 404 instead of redirecting to HTML.
  if (context.url.pathname.startsWith("/.well-known/")) return new Response(null, { status: 404 });

  // PR previews have no database or bucket bindings and only serve the in-browser demo.
  const previewPublicPath = /^\/(?:demo|help(?:\/[^/]+)?|changelog)\/?$/.test(context.url.pathname);
  if ("PREVIEW" in env && env.PREVIEW === "1" && !previewPublicPath) {
    return secure(context.redirect("/demo", 302));
  }

  // Mostly scanners looking for other software. Answering here saves a session lookup and a trip to /login.
  if (context.routePattern === "/404") return secure(notFound());

  // The native API checks its own bearer tokens and never reads the session cookie.
  if (isNativeApi(context.url.pathname)) {
    context.locals.session = null;
    return secure(await next());
  }

  const path = context.url.pathname.replace(/\/+$/, "") || "/";
  const isActionPath = path === "/_actions" || path.startsWith("/_actions/");

  const isLocalHost = context.url.hostname === "localhost" || context.url.hostname === "127.0.0.1";
  const devBypass = isLocalHost && env.RP_ID === "localhost" && "DEV_BYPASS_AUTH" in env && env.DEV_BYPASS_AUTH === "1";

  const isDemo = /^\/demo\/?$/.test(context.url.pathname) && ["GET","HEAD"].includes(context.request.method);
  const session = isDemo ? null :
    (await readSession(env.DB, context.cookies, isActionPath)) ??
    (devBypass
      ? {
          idHash: "dev",
          userId: OWNER_ID,
          timeZone: HOME_TIME_ZONE,
          method: "passkey" as const,
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        }
      : null);
  context.locals.session = session;

  const { action } = getActionContext(context);
  const method = context.request.method;
  const actionName = action?.name.replace(/\/+$/, "");
  const isActionRequest =
    !!action ||
    isActionPath ||
    (method === "POST" && context.url.searchParams.has("_action"));
  const isLandingPath = context.url.pathname === "/";
  const isPublicPage = PUBLIC_PAGES.has(path);
  const isHelpPath = path === "/help" || path.startsWith("/help/");
  const isOpenPath = OPEN_PAGES.has(path) || /^\/r\/[^/]+$/.test(path);
  // Form actions continue to render the target route after the action runs.
  const isPublic = isActionRequest
    ? PUBLIC_ACTIONS.has(actionName ?? "") && (isActionPath || isPublicPage || isLandingPath)
    : isDemo || isPublicPage || ((isLandingPath || isHelpPath || isOpenPath) && (method === "GET" || method === "HEAD"));

  const ref = !session && isLandingPath && !isActionRequest && referralCode(context.url.searchParams.get("ref"));
  if (ref) return secure(context.redirect(`/r/${ref}`, 302));

  if (!session && !isPublic) {
    if (isActionRequest || path === "/api" || path.startsWith("/api/")) {
      return new Response("Unauthorized", { status: 401 });
    }
    return context.redirect("/login", 303);
  }

  // An account waiting to be deleted can only be kept or signed out of.
  if (session?.deletingAt && !isHelpPath && !isOpenPath && !isDemo) {
    if (isActionRequest ? !CLOSING_ACTIONS.has(actionName ?? "") : path !== CLOSING_PAGE) {
      return isActionRequest || path.startsWith("/api/") ? new Response("This account is being deleted", { status: 403 }) : context.redirect(CLOSING_PAGE, 303);
    }
  }

  if (session && (path === "/login" || path === "/signup")) return context.redirect("/", 303);

  return secure(await next(), path === "/welcome");
});
