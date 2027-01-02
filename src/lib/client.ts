import { actions as live } from "astro:actions";
import { isPublicRoute } from "../shared/public-routes";
import { safeSetItem } from "./storage";

export const demo = typeof location !== "undefined" && location.pathname.replace(/\/+$/, "") === "/demo";
export const route = (path: string) =>
  demo && path.startsWith("/") && !path.startsWith("/demo#") && !isPublicRoute(path) ? "/demo#" + path : path;
let routeTo: ((href: string, options?: { history: "replace" }) => Promise<void>) | undefined;

export function installNavigation(navigate: NonNullable<typeof routeTo>) {
  routeTo = navigate;
}

export function refresh() {
  if (demo) window.dispatchEvent(new Event("demo-refresh"));
  else if (routeTo) {
    // A same-page URL with a hash only scrolls in Astro, so refetch without it and put it back afterwards.
    const target = location.pathname + location.search;
    const hash = location.hash;
    void routeTo(target, { history: "replace" }).then(() => {
      if (hash && !location.hash && location.pathname + location.search === target) {
        history.replaceState(history.state, "", hash);
      }
    });
  } else location.reload();
}
export const NAV_FROM_KEY = "nav-from-depth";
/** Notes that the next page load comes from inside the app, so its Back button can use browser history. */
export function markInAppNav(replace = false) {
  if (demo) return;
  const depth = history.state?.navDepth;
  const current = typeof depth === "number" ? depth : 0;
  safeSetItem(NAV_FROM_KEY, String(replace ? current - 1 : current));
}
export function navigate(path: string, options?: { history: "replace" }) {
  const target = route(path);
  const replace = options?.history === "replace";
  if (demo && target === location.pathname + location.hash) refresh();
  else if (demo && replace) location.replace(target);
  else if (routeTo) {
    markInAppNav(replace);
    void routeTo(target, options);
  } else {
    markInAppNav(replace);
    if (replace) location.replace(target);
    else location.assign(target);
  }
}

export const NETWORK_ERROR = "Couldn't reach Off Roast. Check your connection and try again.";

const MAX_PLAIN_ERROR_LENGTH = 200;
const SESSION_EXPIRED_ERROR = "Your session expired. Sign in again.";
const ACCOUNT_DELETING_ERROR = "This account is being deleted.";

interface ApiError {
  code: string;
  message: string;
}

interface ApiErrorFallbacks {
  fallback: string;
  unauthorized?: string;
  forbidden?: string;
  badRequest?: string;
  payloadTooLarge?: string;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function extractJsonApiError(body: unknown): { code: string | null; message: string | null } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { code: null, message: null };
  }
  const record = body as Record<string, unknown>;
  const nested = record.error;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const errObj = nested as Record<string, unknown>;
    return {
      code: nonEmptyString(errObj.code) ?? nonEmptyString(record.code),
      message: nonEmptyString(errObj.message) ?? nonEmptyString(record.message),
    };
  }
  return {
    code: nonEmptyString(record.code),
    message: nonEmptyString(record.error) ?? nonEmptyString(record.message),
  };
}

/** Extracts a safe string message and machine-readable code from a non-OK `/api/*` response. */
export async function parseApiError(res: Response, fallbacks: ApiErrorFallbacks): Promise<ApiError> {
  const raw = (await res.text().catch(() => "")).trim();
  let code: string | null = null;
  let message: string | null = null;

  if (raw) {
    let parsedJson = false;
    try {
      const json: unknown = JSON.parse(raw);
      parsedJson = true;
      ({ code, message } = extractJsonApiError(json));
    } catch {
      // Fall back to safe plain-text body for non-5xx responses.
    }

    if (!parsedJson && res.status < 500) {
      const contentType = res.headers?.get?.("content-type")?.trim().toLowerCase() ?? "";
      const isHtml = contentType.includes("text/html") || /<[a-z!/][\s\S]*>/i.test(raw);
      if (!isHtml && raw.length <= MAX_PLAIN_ERROR_LENGTH) {
        message = raw;
      }
    }
  }

  if (res.status === 401) {
    const usable = message && message.toLowerCase() !== "unauthorized" ? message : null;
    return {
      code: code ?? "UNAUTHORIZED",
      message: usable ?? fallbacks.unauthorized ?? SESSION_EXPIRED_ERROR,
    };
  }

  if (res.status === 403) {
    const isAccountDeleting =
      code === "ACCOUNT_DELETING" ||
      (code === null && message?.toLowerCase().startsWith("this account is being deleted"));
    if (isAccountDeleting) {
      return {
        code: "ACCOUNT_DELETING",
        message: message ?? ACCOUNT_DELETING_ERROR,
      };
    }
    return {
      code: code ?? "FORBIDDEN",
      message: message ?? fallbacks.forbidden ?? fallbacks.fallback,
    };
  }

  if (res.status === 413) {
    return {
      code: code ?? "PAYLOAD_TOO_LARGE",
      message: message ?? fallbacks.payloadTooLarge ?? fallbacks.fallback,
    };
  }

  if (res.status === 400) {
    return {
      code: code ?? "BAD_REQUEST",
      message: message ?? fallbacks.badRequest ?? fallbacks.fallback,
    };
  }

  return {
    code: code ?? "SERVER_ERROR",
    message: message ?? fallbacks.fallback,
  };
}

const NAV_FAILED_EVENT = "offroast:nav-failed";
type NavFailedDetail = { to: URL };

export function notifyNavFailed(to: URL) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<NavFailedDetail>(NAV_FAILED_EVENT, { detail: { to } }));
}

export function onNavFailed(handler: (detail: NavFailedDetail) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<NavFailedDetail | undefined>).detail;
    handler(detail ?? { to: new URL(location.href) });
  };
  window.addEventListener(NAV_FAILED_EVENT, listener);
  return () => window.removeEventListener(NAV_FAILED_EVENT, listener);
}

type DemoActions = Pick<typeof live, "bags" | "notes" | "settings" | "options" | "stats" | "pricing">;
type Actions = DemoActions & Pick<typeof live, "auth" | "account">;

function wrapLiveActions(source: Actions): Actions {
  const groupProxy = <K extends keyof Actions>(name: K): Actions[K] =>
    new Proxy({} as Actions[K], {
      get(_target, key) {
        if (typeof key !== "string" || key === "then") return undefined;
        const group = source[name] as Record<string, unknown> | undefined;
        const fn = group?.[key];
        if (typeof fn !== "function") return fn;
        return async (...args: unknown[]) => {
          try {
            return await (fn as (...a: unknown[]) => Promise<unknown>)(...args);
          } catch {
            return { error: { code: "NETWORK_ERROR", message: NETWORK_ERROR } };
          }
        };
      },
    });
  return new Proxy({} as Actions, {
    get(_target, name) {
      if (typeof name !== "string" || name === "then") return undefined;
      return groupProxy(name as keyof Actions);
    },
  });
}

export let actions: Actions = demo ? ({} as Actions) : wrapLiveActions(live);
export let upload: (id: number, file: File) => Promise<Response>;
export function installDemo(local: DemoActions, savePhoto: typeof upload) {
  if (!demo) throw new Error("Demo unavailable");
  actions = local as Actions;
  upload = savePhoto;
}
