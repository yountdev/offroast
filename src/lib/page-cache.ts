import { SESSION_COOKIE } from "./auth/sessions";
import { setPageMode, signupMode } from "./auth/users";
import { referralCode } from "./referral";

const PAGES = /^\/(?:help(?:\/[\w-]+)?|changelog|privacy|terms|r\/[a-z0-9][a-z0-9_-]{0,31})?$/;

/**
 * Keeps finished copies of the public pages, which are the same for everyone who isn't signed in and cost
 * the most CPU to render. A deploy starts over, and there is one copy per sign-up mode because the header changes with it.
 * Query strings don't change these pages, so they can't be used to skip the copy.
 */
export async function withPageCache(request: Request, env: Env, ctx: Pick<ExecutionContext, "waitUntil">, render: () => Promise<Response>): Promise<Response> {
  const url = new URL(request.url);
  const signedIn = request.headers.get("Cookie")?.includes(SESSION_COOKIE) || ("DEV_BYPASS_AUTH" in env && env.DEV_BYPASS_AUTH === "1");
  const head = request.method === "HEAD";
  if ((request.method !== "GET" && !head) || signedIn || !PAGES.test(url.pathname)) return render();
  // The middleware sends these on to /r/.
  if (url.pathname === "/" && referralCode(url.searchParams.get("ref"))) return render();

  // Referral links show the homepage, so they share its copy.
  const path = url.pathname.startsWith("/r/") ? "/" : url.pathname;
  // Pages render as closed when the database is down.
  const mode = await signupMode(env.DB).catch(() => null);
  const key = new Request(`${url.origin}${path}?copy=${__APP_COMMIT__}-${__APP_BUILD__}-${mode ?? "closed"}`);
  const cache = (caches as unknown as { default: Cache }).default;
  const saved = await cache.match(key).catch(() => undefined);
  if (saved) {
    const response = new Response(head ? null : saved.body, saved);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  setPageMode(request, mode ?? "closed");
  const response = await render();
  if (!mode || head || response.status !== 200 || response.headers.has("Set-Cookie")) return response;
  const copy = new Response(response.clone().body, response);
  copy.headers.set("Cache-Control", "public, max-age=86400");
  ctx.waitUntil(cache.put(key, copy).catch(() => {}));
  return response;
}
