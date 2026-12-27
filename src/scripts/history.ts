import { demo, route } from "../lib/client";

export const SEARCH_DELAY = 300;
const FOCUS_KEY = "history:search-focus";
type Focus = { sent: string; value: string; start: number | null; end: number | null };

type Go = (href: string, options: { history: "push" | "replace" }) => unknown;
const reload: Go = (href, { history }) => (history === "replace" ? location.replace(href) : location.assign(href));

export function initHistoryPage(go: Go) {
  if (!document.querySelector("form[data-autosubmit]")) return;
  document.addEventListener("astro:before-swap", initHistory(go), { once: true });
}

export function initHistory(go: Go = reload) {
  const currentSearch = demo ? (location.hash.split("?")[1] ?? "") : location.search.slice(1);
  const timers = new Set<ReturnType<typeof setTimeout>>();

  document.querySelectorAll<HTMLFormElement>("form[data-autosubmit]").forEach((form) => {
    const search = form.querySelector<HTMLInputElement>("input[type='search']");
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
      const focus: Focus = { sent, value: search.value, start: search.selectionStart, end: search.selectionEnd };
      sessionStorage.setItem(FOCUS_KEY, JSON.stringify(focus));
    };
    const submit = (typed = false) => {
      cancel();
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(form)) {
        const trimmed = String(value).trim();
        if (trimmed) params.set(key, trimmed);
      }
      params.delete("page");
      const next = params.toString();
      if (next === currentSearch) return;
      if (typed) remember(params.get("q") ?? "");
      else sessionStorage.removeItem(FOCUS_KEY);
      const target = route("/all" + (next ? "?" + next : ""));
      // Typing replaces the entry so Back skips each partial query
      go(target, { history: typed ? "replace" : "push" });
    };
    form.addEventListener("change", (event) => {
      if ((event.target as HTMLElement).tagName === "SELECT") submit();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit();
    });
    if (!search) return;
    search.addEventListener("input", () => {
      cancel();
      const pending = sessionStorage.getItem(FOCUS_KEY);
      if (pending) remember((JSON.parse(pending) as Focus).sent);
      schedule();
    });
    search.addEventListener("search", () => {
      if (!search.value.trim()) submit(document.activeElement === search);
    });

    const saved = sessionStorage.getItem(FOCUS_KEY);
    sessionStorage.removeItem(FOCUS_KEY);
    if (!saved) return;
    try {
      const { sent, value, start, end } = JSON.parse(saved) as Focus;
      if (sent !== (new URLSearchParams(currentSearch).get("q") ?? "")) return;
      const typedAhead = value !== search.value;
      search.value = value;
      search.focus({ preventScroll: true });
      if (start !== null && end !== null) search.setSelectionRange(start, end);
      if (typedAhead) schedule();
    } catch {}
  });

  return () => {
    for (const id of timers) clearTimeout(id);
    timers.clear();
  };
}
