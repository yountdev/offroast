import { NAV_FROM_KEY, actions, demo, markInAppNav, navigate } from "../lib/client";
import { showToast } from "../lib/toast";

export const currentPath = () => (demo ? new URL(location.hash.slice(1) || "/", location.origin).pathname : location.pathname);

const setRewindNav = (hidden: boolean) =>
  document.querySelectorAll<HTMLElement>("[data-rewind-nav]").forEach((el) => el.style.setProperty("display", hidden ? "none" : ""));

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
  const closeMore = () => document.querySelector<HTMLElement>("[data-more-menu]:popover-open")?.hidePopover();
  if (!demo) {
    const from = sessionStorage.getItem(NAV_FROM_KEY);
    sessionStorage.removeItem(NAV_FROM_KEY);
    trackDepth(() => (from !== null && Number.isInteger(Number(from)) ? Number(from) + 1 : 0));
    document.addEventListener(
      "click",
      (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
        if (!link || link.target || link.hasAttribute("download") || link.origin !== location.origin || link.matches("[data-back]")) return;
        if (link.pathname === location.pathname && link.search === location.search && link.hash) return;
        markInAppNav();
      },
      { signal },
    );
    document.addEventListener("submit", () => markInAppNav(), { signal });
  } else {
    trackDepth(() => 0);
    window.addEventListener(
      "hashchange",
      () => {
        trackDepth(() => depth + 1);
        closeMore();
      },
      { signal },
    );
  }

  document.addEventListener(
    "click",
    async (event) => {
      const target = event.target as Element | null;
      const dismiss = target?.closest<HTMLButtonElement>("[data-rewind-dismiss]");
      if (dismiss) {
        const year = Number(dismiss.dataset.rewindDismiss);
        setRewindNav(true);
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
      if (target?.closest("[data-more-menu] a")) closeMore();
      if (target?.closest("a[data-back]")) {
        if (depth > 0) {
          event.preventDefault();
          history.back();
        }
      }
    },
    { signal },
  );

  const menuItems = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>("a, button")];
  document.addEventListener(
    "toggle",
    (event) => {
      const menu = event.target as HTMLElement;
      if (!menu.matches?.("[data-more-menu]")) return;
      const open = (event as ToggleEvent).newState === "open";
      document.querySelector("[data-more-button]")?.setAttribute("aria-expanded", String(open));
      if (open) menuItems(menu)[0]?.focus();
    },
    { capture: true, signal },
  );

  document.addEventListener(
    "keydown",
    (event) => {
      const menu = (event.target as Element | null)?.closest?.<HTMLElement>("[data-more-menu]");
      if (menu) {
        const items = menuItems(menu);
        const idx = items.indexOf(document.activeElement as HTMLElement);
        const next = { ArrowDown: idx + 1, ArrowUp: idx - 1 + items.length, Home: 0, End: items.length - 1 }[event.key];
        if (next !== undefined && items.length) {
          event.preventDefault();
          items[next % items.length]?.focus();
        }
        return;
      }
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector(":popover-open")) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable)) return;
      const path = currentPath();
      const busy = () => Boolean(document.querySelector("main form:not([data-shortcut-safe])"));
      if (event.key === "n" && path !== "/add" && path !== "/rewind" && !busy()) {
        event.preventDefault();
        navigate("/add");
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

export function initSettingsNav() {
  const scroller = document.querySelector<HTMLElement>("[data-settings-scroller]");
  if (!scroller) return () => {};
  const current = scroller.querySelector<HTMLElement>("[aria-current=page]");
  const update = () => {
    scroller.toggleAttribute("data-start", scroller.scrollLeft <= 2);
    scroller.toggleAttribute("data-end", scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2);
  };
  scroller.addEventListener("scroll", update, { passive: true });
  if (current && window.matchMedia("(max-width: 63.99rem)").matches) {
    scroller.scrollLeft = current.offsetLeft - (scroller.clientWidth - current.offsetWidth) / 2;
  }
  update();
  return () => scroller.removeEventListener("scroll", update);
}
