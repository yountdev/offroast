import { demo, route } from "../../lib/client";

/** The demo has no account. */
export const SETTINGS_HOME = demo ? "/settings/general" : "/settings/account";
export const navRoute = (href: string) => route(href === "/settings" ? SETTINGS_HOME : href);

export const TOP_LINKS = [
  { href: "/", label: "Queue" },
  { href: "/board", label: "Board" },
  { href: "/all", label: "History" },
  { href: "/stats", label: "Stats" },
] as const;

export const TABS = [
  { href: "/", label: "Queue", icon: "coffee-bean" },
  { href: "/stats", label: "Stats", icon: "chart-bar" },
  { href: "/all", label: "History", icon: "clock-counter-clockwise" },
  { href: "/settings", label: "Settings", icon: "gear" },
] as const;

const MAIN_BASE =
  "mx-auto max-w-[76rem] pl-[max(1.25rem,env(safe-area-inset-left,0px))] pr-[max(1.25rem,env(safe-area-inset-right,0px))] pt-5 outline-none md:pb-12";

export const MAIN_CLASS = `${MAIN_BASE} pb-[calc(6rem+env(safe-area-inset-bottom))]`;

const BAG_EDIT_PATH = /^\/bags\/[^/]+\/edit$/;

export function hidesTabBar(path: string) {
  const normalized = normalizePath(path);
  return isOn(normalized, "/add") || BAG_EDIT_PATH.test(normalized);
}

export function mainClass(path: string) {
  return hidesTabBar(path) ? `${MAIN_BASE} pb-0` : MAIN_CLASS;
}

export function normalizePath(path: string) {
  return path.replace(/\/+$/, "") || "/";
}

export function isOn(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

export function currentFor(path: string, href: string) {
  return isOn(path, href) ? ("page" as const) : undefined;
}
