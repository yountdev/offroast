import { demo, route } from "../lib/client";
import { announceInRegion } from "../lib/live-region";
import { safeGetJson, safeRemoveItem, safeSetItem } from "../lib/storage";
import { initBagRowTags } from "./bag-row-tags";
import { initBagTableScroll } from "./bag-table-scroll";

export const SEARCH_DELAY = 300;
const FOCUS_KEY = "history:search-focus";
type Focus = { sent: string; value: string; start: number | null; end: number | null; scrollY: number };

type Go = (href: string, options: { history: "push" | "replace" }) => unknown;
const reload: Go = (href, { history }) => (history === "replace" ? location.replace(href) : location.assign(href));

export function initHistoryPage(go: Go) {
  if (!document.querySelector("form[data-autosubmit]")) return;
  document.addEventListener("astro:before-swap", initHistory(go), { once: true });
}

export function initHistory(go: Go = reload) {
  let currentSearch = demo ? (location.hash.split("?")[1] ?? "") : location.search.slice(1);
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const events = new AbortController();
  const { signal } = events;
  let inFlight: AbortController | undefined;
  let stopRowTags: (() => void) | undefined;
  let stopTableScroll: (() => void) | undefined;

  document.querySelectorAll<HTMLFormElement>("form[data-autosubmit]").forEach((form) => {
    const search = form.querySelector<HTMLInputElement>("input[type='search']");
    const sheet = form.querySelector<HTMLElement>("[data-filter-sheet]");
    const moreToggle = form.querySelector<HTMLButtonElement>("[data-more-filters]");
    const moreLabel = form.querySelector<HTMLElement>("[data-more-filters-label]");
    const morePanel = form.querySelector<HTMLElement>("[data-more-panel]");
    const sheetSelects = [...form.querySelectorAll("[data-filter-sheet] select")] as unknown as HTMLSelectElement[];
    const initialValues = new Map(sheetSelects.map((el) => [el, el.value]));
    let applying = false;

    const getSheetDialog = (): HTMLDialogElement | null => {
      if (!sheet) return null;
      if (sheet instanceof HTMLDialogElement) return sheet;
      return sheet.closest<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]");
    };
    const closeSheet = () => {
      const dialog = getSheetDialog();
      if (dialog?.open) dialog.close("navigate");
    };
    const desktop = typeof matchMedia === "function" ? matchMedia("(min-width: 40rem)") : null;
    const isDesktop = () => desktop === null || desktop.matches;

    const syncSelectStyle = (el: HTMLSelectElement) => {
      const active = el.value.trim().length > 0;
      el.classList.toggle("border-ink", active);
      el.classList.toggle("bg-sunken", active);
      el.classList.toggle("font-semibold", active);
      el.classList.toggle("text-ink", active);
      el.classList.toggle("text-muted", !active);
    };

    const syncStagedSheetState = () => {
      let stagedTotal = 0;
      let stagedSecondary = 0;
      for (const el of sheetSelects) {
        syncSelectStyle(el);
        if (el.value.trim()) {
          stagedTotal += 1;
          if (morePanel?.contains(el)) stagedSecondary += 1;
        }
      }
      if (moreLabel) {
        moreLabel.textContent = stagedSecondary > 0 ? `More filters (${stagedSecondary})` : "More filters";
      }
      const sheetClear = form.querySelector<HTMLElement>("[data-clear-filters]");
      if (sheetClear) {
        sheetClear.classList.toggle("hidden", stagedTotal === 0);
      }
    };

    const restoreStagedSelects = () => {
      for (const el of sheetSelects) {
        el.value = initialValues.get(el) ?? "";
      }
      syncStagedSheetState();
    };

    if (desktop && sheet) {
      desktop.addEventListener(
        "change",
        (event) => {
          if (event.matches) closeSheet();
        },
        { signal },
      );
    }
    sheet?.addEventListener(
      "close",
      () => {
        if (!applying) {
          restoreStagedSelects();
        }
        applying = false;
      },
      { signal },
    );
    sheet?.addEventListener(
      "click",
      (event) => {
        const link = (event.target as Element | null)?.closest("a");
        if (!link) return;
        if (link.hasAttribute("data-clear-filters")) {
          const hasCommittedFilter = [...initialValues.values()].some((v) => v.trim().length > 0);
          if (!hasCommittedFilter) {
            event.preventDefault();
            restoreStagedSelects();
            closeSheet();
            return;
          }
          applying = true;
        }
        closeSheet();
      },
      { signal },
    );

    if (moreToggle && morePanel) {
      moreToggle.addEventListener(
        "click",
        () => {
          const open = moreToggle.getAttribute("aria-expanded") === "true";
          moreToggle.setAttribute("aria-expanded", String(!open));
          morePanel.hidden = open;
        },
        { signal },
      );
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timers.delete(timer);
      timer = undefined;
    };
    const schedule = () => {
      cancel();
      const id = setTimeout(() => {
        timers.delete(id);
        timer = undefined;
        submit(true);
      }, SEARCH_DELAY);
      timer = id;
      timers.add(id);
    };
    const remember = (sent: string) => {
      if (!search || document.activeElement !== search) return;
      const focus: Focus = {
        sent,
        value: search.value,
        start: search.selectionStart,
        end: search.selectionEnd,
        scrollY: window.scrollY,
      };
      safeSetItem(FOCUS_KEY, JSON.stringify(focus));
    };
    const liveSwap = async (target: string, next: string) => {
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      try {
        const res = await fetch(target, { headers: { Accept: "text/html" }, signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!res.ok || res.redirected) {
          remember(new URLSearchParams(next).get("q") ?? "");
          go(target, { history: "replace" });
          return;
        }
        const doc = new DOMParser().parseFromString(await res.text(), "text/html");
        if (controller.signal.aborted) return;
        const nextResults = doc.querySelector("[data-history-results]");
        const curResults = document.querySelector("[data-history-results]");
        if (!nextResults || !curResults) {
          remember(new URLSearchParams(next).get("q") ?? "");
          go(target, { history: "replace" });
          return;
        }
        stopRowTags?.();
        stopTableScroll?.();
        curResults.replaceWith(nextResults);
        const nextCount = doc.querySelector("[data-history-count]");
        const curCount = document.querySelector("[data-history-count]");
        if (nextCount && curCount) curCount.replaceWith(nextCount);
        const nextClear = doc.querySelector("[data-clear-all-slot]");
        const curClear = form.querySelector("[data-clear-all-slot]");
        if (nextClear && curClear) curClear.replaceWith(nextClear);
        const nextHref = doc.querySelector<HTMLAnchorElement>("[data-clear-filters]")?.getAttribute("href");
        const curSheetClear = form.querySelector<HTMLAnchorElement>("[data-clear-filters]");
        if (nextHref && curSheetClear) curSheetClear.setAttribute("href", nextHref);
        const nextChips = doc.querySelector("[data-active-filters]");
        const curChips = form.querySelector("[data-active-filters]");
        if (nextChips && curChips) curChips.replaceWith(nextChips);
        const hasTable = Boolean(document.querySelector("[data-bag-table]"));
        stopRowTags = hasTable ? initBagRowTags() : undefined;
        stopTableScroll = hasTable ? initBagTableScroll() : undefined;
        currentSearch = next;
        history.replaceState(history.state, "", target);
        const message =
          nextResults.getAttribute("data-history-summary")?.trim() || nextCount?.textContent?.trim() || "";
        announceInRegion(document.querySelector<HTMLElement>("[data-history-status]"), message, { reannounce: true });
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        remember(new URLSearchParams(next).get("q") ?? "");
        go(target, { history: "replace" });
      }
    };
    const submit = (typed = false) => {
      cancel();
      inFlight?.abort();
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(form)) {
        const trimmed = String(value).trim();
        if (trimmed) params.set(key, trimmed);
      }
      params.delete("page");
      const next = params.toString();
      if (next === currentSearch) {
        if (!typed) closeSheet();
        return;
      }
      const target = route("/all" + (next ? "?" + next : ""));
      if (typed && !demo && document.querySelector("[data-history-results]")) {
        void liveSwap(target, next);
        return;
      }
      if (typed) remember(params.get("q") ?? "");
      else {
        applying = Boolean(getSheetDialog()?.open);
        safeRemoveItem(FOCUS_KEY);
        closeSheet();
      }
      // Typing replaces the entry so Back skips each partial query
      go(target, { history: typed ? "replace" : "push" });
    };
    form.addEventListener(
      "change",
      (event) => {
        const target = event.target as HTMLElement;
        if (target.tagName !== "SELECT") return;
        if (!isDesktop() && sheet?.contains(target)) {
          syncStagedSheetState();
          return;
        }
        submit();
      },
      { signal },
    );
    form.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        submit();
      },
      { signal },
    );
    if (!search) return;
    search.addEventListener(
      "input",
      () => {
        cancel();
        const pending = safeGetJson<Partial<Focus>>(FOCUS_KEY);
        if (pending && typeof pending === "object" && typeof pending.sent === "string") remember(pending.sent);
        schedule();
      },
      { signal },
    );
    search.addEventListener(
      "search",
      () => {
        if (!search.value.trim()) submit(document.activeElement === search);
      },
      { signal },
    );

    const saved = safeGetJson<Partial<Focus>>(FOCUS_KEY);
    safeRemoveItem(FOCUS_KEY);
    if (!saved || typeof saved !== "object") {
      if (document.activeElement !== search) search.value = new URLSearchParams(currentSearch).get("q") ?? "";
      return;
    }
    const { sent, value, start, end, scrollY } = saved;
    if (typeof sent !== "string" || typeof value !== "string") return;
    if (sent !== (new URLSearchParams(currentSearch).get("q") ?? "")) return;
    const typedAhead = value !== search.value;
    if (typeof scrollY === "number" && window.scrollY !== scrollY) {
      window.scrollTo({ top: scrollY, behavior: "instant" });
    }
    search.value = value;
    search.focus({ preventScroll: true });
    if (typeof start === "number" && typeof end === "number") search.setSelectionRange(start, end);
    if (typedAhead) schedule();
  });

  return () => {
    events.abort();
    inFlight?.abort();
    stopRowTags?.();
    stopTableScroll?.();
    for (const id of timers) clearTimeout(id);
    timers.clear();
  };
}
