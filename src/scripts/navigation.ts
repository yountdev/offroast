import { pageMotion } from "../lib/motion";

const table = () => document.querySelector("[data-bag-table]")?.parentElement;
const positions = new Map<number, { href?: string; left: number; field?: string }>();
let currentIndex = history.state?.index ?? 0;
window.addEventListener("hashchange", () => {
  if (typeof history.state?.index === "number") currentIndex = history.state.index;
});
let instant = false;
let sidebarTop: number | undefined;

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
  instant = false;
  sidebarTop = undefined;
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
    root.removeAttribute("data-side-motion");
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
    const motion = pageMotion(event.from, event.to);
    // The sidebar only stays put between pages that share it. Scrolled down, the sticky sidebar returns to its
    // resting place on the new page, so naming it would leave a ghost of the old one fading out.
    const sidebar = motion === "sidebar" && window.scrollY === 0;
    root.toggleAttribute("data-side-motion", sidebar);
    event.newDocument.documentElement.toggleAttribute("data-side-motion", sidebar);
    sidebarTop = sidebar ? document.querySelector("[data-side-nav]")?.getBoundingClientRect().top : undefined;
    instant = motion === "none";
  };
});

// Astro has already scrolled the new page into place here, before the new state is captured.
document.addEventListener("astro:after-swap", () => {
  // A sticky sidebar jumps when the page returns to the top; the pill then moves with it instead of gliding.
  const top = document.querySelector("[data-side-nav]")?.getBoundingClientRect().top;
  if (sidebarTop !== undefined && top !== undefined && Math.abs(top - sidebarTop) > 1) {
    document.documentElement.removeAttribute("data-side-motion");
  }
  sidebarTop = undefined;
});

document.addEventListener("astro:before-swap", (event) => {
  // Skipping also stops the header marker from gliding between sections.
  if (instant) event.viewTransition.skipTransition();
  instant = false;
  void event.viewTransition.finished.finally(() => document.documentElement.removeAttribute("data-side-motion"));
  const origin = position(event.sourceElement);
  const traverse = event.navigationType === "traverse";
  const leavingIndex = traverse ? currentIndex : (history.state?.index ?? currentIndex);
  positions.set(leavingIndex, origin);
  const samePath = event.from.pathname === event.to.pathname;
  const restore = traverse ? positions.get(history.state?.index) : samePath ? origin : undefined;

  document.addEventListener("astro:after-swap", () => {
    currentIndex = history.state?.index ?? 0;
    const scroller = table();
    if (scroller && restore) scroller.scrollLeft = restore.left;
    if (event.to.hash) return;
    const filter = restore?.field && document.querySelector<HTMLElement>(`[data-autosubmit] [name="${CSS.escape(restore.field)}"]`);
    const link = traverse && restore?.href ? visibleLink(restore.href) : null;
    const current = samePath && event.from.search !== event.to.search ? document.querySelector<HTMLElement>("[data-queue-tabs] [aria-current]") : null;
    const side = /^\/(settings|help\/)/.test(event.from.pathname) &&
      [...document.querySelectorAll<HTMLElement>("[data-side-nav] [aria-current], [data-side-toggle]")].find((el) => el.getClientRects().length);
    const focus = filter || link || current || side || document.getElementById("main-content");
    focus?.focus({ preventScroll: true });
  }, { once: true });
});
