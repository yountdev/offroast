import { NETWORK_ERROR } from "../lib/client";
import { pageMotion } from "../lib/motion";
import { installBagImagePreload, preloadBagImage } from "../lib/preload-bag-image";
import { clearSavedScroll, flushQueuedToast, showToast } from "../lib/toast";

installBagImagePreload();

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
  return [...document.querySelectorAll<HTMLAnchorElement>(`a[href="${CSS.escape(href)}"]`)].find(
    (link) => link.getClientRects().length,
  );
}

function canGlide(next: Document, selector: string) {
  const marker = document.querySelector(selector);
  const target = next.querySelector(selector);
  if (!marker || !target) return false;
  if (marker.closest("a")?.getAttribute("href") === target.closest("a")?.getAttribute("href")) return false;
  const { top, bottom } = marker.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight && bottom > top;
}

function clearMotion() {
  document.documentElement.removeAttribute("data-skip-nav-motion");
  document.documentElement.removeAttribute("data-side-motion");
}

function isDemoPath(pathname: string) {
  return pathname.replace(/\/+$/, "") === "/demo";
}

function holdUntilAborted(signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

function handleLoadFailure(to: URL): boolean {
  clearSavedScroll();
  if (document.querySelector("[data-toast-host]") && !isDemoPath(to.pathname)) {
    flushQueuedToast();
    showToast(NETWORK_ERROR, { id: "nav-offline", error: true });
    return true;
  }
  location.assign(to.href);
  return false;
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
  event.signal.addEventListener(
    "abort",
    () => {
      clear();
      clearMotion();
      sidebarTop = undefined;
    },
    { once: true },
  );
  const load = event.loader;
  event.loader = async () => {
    try {
      await load();
    } catch {
      clear();
      clearMotion();
      sidebarTop = undefined;
      event.preventDefault();
      if (!event.signal.aborted && handleLoadFailure(event.to)) {
        await holdUntilAborted(event.signal);
      }
      return;
    } finally {
      clear();
    }
    if (event.signal.aborted || event.defaultPrevented || !event.newDocument) {
      clearMotion();
      sidebarTop = undefined;
      // Astro sets event.newDocument to the fetched HTML before calling preventDefault() for pages without ClientRouter.
      const loadedNonRouterPage = Boolean(event.newDocument && event.newDocument !== document);
      if (!event.signal.aborted && !loadedNonRouterPage && handleLoadFailure(event.to)) {
        await holdUntilAborted(event.signal);
      }
      return;
    }
    const motion = pageMotion(event.from, event.to);
    const next = event.newDocument;
    const preloadHref = next.querySelector<HTMLLinkElement>('link[rel="preload"][as="image"]')?.getAttribute("href");
    if (preloadHref) preloadBagImage(preloadHref);
    const nav =
      canGlide(next, '[data-site-header] [aria-current="page"] > [data-nav-marker]') ||
      canGlide(next, '[data-tabbar] [aria-current="page"] > [data-nav-marker]');
    // The sidebar only stays put between pages that share it. Scrolled down, the sticky sidebar returns to its
    // resting place on the new page, so naming it would leave a ghost of the old one fading out.
    const sidebar =
      motion === "sidebar" && window.scrollY === 0 && canGlide(next, '[aria-current="page"] > [data-side-marker]');
    // Decide before Astro captures the old page, and use the same names in both snapshots.
    for (const html of [root, next.documentElement]) {
      html.toggleAttribute("data-skip-nav-motion", !nav);
      html.toggleAttribute("data-side-motion", sidebar);
    }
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
  if (instant) {
    event.viewTransition.ready.catch(() => {});
    event.viewTransition.skipTransition();
  }
  instant = false;
  void event.viewTransition.finished.finally(clearMotion).catch(() => {});
  const origin = position(event.sourceElement);
  const traverse = event.navigationType === "traverse";
  const leavingIndex = traverse ? currentIndex : (history.state?.index ?? currentIndex);
  positions.set(leavingIndex, origin);
  const samePath = event.from.pathname === event.to.pathname;
  const restore = traverse ? positions.get(history.state?.index) : samePath ? origin : undefined;

  document.addEventListener(
    "astro:after-swap",
    () => {
      currentIndex = history.state?.index ?? 0;
      const scroller = table();
      if (scroller && restore) scroller.scrollLeft = restore.left;
      if (event.to.hash) {
        if (samePath && event.to.hash === "#spending") {
          const hashTarget = document.getElementById("spending");
          const spendControl = hashTarget?.querySelector<HTMLElement>(
            "[data-spend-years] [aria-current], [data-spend-year]",
          );
          (spendControl ?? hashTarget)?.focus({ preventScroll: true });
        }
        return;
      }
      const filter =
        restore?.field &&
        document.querySelector<HTMLElement>(`[data-autosubmit] [name="${CSS.escape(restore.field)}"]`);
      const link = traverse && restore?.href ? visibleLink(restore.href) : null;
      const current =
        samePath && event.from.search !== event.to.search
          ? document.querySelector<HTMLElement>("[data-queue-tabs] [aria-current]")
          : null;
      const side =
        /^\/(settings|help\/)/.test(event.from.pathname) &&
        [...document.querySelectorAll<HTMLElement>("[data-side-nav] [aria-current], [data-side-toggle]")].find(
          (el) => el.getClientRects().length,
        );
      const focus = filter || link || current || side || document.getElementById("main-content");
      focus?.focus({ preventScroll: true });
    },
    { once: true },
  );
});
