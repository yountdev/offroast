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
