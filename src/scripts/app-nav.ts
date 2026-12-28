import { NAV_FROM_KEY, actions, demo, markInAppNav, navigate } from "../lib/client";
import { focusElement } from "../lib/focus-element";
import { keyboardShortcutsEnabled } from "../lib/shortcuts";
import { safeGetItem, safeRemoveItem } from "../lib/storage";
import { showToast } from "../lib/toast";

export const currentPath = () =>
  demo ? new URL(location.hash.slice(1) || "/", location.origin).pathname : location.pathname;

const setRewindNav = (hidden: boolean) =>
  document.querySelectorAll<HTMLElement>("[data-rewind-nav]").forEach((el) => {
    el.style.setProperty("display", hidden ? "none" : "");
  });

function isVisibleHeaderControl(el: HTMLElement): boolean {
  if (el.getAttribute("aria-hidden") === "true" || el.closest("[inert]")) return false;
  for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
    if (cur.hidden || cur.style.display === "none") return false;
    const style = getComputedStyle(cur);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

function focusRewindDismissFallback(dismiss: HTMLButtonElement) {
  const header = dismiss.closest("header") ?? document.querySelector<HTMLElement>("header[data-site-header], header");
  if (!header) return;
  const mainLinks = Array.from(header.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Main"] a[href]')).filter(
    isVisibleHeaderControl,
  );
  const settingsLink = header.querySelector<HTMLElement>("[data-settings-link]");
  const homeLink =
    header.querySelector<HTMLAnchorElement>("a[href]:not([data-back])") ??
    header.querySelector<HTMLAnchorElement>("a[href]");
  const target =
    mainLinks.at(-1) ??
    (settingsLink && isVisibleHeaderControl(settingsLink) ? settingsLink : null) ??
    (homeLink && isVisibleHeaderControl(homeLink) ? homeLink : null) ??
    Array.from(header.querySelectorAll<HTMLAnchorElement>("a[href]")).find(isVisibleHeaderControl) ??
    null;
  focusElement(target);
}

async function saveRewindDismissed(year: number) {
  const { error } = await actions.settings.update({ rewind_dismissed: year });
  if (error) showToast("Couldn’t save.", { error: true, description: error.message });
  return !error;
}

/** Wires the header and tab bar shared by the app and the demo. Returns a cleanup. */
export function initAppNav() {
  const ac = new AbortController();
  const { signal } = ac;
  // Each history entry records how many in-app steps lead to it, so Back only goes back within the app.
  let depth = 0;
  const trackDepth = (fresh: () => number) => {
    const saved = history.state?.navDepth;
    depth = typeof saved === "number" ? saved : fresh();
    if (saved !== depth) history.replaceState({ ...history.state, navDepth: depth }, "");
  };
  if (!demo) {
    const enter = (fallback: number) => {
      const from = safeGetItem(NAV_FROM_KEY);
      safeRemoveItem(NAV_FROM_KEY);
      trackDepth(() => (from !== null && Number.isInteger(Number(from)) ? Number(from) + 1 : fallback));
    };
    enter(0);
    // The client router swaps pages without a load; unmarked swaps (refreshes) keep the depth.
    document.addEventListener("astro:after-swap", () => enter(depth), { signal });
    // Clicks are captured so they run before the client router prevents the default.
    document.addEventListener(
      "click",
      (event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
        if (
          !link ||
          link.target ||
          link.hasAttribute("download") ||
          link.origin !== location.origin ||
          link.matches("[data-back]")
        )
          return;
        if (link.pathname === location.pathname && link.search === location.search && link.hash) return;
        markInAppNav();
      },
      { signal, capture: true },
    );
    document.addEventListener("submit", () => markInAppNav(), { signal });
  } else {
    trackDepth(() => 0);
    window.addEventListener("hashchange", () => trackDepth(() => depth + 1), { signal });
  }

  document.addEventListener(
    "click",
    async (event) => {
      const target = event.target as Element | null;
      // Close the sheet right away, before the next page loads. The sidebar is never open as a popover.
      if (target?.closest("a")) target.closest<HTMLElement>("[data-side-nav]:popover-open")?.hidePopover();
      const dismiss = target?.closest<HTMLButtonElement>("[data-rewind-dismiss]");
      if (dismiss) {
        const year = Number(dismiss.dataset.rewindDismiss);
        const rewindNav = dismiss.closest<HTMLElement>("[data-rewind-nav]");
        const active = document.activeElement;
        const hadFocus = Boolean(active && (active === dismiss || rewindNav?.contains(active)));
        setRewindNav(true);
        if (hadFocus) focusRewindDismissFallback(dismiss);
        if (!(await saveRewindDismissed(year))) return setRewindNav(false);
        showToast(`${year} Rewind hidden.`, {
          description: "Find it on the Stats page.",
          tone: "muted",
          action: {
            label: "Undo",
            onClick: () => {
              setRewindNav(false);
              void saveRewindDismissed(0).then((ok) => ok || setRewindNav(true));
            },
          },
        });
        return;
      }
      if (target?.closest("a[data-back]")) {
        if (depth > 0) {
          event.preventDefault();
          history.back();
        }
      }
    },
    { signal, capture: true },
  );

  // A short phone or large text can leave the current page below the sheet's fold.
  document.addEventListener(
    "toggle",
    (event) => {
      if (event.target instanceof Element && event.target.matches("[data-side-nav]:popover-open"))
        event.target.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
    },
    { signal, capture: true },
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (!keyboardShortcutsEnabled()) return;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector(":popover-open")) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable))
        return;
      const path = currentPath();
      const busy = () => Boolean(document.querySelector("main form:not([data-shortcut-safe])"));
      if (event.key === "n" && path !== "/add" && path !== "/rewind" && !busy()) {
        event.preventDefault();
        navigate("/add");
      } else if (event.key === "o" && path === "/" && !busy()) {
        const action = [...document.querySelectorAll<HTMLButtonElement>("[data-up-next-action]")].find(
          (el) => !el.disabled && el.getClientRects().length > 0,
        );
        if (action) {
          event.preventDefault();
          action.focus();
        }
      } else if (event.key === "/") {
        const search = document.querySelector<HTMLInputElement>("[data-search-input], input[type='search']");
        if (search) {
          event.preventDefault();
          search.focus();
          search.select();
        } else if (path !== "/all" && path !== "/add" && !busy()) {
          event.preventDefault();
          navigate("/all");
        }
      }
    },
    { signal },
  );

  return () => ac.abort();
}
