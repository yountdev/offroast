import { getActionContext } from "astro:actions";
import { defineMiddleware } from "astro:middleware";
import { env, waitUntil } from "cloudflare:workers";
import "./lib/log-context";
import { readSession } from "./lib/auth/sessions";
import { OWNER_ID, setPageMode } from "./lib/auth/users";
import { getLogContext, resolveRequestId, withLogContext, withRequestIdHeader } from "./lib/log";
import {
  isPreview,
  isSampleMember,
  MEMBER_COOKIE,
  PREVIEW_NOTE,
  previewAnswer,
  previewState,
  previewVisitor,
} from "./lib/preview";
import { referralCode } from "./lib/referral";
import { hashUserId, serverErrorResponse } from "./lib/server-error";
import { HOME_TIME_ZONE } from "./shared/dates";
import { isHelpPath as isHelpRoute, isInternalRoute, OPEN_PAGES, signedInRewritePath } from "./shared/public-routes";

const PUBLIC_PAGES = new Set(["/login", "/login/email", "/signup", "/signup/email", "/account-deleted"]);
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
function secure(response: Response, readsDemo = false, requestId?: string) {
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
    if (requestId) headers.set("X-Request-Id", requestId);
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

const isNativeApi = (pathname: string) => pathname === "/api/v1" || pathname.startsWith("/api/v1/");

export const onRequest = defineMiddleware(async (context, next) => {
  // Prerendered pages (the demo) are built once with no request, session or bindings.
  if (context.isPrerendered) return next();

  const requestId = getLogContext().requestId ?? resolveRequestId(context.request);
  context.locals.requestId = requestId;
  const finish = (response: Response, readsDemo = false) => secure(response, readsDemo, requestId);

  return withLogContext({ worker: "offroast", requestId }, async () => {
    // Missing discovery files should return 404 instead of redirecting to HTML.
    if (context.url.pathname.startsWith("/.well-known/")) {
      return withRequestIdHeader(new Response(null, { status: 404 }), requestId);
    }

    const path = context.url.pathname.replace(/\/+$/, "") || "/";

    try {
      // Mostly scanners looking for other software, plus internal signed-in routes (/queue, /in/*). Answering here saves a session lookup and a trip to /login.
      if (context.routePattern === "/404" || isInternalRoute(path)) {
        const method = context.request.method;
        if (method !== "GET" && method !== "HEAD") return finish(new Response(null, { status: 404 }));
        return finish(context.routePattern === "/404" ? await next() : await next(new URL("/404", context.url)));
      }

      // Pull request previews show the public pages with fixed settings, and the app with sample data. They never look for a session.
      if (__DEMO_PREVIEW__ && isPreview(env)) {
        context.locals.session = null;
        const params = context.url.searchParams;
        if (params.get("_action")?.startsWith("auth.signOut")) {
          context.cookies.delete(MEMBER_COOKIE, { path: "/" });
          return finish(context.redirect("/login", 303));
        }
        const visitor = previewVisitor(context.cookies.get(MEMBER_COOKIE)?.value);
        const member = isSampleMember(context.request, path, params, !!visitor);
        const answer = previewAnswer(context.request, path, member);
        if (answer) return finish(answer);
        const id = visitor ?? crypto.randomUUID();
        if (member && !visitor)
          context.cookies.set(MEMBER_COOKIE, id, { path: "/", httpOnly: true, secure: true, sameSite: "lax" });
        context.locals.preview = previewState(params);
        setPageMode(context.request, context.locals.preview.signups);
        if (!member) return finish(await next());
        const { asSampleMember } = await import("./lib/preview-app");
        return finish(await asSampleMember(context, next, id));
      }

      // The native API checks its own bearer tokens and never reads the session cookie.
      if (isNativeApi(context.url.pathname)) {
        context.locals.session = null;
        return finish(await next());
      }

      const isActionPath = path === "/_actions" || path.startsWith("/_actions/");
      const isApiPath = path === "/api" || path.startsWith("/api/");

      const isLocalHost = context.url.hostname === "localhost" || context.url.hostname === "127.0.0.1";
      const devBypass =
        isLocalHost && env.RP_ID === "localhost" && "DEV_BYPASS_AUTH" in env && env.DEV_BYPASS_AUTH === "1";

      const method = context.request.method;
      const isReadMethod = method === "GET" || method === "HEAD";
      const isDemo = path === "/demo" && isReadMethod;
      const isPublicPage = PUBLIC_PAGES.has(path);
      const isHelpPath = isHelpRoute(path);
      const isOpenPath = OPEN_PAGES.has(path) || /^\/r\/[^/]+$/.test(path);

      if (
        isReadMethod &&
        path !== "/" &&
        !path.startsWith("//") &&
        context.url.pathname !== path &&
        (isDemo || isPublicPage || isHelpPath || isOpenPath)
      ) {
        return finish(context.redirect(path + context.url.search, 301));
      }

      const session = isDemo
        ? null
        : ((await readSession(
            env.DB,
            context.cookies,
            isActionPath || isApiPath,
            undefined,
            typeof waitUntil === "function" ? waitUntil : undefined,
          )) ??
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
      const actionName = action?.name.replace(/\/+$/, "");
      const isActionRequest =
        !!action || isActionPath || (method === "POST" && context.url.searchParams.has("_action"));
      const isLandingPath = context.url.pathname === "/";
      // Form actions continue to render the target route after the action runs.
      const isPublic = isActionRequest
        ? PUBLIC_ACTIONS.has(actionName ?? "") && (isActionPath || isPublicPage || isLandingPath)
        : isDemo || isPublicPage || ((isLandingPath || isHelpPath || isOpenPath) && isReadMethod);

      const ref = !session && isLandingPath && !isActionRequest && referralCode(context.url.searchParams.get("ref"));
      if (ref) return finish(context.redirect(`/r/${ref}`, 302));

      if (!session && !isPublic) {
        if (isApiPath) {
          return finish(
            Response.json(
              { error: { code: "UNAUTHORIZED", message: "Your session expired. Sign in again." } },
              { status: 401 },
            ),
          );
        }
        if (isActionRequest) {
          return finish(new Response("Unauthorized", { status: 401 }));
        }
        return finish(context.redirect("/login", 303));
      }

      // An account waiting to be deleted can only be kept or signed out of.
      if (session?.deletingAt && !isHelpPath && !isOpenPath && !isDemo) {
        if (isActionRequest ? !CLOSING_ACTIONS.has(actionName ?? "") : path !== CLOSING_PAGE) {
          if (isApiPath) {
            return finish(
              Response.json(
                { error: { code: "ACCOUNT_DELETING", message: "This account is being deleted." } },
                { status: 403 },
              ),
            );
          }
          return finish(
            isActionRequest
              ? new Response("This account is being deleted", { status: 403 })
              : context.redirect(CLOSING_PAGE, 303),
          );
        }
      }

      if (session && (path === "/login" || path === "/signup")) return finish(context.redirect("/", 303));

      const rewrite = session ? signedInRewritePath(path) : null;
      const response = rewrite ? await next(new URL(rewrite + context.url.search, context.url)) : await next();
      return finish(response, !!session);
    } catch (error) {
      const userHash = await hashUserId(context.locals.session?.userId);
      return finish(serverErrorResponse(context.request, error, PREVIEW_NOTE, { userHash }));
    }
  });
});
