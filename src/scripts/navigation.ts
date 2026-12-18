import { pageMotion } from "../lib/motion";

const table = () => document.querySelector("[data-bag-table]")?.parentElement;
const positions = new Map<number, { href?: string; left: number; field?: string }>();
let currentIndex = history.state?.index ?? 0;
window.addEventListener("hashchange", () => {
  if (typeof history.state?.index === "number") currentIndex = history.state.index;
});
let stack: { motion: string; from: DOMRect } | undefined;
let instant = false;
let sidebarTop: number | undefined;
const stackProps = ["--stack-shift", "--old-shift", "--old-feather", "--old-clip-top", "--old-clip-bottom", "--new-clip-bottom"];

function position(source: Element | undefined) {
  const link = source?.closest("a") ?? document.activeElement?.closest("a");
  const field = document.querySelector<HTMLInputElement>("[data-autosubmit] :focus");
  return { href: link?.getAttribute("href") ?? undefined, left: table()?.scrollLeft ?? 0, field: field?.name };
}

function visibleLink(href: string) {
  return [...document.querySelectorAll<HTMLAnchorElement>(`a[href="${CSS.escape(href)}"]`)]
    .find((link) => link.getClientRects().length);
}

document.addEventListener("astro:before-preparation", (event) => {
  stack = undefined;
  sidebarTop = undefined;
  instant = false;
  // The unsaved-changes guard runs first; a blocked navigation never loads, so it must not start the progress bar.
  if (event.defaultPrevented) return;
  const root = document.documentElement;
  const timer = setTimeout(() => root.setAttribute("data-navigating", ""), 500);
  const clear = () => {
    clearTimeout(timer);
    root.removeAttribute("data-navigating");
  };
  event.signal.addEventListener("abort", () => {
    clear();
    stack = undefined;
    sidebarTop = undefined;
  }, { once: true });
  const load = event.loader;
  event.loader = async () => {
    try {
      await load();
    } finally {
      clear();
    }
    if (event.signal.aborted || event.defaultPrevented) return;
    const { target, motion } = pageMotion(event.from, event.to, matchMedia("(min-width: 64rem)").matches, event.direction === "back");
    const old = document.querySelector<HTMLElement>(target);
    const next = event.newDocument.querySelector<HTMLElement>(target);
    // The settings sidebar only stays put between settings pages; elsewhere it travels with main.
    const settings = target === "[data-settings-panel]";
    document.documentElement.toggleAttribute("data-settings-motion", settings);
    event.newDocument.documentElement.toggleAttribute("data-settings-motion", settings);
    sidebarTop = settings ? document.querySelector("[data-settings-nav]")?.getBoundingClientRect().top : undefined;
    instant = motion === "none";
    if (!old || !next || motion === "none") return;
    // Separate snapshots keep long lists at their natural size when the destination is shorter.
    old.style.viewTransitionName = "departing";
    next.style.viewTransitionName = "arriving";
    event.newDocument.documentElement.dataset.motion = motion;
    stack = motion === "next" || motion === "previous" ? { motion, from: old.getBoundingClientRect() } : undefined;
    event.signal.addEventListener("abort", () => {
      old.style.removeProperty("view-transition-name");
      document.documentElement.removeAttribute("data-settings-motion");
    }, { once: true });
  };
});

// Astro has already scrolled the new page into place here, before the new state is captured.
document.addEventListener("astro:after-swap", () => {
  // A sticky sidebar jumps when the page returns to the top; the pill then moves with it instead of gliding.
  const top = document.querySelector("[data-settings-nav]")?.getBoundingClientRect().top;
  if (sidebarTop !== undefined && top !== undefined && Math.abs(top - sidebarTop) > 1) {
    document.documentElement.removeAttribute("data-settings-motion");
  }
  sidebarTop = undefined;
  const pending = stack;
  stack = undefined;
  const panel = document.querySelector<HTMLElement>("[data-settings-panel]");
  if (!pending || !panel) return;
  const from = pending.from;
  const to = panel.getBoundingClientRect();
  const view = innerHeight;
  const gap = 48;
  // The incoming panel starts flush against the visible edge of the outgoing one, and both travel together.
  const shift = pending.motion === "next"
    ? Math.min(from.bottom, view) + gap - to.top
    : Math.max(from.top, 0) - gap - Math.min(to.height, view - to.top) - to.top;
  // The outgoing panel travels at least far enough to leave the screen, under the header or past the bottom,
  // so no sliver of it is left parked beside a shorter destination.
  const header = Math.max(0, document.querySelector("[data-site-header]")?.getBoundingClientRect().bottom ?? 0);
  const leave = pending.motion === "next"
    ? -Math.max(shift, Math.min(from.bottom, view) - header)
    : Math.max(-shift, view - Math.max(from.top, header));
  const style = document.documentElement.style;
  style.setProperty("--stack-shift", `${shift}px`);
  style.setProperty("--old-shift", `${leave}px`);
  style.setProperty("--old-clip-top", `${Math.max(0, -from.top)}px`);
  style.setProperty("--old-clip-bottom", `${Math.max(0, from.bottom - view)}px`);
  style.setProperty("--old-feather", from.bottom > view ? "96px" : "0px");
  style.setProperty("--new-clip-bottom", `${Math.max(0, to.bottom - view)}px`);
});

document.addEventListener("astro:before-swap", (event) => {
  // Skipping also stops the header marker from gliding between sections.
  if (instant) event.viewTransition.skipTransition();
  instant = false;
  const origin = position(event.sourceElement);
  const traverse = event.navigationType === "traverse";
  const leavingIndex = traverse ? currentIndex : (history.state?.index ?? currentIndex);
  positions.set(leavingIndex, origin);
  const samePath = event.from.pathname === event.to.pathname;
  const restore = traverse ? positions.get(history.state?.index) : samePath ? origin : undefined;
  const next = event.newDocument.querySelector<HTMLElement>('[style*="view-transition-name: arriving"]');
  event.viewTransition.finished.finally(() => {
    stackProps.forEach((prop) => document.documentElement.style.removeProperty(prop));
    if (next?.isConnected && next.style.viewTransitionName === "arriving") next.style.removeProperty("view-transition-name");
  });

  document.addEventListener("astro:after-swap", () => {
    currentIndex = history.state?.index ?? 0;
    const scroller = table();
    if (scroller && restore) scroller.scrollLeft = restore.left;
    if (event.to.hash) return;
    const filter = restore?.field && document.querySelector<HTMLElement>(`[data-autosubmit] [name="${CSS.escape(restore.field)}"]`);
    const link = traverse && restore?.href ? visibleLink(restore.href) : null;
    const current = samePath && event.from.search !== event.to.search ? document.querySelector<HTMLElement>("[data-queue-tabs] [aria-current]") : null;
    const settings = event.from.pathname.startsWith("/settings") && document.querySelector<HTMLElement>("[data-settings-nav] [aria-current]");
    const focus = filter || link || current || settings || document.getElementById("main-content");
    focus?.focus({ preventScroll: true });
  }, { once: true });
});
