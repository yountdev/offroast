import { actions as live } from "astro:actions";

export const demo = typeof location !== "undefined" && location.pathname.replace(/\/+$/, "") === "/demo";
export const route = (path: string) => (demo && path.startsWith("/") && !path.startsWith("/demo#") ? "/demo#" + path : path);
export function refresh() {
  if (demo) window.dispatchEvent(new Event("demo-refresh"));
  else location.reload();
}
export function navigate(path: string) {
  const target = route(path);
  if (demo && target === location.pathname + location.hash) refresh();
  else location.assign(target);
}

type Actions = Pick<typeof live, "bags" | "settings" | "options" | "stats" | "pricing">;
export let actions: Actions = demo ? ({} as Actions) : live;
export let upload: (id: number, file: File) => Promise<Response>;
export function installDemo(local: Actions, savePhoto: typeof upload) {
  if (!demo) throw new Error("Demo unavailable");
  actions = local;
  upload = savePhoto;
}
