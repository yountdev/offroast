import type MiniSearchType from "minisearch";
import { helpFeedbackUrl } from "../lib/feedback";

interface HelpSearchHit {
  id: string;
  slug: string;
  title: string;
  topic: string;
  text: string;
}

const STATUS_DEBOUNCE_MS = 250;
const LOAD_ERROR_MESSAGE = "Couldn’t load help search.";
const SNIPPET_LIMIT = 120;
const RESULTS_BASE_CLASSES =
  "absolute top-full z-30 mt-2 max-h-[min(32rem,calc(100dvh-14rem))] w-full overflow-y-auto overscroll-contain rounded-md border border-line bg-surface p-2 shadow-float sm:w-[min(32rem,calc(100vw-2.5rem))]";

export function snippet(text: string): string {
  if (text.length <= SNIPPET_LIMIT) return text;
  const truncated = text.slice(0, SNIPPET_LIMIT);
  const lastSpace = truncated.search(/\s\S*$/);
  const cut = lastSpace > 0 ? truncated.slice(0, lastSpace) : truncated.slice(0, SNIPPET_LIMIT - 1);
  const cleaned = cut.replace(/[\s,.;:!?—–-]+$/u, "");
  return `${cleaned || truncated.slice(0, SNIPPET_LIMIT - 1).trimEnd()}…`;
}

let cachedIndex: MiniSearchType | null = null;
let loadingIndex: Promise<MiniSearchType> | null = null;

function loadIndex(): Promise<MiniSearchType> {
  if (cachedIndex) return Promise.resolve(cachedIndex);
  loadingIndex ??= import("../components/help/search")
    .then(({ createHelpIndex }) => {
      cachedIndex = createHelpIndex();
      return cachedIndex;
    })
    .catch((err) => {
      loadingIndex = null;
      throw err;
    });
  return loadingIndex;
}

function buildSearchingState(): HTMLParagraphElement {
  const p = document.createElement("p");
  p.className = "m-0 px-4 py-3 text-ui text-muted sm:px-5";
  p.textContent = "Searching…";
  return p;
}

function buildErrorState(onRetry: () => void): HTMLDivElement {
  const wrap = document.createElement("div");
  wrap.className = "flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5";

  const p = document.createElement("p");
  p.className = "m-0 text-ui text-danger";
  p.textContent = LOAD_ERROR_MESSAGE;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-quiet btn-small cursor-pointer";
  button.textContent = "Try again";
  button.addEventListener("click", onRetry);

  wrap.appendChild(p);
  wrap.appendChild(button);
  return wrap;
}

function buildEmptyState(query: string): HTMLParagraphElement {
  const p = document.createElement("p");
  p.className = "m-0 px-4 py-3 text-ui text-muted sm:px-5";
  p.appendChild(document.createTextNode(`No help matches “${query}”. Try fewer or different words, or `));

  const link = document.createElement("a");
  link.href = helpFeedbackUrl(`Search for “${query}”`);
  link.target = "_blank";
  link.rel = "noopener";
  link.appendChild(document.createTextNode("ask for a topic on GitHub"));

  const srOnly = document.createElement("span");
  srOnly.className = "sr-only";
  srOnly.textContent = " (opens in a new tab)";
  link.appendChild(srOnly);

  p.appendChild(link);
  p.appendChild(document.createTextNode("."));
  return p;
}

function buildResultsList(results: HelpSearchHit[]): HTMLUListElement {
  const ul = document.createElement("ul");
  ul.className = "m-0 list-none divide-y divide-line p-0";

  for (const r of results) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = `/help/${r.slug}${r.id ? `#${r.id}` : ""}`;
    a.className = "group grid gap-0.5 px-4 py-3 no-underline hover:bg-sunken sm:px-5";

    const title = document.createElement("span");
    title.className =
      "font-medium text-ink underline decoration-transparent underline-offset-[0.18em] group-hover:decoration-current";
    title.textContent = r.title;

    const topic = document.createElement("span");
    topic.className = "text-label text-muted";
    topic.textContent = r.topic;

    const text = document.createElement("span");
    text.className = "text-ui text-muted";
    text.textContent = snippet(r.text);

    a.appendChild(title);
    a.appendChild(topic);
    a.appendChild(text);
    li.appendChild(a);
    ul.appendChild(li);
  }

  return ul;
}

