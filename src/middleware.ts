import { getActionContext } from "astro:actions";
import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { readSession } from "./lib/auth/sessions";
import { OWNER_ID, setPageMode } from "./lib/auth/users";
import { plainPage } from "./lib/plain-page";
import {
  isPreview,
  isSampleMember,
  MEMBER_COOKIE,
  previewAnswer,
  previewState,
  previewVisitor,
  PREVIEW_NOTE,
} from "./lib/preview";
import { referralCode } from "./lib/referral";
import { serverErrorResponse } from "./lib/server-error";
import { HOME_TIME_ZONE } from "./shared/dates";

const PUBLIC_PAGES = new Set(["/login", "/login/email", "/signup", "/signup/email"]);
/** Readable by anyone, signed in or not. */
const OPEN_PAGES = new Set(["/changelog", "/privacy", "/terms"]);
const PUBLIC_ACTIONS = new Set([
  "auth.signInOptions",
  "auth.signIn",
  "auth.requestEmailLink",
  "auth.checkEmailLink",
  "auth.consumeEmailLink",
  "auth.redeemEmailCode",
]);

const CLOSING_PAGE = "/closing";
const CLOSING_ACTIONS = new Set(["account.keep", "auth.signOut"]);

/** `readsDemo` allows WebAssembly, which reads the demo's saved database. In-app navigation keeps the first page's policy, so every signed-in page needs it. */
function secure(response: Response, readsDemo = false) {
  const apply = (headers: Headers) => {
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    if (__DEMO_PREVIEW__) headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    // The dev server adds inline scripts of its own.
    if (import.meta.env.PROD && !headers.has("Content-Security-Policy"))
      headers.set(
        "Content-Security-Policy",
        readsDemo ? __CSP__.replace("script-src ", "script-src 'wasm-unsafe-eval' ") : __CSP__,
      );
    if (!headers.has("Cache-Control")) headers.set("Cache-Control", "private, no-store");
  };
  try {
    apply(response.headers);
    return response;
  } catch {
    // Redirects carry immutable headers; clone so standard security headers are still sent.
    const headers = new Headers(response.headers);
    apply(headers);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}

const NOT_FOUND = plainPage(
  "Page not found",
  '<p>The link may be old or mistyped.</p><nav aria-label="Page not found"><a href="/">Go to Off Roast</a><a href="/help">Help</a><a href="/demo">Try the demo</a></nav>',
  PREVIEW_NOTE,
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

  const path = context.url.pathname.replace(/\/+$/, "") || "/";

  // Mostly scanners looking for other software, plus the internal /queue route. Answering here saves a session lookup and a trip to /login.
  if (context.routePattern === "/404" || path === "/queue") return secure(notFound());

  try {
    // Pull request previews show the public pages with fixed settings, and the app with sample data. They never look for a session.
    if (__DEMO_PREVIEW__ && isPreview(env)) {
      context.locals.session = null;
      const params = context.url.searchParams;
      if (params.get("_action")?.startsWith("auth.signOut")) {
        context.cookies.delete(MEMBER_COOKIE, { path: "/" });
        return secure(context.redirect("/login", 303));
      }
      const visitor = previewVisitor(context.cookies.get(MEMBER_COOKIE)?.value);
      const member = isSampleMember(context.request, path, params, !!visitor);
      const answer = previewAnswer(context.request, path, member);
      if (answer) return secure(answer);
      const id = visitor ?? crypto.randomUUID();
      if (member && !visitor)
        context.cookies.set(MEMBER_COOKIE, id, { path: "/", httpOnly: true, secure: true, sameSite: "lax" });
      context.locals.preview = previewState(params);
      setPageMode(context.request, context.locals.preview.signups);
      if (!member) return secure(await next());
      const { asSampleMember } = await import("./lib/preview-app");
      return secure(await asSampleMember(context, next, id));
    }

    // The native API checks its own bearer tokens and never reads the session cookie.
    if (isNativeApi(context.url.pathname)) {
      context.locals.session = null;
      return secure(await next());
    }

    const isActionPath = path === "/_actions" || path.startsWith("/_actions/");
    const isApiPath = path === "/api" || path.startsWith("/api/");

    const isLocalHost = context.url.hostname === "localhost" || context.url.hostname === "127.0.0.1";
    const devBypass =
      isLocalHost && env.RP_ID === "localhost" && "DEV_BYPASS_AUTH" in env && env.DEV_BYPASS_AUTH === "1";

    const isDemo = /^\/demo\/?$/.test(context.url.pathname) && ["GET", "HEAD"].includes(context.request.method);
    const session = isDemo
      ? null
      : ((await readSession(env.DB, context.cookies, isActionPath || isApiPath)) ??
        (devBypass
          ? {
              idHash: "dev",
              userId: OWNER_ID,
              timeZone: HOME_TIME_ZONE,
              method: "passkey" as const,
              createdAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            }
          : null));
    context.locals.session = session;

    const { action } = getActionContext(context);
    const method = context.request.method;
    const actionName = action?.name.replace(/\/+$/, "");
    const isActionRequest = !!action || isActionPath || (method === "POST" && context.url.searchParams.has("_action"));
    const isLandingPath = context.url.pathname === "/";
    const isPublicPage = PUBLIC_PAGES.has(path);
    const isHelpPath = path === "/help" || path.startsWith("/help/");
    const isOpenPath = OPEN_PAGES.has(path) || /^\/r\/[^/]+$/.test(path);
    // Form actions continue to render the target route after the action runs.
    const isPublic = isActionRequest
      ? PUBLIC_ACTIONS.has(actionName ?? "") && (isActionPath || isPublicPage || isLandingPath)
      : isDemo ||
        isPublicPage ||
        ((isLandingPath || isHelpPath || isOpenPath) && (method === "GET" || method === "HEAD"));

    const ref = !session && isLandingPath && !isActionRequest && referralCode(context.url.searchParams.get("ref"));
    if (ref) return secure(context.redirect(`/r/${ref}`, 302));

    if (!session && !isPublic) {
      if (isActionRequest || isApiPath) {
        return secure(new Response("Unauthorized", { status: 401 }));
      }
      return secure(context.redirect("/login", 303));
    }

    // An account waiting to be deleted can only be kept or signed out of.
    if (session?.deletingAt && !isHelpPath && !isOpenPath && !isDemo) {
      if (isActionRequest ? !CLOSING_ACTIONS.has(actionName ?? "") : path !== CLOSING_PAGE) {
        return secure(
          isActionRequest || isApiPath
            ? new Response("This account is being deleted", { status: 403 })
            : context.redirect(CLOSING_PAGE, 303),
        );
      }
    }

    if (session && (path === "/login" || path === "/signup")) return secure(context.redirect("/", 303));

    const response =
      session && path === "/" ? await next(new URL("/queue" + context.url.search, context.url)) : await next();
    return secure(response, !!session);
  } catch (error) {
    return secure(serverErrorResponse(context.request, error, PREVIEW_NOTE));
  }
});
