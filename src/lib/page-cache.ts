import { errorFields, log } from "./log";
import { SESSION_COOKIE } from "./auth/sessions";
import { setPageMode, signupMode, type SignupMode } from "./auth/users";
import { referralCode } from "./referral";

const PAGES = /^\/(?:help(?:\/[\w-]+)?|changelog|privacy|terms|r\/[a-z0-9][a-z0-9_-]{0,31})?$/;
const MODE_TTL_SECONDS = 60;

function parseSignupMode(value: string): SignupMode | null {
  return value === "closed" || value === "invite" || value === "open" ? value : null;
}

function defaultCache(): Cache | undefined {
  try {
    return (caches as unknown as { default: Cache }).default;
  } catch {
    return undefined;
  }
}

async function cachedSignupMode(
  origin: string,
  cache: Cache | undefined,
  db: D1Database,
  ctx: Pick<ExecutionContext, "waitUntil">,
): Promise<SignupMode | null> {
  const key = new Request(`${origin}/__page-cache/mode?v=${__APP_COMMIT__}-${__APP_BUILD__}`);
  if (cache) {
    try {
      const cached = await cache.match(key);
      if (cached) {
        const parsed = parseSignupMode(await cached.text());
        if (parsed) return parsed;
      }
    } catch (err) {
      // Fall back to D1 if the edge cache is unavailable.
      log.error("page_cache_mode_lookup_failed", errorFields(err));
    }
  }

  const mode = await signupMode(db).catch((err) => {
    log.error("page_cache_signupmode_lookup_failed", errorFields(err));
    return null;
  });
  if (!mode) return null;

  if (cache) {
    const entry = new Response(mode, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": `public, max-age=${MODE_TTL_SECONDS}`,
      },
    });
    try {
      ctx.waitUntil(
        Promise.resolve(cache.put(key, entry)).catch((err) => {
          log.error("page_cache_mode_write_failed", errorFields(err));
        }),
      );
    } catch (err) {
      // Ignore cache write failures.
      log.error("page_cache_mode_write_failed", errorFields(err));
    }
  }
  return mode;
}

/**
 * Keeps finished copies of the public pages, which are the same for everyone who isn't signed in and cost
 * the most CPU to render. A deploy starts over, and there is one copy per sign-up mode because the header changes with it.
 * Query strings don't change these pages, so they can't be used to skip the copy.
 */
export async function withPageCache(
  request: Request,
  env: Env,
  ctx: Pick<ExecutionContext, "waitUntil">,
  render: () => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);
  const signedIn =
    request.headers.get("Cookie")?.includes(SESSION_COOKIE) ||
    ("DEV_BYPASS_AUTH" in env && env.DEV_BYPASS_AUTH === "1");
  const head = request.method === "HEAD";
  if ((request.method !== "GET" && !head) || signedIn || !PAGES.test(url.pathname)) return render();
  // The middleware sends these on to /r/.
  if (url.pathname === "/" && referralCode(url.searchParams.get("ref"))) return render();

  // Referral links show the homepage, so they share its copy.
  const path = url.pathname.startsWith("/r/") ? "/" : url.pathname;
  const cache = defaultCache();
  // Pages render as closed when the database is down.
  const mode = await cachedSignupMode(url.origin, cache, env.DB, ctx);
  const key = new Request(`${url.origin}${path}?copy=${__APP_COMMIT__}-${__APP_BUILD__}-${mode ?? "closed"}`);
  const saved = cache
    ? await Promise.resolve()
        .then(() => cache.match(key))
        .catch((err) => {
          log.error("page_cache_lookup_failed", errorFields(err));
          return undefined;
        })
    : undefined;
  if (saved) {
    const response = new Response(head ? null : saved.body, saved);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  setPageMode(request, mode ?? "closed");
  const response = await render();
  if (!mode || head || response.status !== 200 || response.headers.has("Set-Cookie")) return response;
  if (cache) {
    const copy = new Response(response.clone().body, response);
    copy.headers.set("Cache-Control", "public, max-age=86400");
    try {
      ctx.waitUntil(
        Promise.resolve(cache.put(key, copy)).catch((err) => {
          log.error("page_cache_write_failed", errorFields(err));
        }),
      );
    } catch (err) {
      // Ignore cache write failures.
      log.error("page_cache_write_failed", errorFields(err));
    }
  }
  return response;
}