export function initHelpSearch(scope: HTMLElement | Document | DocumentFragment = document): () => void {
  const root =
    scope instanceof HTMLElement && scope.matches("[data-help-search]")
      ? scope
      : scope.querySelector("[data-help-search]");
  if (!(root instanceof HTMLElement)) return () => {};

  const input = root.querySelector("[data-search-input]");
  if (!(input instanceof HTMLInputElement)) return () => {};

  const status = root.querySelector("[data-search-status]");
  const resultsClasses = `${root.dataset.searchAlign === "left" ? "left-0" : "right-0"} ${RESULTS_BASE_CLASSES}`;
  const controller = new AbortController();
  const { signal } = controller;

  let index: MiniSearchType | null = cachedIndex;
  let loading = false;
  let loadFailed = false;
  let resultsEl: HTMLDivElement | null = null;
  let announced = "";
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const updateStatus = (next: string) => {
    if (statusTimer !== null) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    if (next === "") {
      announced = "";
      if (status) status.textContent = "";
      return;
    }
    if (next === announced) return;
    statusTimer = setTimeout(() => {
      statusTimer = null;
      announced = next;
      if (status) status.textContent = next;
    }, STATUS_DEBOUNCE_MS);
  };

  const render = () => {
    const q = input.value.trim();
    if (!q) {
      resultsEl?.remove();
      resultsEl = null;
      updateStatus("");
      return;
    }

    if (!resultsEl) {
      resultsEl = document.createElement("div");
      resultsEl.setAttribute("data-search-results", "");
      resultsEl.className = resultsClasses;
      root.appendChild(resultsEl);
    }

    if (loadFailed) {
      resultsEl.replaceChildren(
        buildErrorState(() => {
          input.focus();
          ensureIndex();
        }),
      );
      updateStatus(LOAD_ERROR_MESSAGE);
      return;
    }

    if (index === null) {
      resultsEl.replaceChildren(buildSearchingState());
      updateStatus("Searching…");
      return;
    }

    const results = index.search(q).slice(0, 5) as unknown as HelpSearchHit[];
    if (results.length === 0) {
      resultsEl.replaceChildren(buildEmptyState(q));
      updateStatus(`No help matches “${q}”.`);
      return;
    }

    resultsEl.replaceChildren(buildResultsList(results));
    updateStatus(`${results.length} ${results.length === 1 ? "result" : "results"}`);
  };

  const ensureIndex = () => {
    if (index !== null || loading) return;
    const retrying = loadFailed;
    loading = true;
    loadFailed = false;
    if (retrying) {
      announced = "";
      if (input.value.trim()) render();
    }
    void loadIndex().then(
      (loaded) => {
        loading = false;
        if (disposed) return;
        index = loaded;
        loadFailed = false;
        if (input.value.trim()) render();
      },
      () => {
        loading = false;
        if (disposed) return;
        loadFailed = true;
        if (input.value.trim()) render();
      },
    );
  };

  input.addEventListener("focus", ensureIndex, { signal });
  input.addEventListener(
    "input",
    () => {
      ensureIndex();
      render();
    },
    { signal },
  );

  root.addEventListener(
    "keydown",
    (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !input.value.trim()) return;
      const returnFocus = document.activeElement !== input && root.contains(document.activeElement);
      input.value = "";
      render();
      if (returnFocus) input.focus();
    },
    { signal },
  );

  document.addEventListener(
    "pointerdown",
    (e: PointerEvent) => {
      if (input.value.trim() && !root.contains(e.target as Node)) {
        input.value = "";
        render();
      }
    },
    { signal },
  );

  return () => {
    disposed = true;
    controller.abort();
    if (statusTimer !== null) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    resultsEl?.remove();
    resultsEl = null;
  };
}
