import { getActionContext } from "astro:actions";
import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { readSession } from "./lib/auth/sessions";

const PUBLIC_PAGES = new Set(["/login", "/login/email"]);
const PUBLIC_ACTIONS = new Set(["auth.signInOptions", "auth.signIn", "auth.requestEmailLink", "auth.redeemEmailCode"]);

export const onRequest = defineMiddleware(async (context, next) => {
  const isLocalHost = context.url.hostname === "localhost" || context.url.hostname === "127.0.0.1";
  const devBypass =
    isLocalHost &&
    env.RP_ID === "localhost" &&
    (env as unknown as Record<string, unknown>).DEV_BYPASS_AUTH === "1";

  const session =
    (await readSession(env.DB, context.cookies)) ??
    (devBypass
      ? {
          idHash: "dev",
          method: "passkey" as const,
          createdAt: new Date(0).toISOString(),
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        }
      : null);
  context.locals.session = session;

  const { action } = getActionContext(context);
  const path = context.url.pathname.replace(/\/+$/, "") || "/";
  const actionName = action?.name.replace(/\/+$/, "");
  const isPublic = actionName ? PUBLIC_ACTIONS.has(actionName) : PUBLIC_PAGES.has(path);

  if (!session && !isPublic) {
    if (action || path.startsWith("/api/") || path.startsWith("/_actions/")) {
      return new Response("Unauthorized", { status: 401 });
    }
    return context.redirect("/login", 303);
  }

  if (session && path === "/login") return context.redirect("/", 303);

  const response = await next();
  const headers = response.headers;
  try {
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Cache-Control", "private, no-store");
  } catch {
    // immutable headers on redirects
  }
  return response;
});
