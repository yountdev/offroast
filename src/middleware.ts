import { getActionContext } from "astro:actions";
import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { readSession } from "./lib/auth/sessions";
import { OWNER_ID } from "./lib/auth/users";
import { referralCode } from "./lib/referral";
import { HOME_TIME_ZONE } from "./shared/dates";
import { FAVICON, WORDMARK, WORDMARK_REVERSED } from "./shared/brand";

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

const NOT_FOUND = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>Page not found / Off Roast</title><link rel="icon" href="${FAVICON}"><style>
:root{color-scheme:light dark}body{display:flex;flex-direction:column;min-height:100dvh;margin:0;background:light-dark(#fff,#121110);color:light-dark(#14120f,#f1eee9);font:1rem/1.5 system-ui,sans-serif}
main{flex:1;box-sizing:border-box;width:100%;max-width:76rem;margin:auto;padding:1.5rem 1.25rem 4rem}img{display:block;width:7.5rem;height:auto}h1{margin:3.5rem 0 .5rem;font-size:1.7rem;line-height:1.15}p{margin:0 0 1rem;color:light-dark(#56514a,#b6b0a6)}
nav{display:flex;flex-wrap:wrap;gap:0 1.5rem}a{display:inline-flex;align-items:center;min-height:2.75rem;color:light-dark(#9a4a1f,#e08a55);text-underline-offset:.18em}:focus-visible{outline:2px solid;outline-offset:2px}svg{display:block;width:100%;height:7rem;fill:light-dark(#12452f,#123527)}
</style></head><body><main><a href="/" aria-label="Off Roast home"><picture><source media="(prefers-color-scheme:dark)" srcset="${WORDMARK_REVERSED}"><img src="${WORDMARK}" alt="" width="120" height="25"></picture></a><h1>Page not found</h1><p>The link may be old or mistyped.</p><nav aria-label="Page not found"><a href="/">Go to Off Roast</a><a href="/help">Help</a><a href="/demo">Try the demo</a></nav></main><svg viewBox="0 0 1600 140" preserveAspectRatio="none" aria-hidden="true"><path d="M0 44C180 10 390 8 640 32S1060 66 1250 42 1490 14 1600 24V140H0Z"/></svg></body></html>`;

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
