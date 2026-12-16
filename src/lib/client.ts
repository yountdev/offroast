import { actions as live } from "astro:actions";

export const demo = typeof location !== "undefined" && location.pathname.replace(/\/+$/, "") === "/demo";
export const route = (path: string) => (demo && path.startsWith("/") && !path.startsWith("/demo#") ? "/demo#" + path : path);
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
  }
  else location.reload();
}
export const NAV_FROM_KEY = "nav-from-depth";
/** Notes that the next page load comes from inside the app, so its Back button can use browser history. */
export function markInAppNav() {
  if (demo) return;
  const depth = history.state?.navDepth;
  sessionStorage.setItem(NAV_FROM_KEY, String(typeof depth === "number" ? depth : 0));
}
export function navigate(path: string) {
  const target = route(path);
  if (demo && target === location.pathname + location.hash) refresh();
  else if (routeTo) {
    markInAppNav();
    void routeTo(target);
  } else {
    markInAppNav();
    location.assign(target);
  }
}

type Actions = Pick<typeof live, "bags" | "settings" | "options" | "stats" | "pricing">;
export let actions: Actions = demo ? ({} as Actions) : live;
export let upload: (id: number, file: File) => Promise<Response>;
export function installDemo(local: Actions, savePhoto: typeof upload) {
  if (!demo) throw new Error("Demo unavailable");
  actions = local;
  upload = savePhoto;
}
