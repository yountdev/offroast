import { NETWORK_ERROR, actions, demo, navigate, refresh, route } from "./client";
import { dismissToasts, hasVisibleToasts, mountToastHost, pushToast } from "./toast-host";
import { hasUnsavedChanges } from "./unsaved";
import { LATEST_CHANGELOG_ENTRY } from "../data/changelog";
import { localToday } from "../shared/dates";

export { dismissToasts };

const TOAST_KEY = (demo ? "demo:" : "") + "offroast-toast";
const SCROLL_KEY = (demo ? "demo:" : "") + "bag-actions-scroll";

type UndoDates = { opened_on?: string | null; emptied_on?: string | null };
type UndoState = { state: "sealed" | "open" | "empty" } & UndoDates;
export type UndoSpec =
  | ({ type: "state"; id: number; doses?: boolean } & UndoState)
  | { type: "thaw"; id: number }
  | { type: "freeze"; id: number; doses?: boolean; restore?: UndoState }
  | { type: "restore"; id: number };

async function runUndo(undo: UndoSpec, today: string): Promise<{ error?: { message: string } }> {
  if (undo.type === "restore") return actions.bags.restore({ id: undo.id });
  if (undo.type === "thaw") return actions.bags.thaw({ id: undo.id, today });
  if (undo.type === "state") {
    const { type: _, doses, ...patch } = undo;
    const restored = await actions.bags.update({ ...patch, today });
    if (restored.error || !doses) return restored;
    return actions.bags.freeze({ id: undo.id, today, mode: "doses" });
  }
  if (undo.restore) {
    const restored = await actions.bags.update({ id: undo.id, ...undo.restore, today });
    if (restored.error) return restored;
  }
  return actions.bags.freeze({ id: undo.id, today, ...(undo.doses && { mode: "doses" }) });
}
export type ToastLink = { label: string; href: string };
export type ToastAction = { label: string; onClick: () => void };
export type ToastTone = "default" | "sealed" | "open" | "frozen" | "muted";
export type ToastSpec = {
  id?: string | number;
  message: string;
  description?: string;
  error?: boolean;
  tone?: ToastTone;
  undo?: UndoSpec;
  link?: ToastLink;
  focusUpNext?: boolean;
};

interface ParsedToast {
  title: string;
  description?: string;
  dedupeId?: string;
  tone?: ToastTone;
}

const BAG_SUFFIXES: Array<{ re: RegExp; title: string; tone?: ToastTone }> = [
  { re: /^(.+?)\s+thawed and marked empty\.?$/i, title: "Thawed & finished", tone: "muted" },
  { re: /^(.+?)\s+thawed and opened\.?$/i, title: "Thawed & opened", tone: "open" },
  { re: /^(.+?)\s+thawed and marked sealed\.?$/i, title: "Thawed", tone: "sealed" },
  { re: /^(.+?)\s+frozen\.?$/i, title: "Frozen", tone: "frozen" },
  { re: /^(.+?)\s+thawed\.?$/i, title: "Thawed" },
  { re: /^(.+?)\s+reopened\.?$/i, title: "Reopened", tone: "open" },
  { re: /^(.+?)\s+opened\.?$/i, title: "Opened", tone: "open" },
  { re: /^(.+?)\s+marked empty\.?$/i, title: "Marked empty", tone: "muted" },
  { re: /^(.+?)\s+marked sealed\.?$/i, title: "Marked sealed", tone: "sealed" },
];

function parseToastMessage(message: string): ParsedToast {
  for (const { re, title, tone } of BAG_SUFFIXES) {
    const match = message.match(re);
    if (match) {
      const subject = match[1].trim();
      return {
        title,
        description: subject,
        dedupeId: `subject:${subject.toLocaleLowerCase()}`,
        tone,
      };
    }
  }

  let match = message.match(/^Deleted\s+(.+?)\.?$/);
  if (match) {
    return { title: "Deleted", description: match[1].trim(), tone: "muted" };
  }

  match = message.match(/^Added\s+(.+?)\.?$/);
  if (match) {
    return { title: "Added", description: match[1].trim(), tone: "open" };
  }

  match = message.match(/^Renamed to\s+(.+?)\.?$/);
  if (match) {
    return { title: "Renamed", description: match[1].trim(), tone: "default" };
  }

  match = message.match(/^Merged\s+(.+?)\s+into\s+(.+?)\.?$/);
  if (match) {
    return { title: "Merged", description: `${match[1].trim()} into ${match[2].trim()}`, tone: "default" };
  }

  match = message.match(/^(.+?)\s+is now\s+(.+?)\.?$/);
  if (match) {
    return {
      title: `Family: ${match[2].trim()}`,
      description: match[1].trim(),
      dedupeId: `family:${match[1].trim().toLocaleLowerCase()}`,
      tone: "default",
    };
  }

  return { title: message };
}

function inferTone(message: string): ToastTone {
  if (/\bfrozen\b/i.test(message)) return "frozen";
  if (/\bsealed\b/i.test(message)) return "sealed";
  if (/\b(opened|reopened|added|saved|restored|undone)\b/i.test(message)) return "open";
  if (/\b(deleted|removed|marked empty)\b/i.test(message)) return "muted";
  return "default";
}

export function saveScroll() {
  try {
    sessionStorage.setItem(
      SCROLL_KEY,
      JSON.stringify({ path: location.pathname + location.search + location.hash, y: window.scrollY }),
    );
  } catch {
    // ignore storage errors
  }
}

export function clearSavedScroll() {
  try {
    sessionStorage.removeItem(SCROLL_KEY);
  } catch {
    // ignore storage errors
  }
}

export function restoreScroll() {
  try {
    const saved = sessionStorage.getItem(SCROLL_KEY);
    if (!saved) return;
    sessionStorage.removeItem(SCROLL_KEY);
    const { path, y } = JSON.parse(saved) as { path: string; y: number };
    // The demo routes through the hash; elsewhere a refresh may drop the hash before this runs.
    const here = location.pathname + location.search + (demo ? location.hash : "");
    if ((demo ? path : path.split("#")[0]) === here) window.scrollTo(0, y);
  } catch {
    // ignore malformed scroll payload
  }
}

export function queueToast(spec: ToastSpec) {
  try {
    sessionStorage.setItem(TOAST_KEY, JSON.stringify(spec));
  } catch {
    // ignore storage errors
  }
}

export function reloadWithToast(spec?: ToastSpec) {
  if (spec) queueToast(spec);
  saveScroll();
  refresh();
}

function currentRoutePath(): string {
  if (typeof location === "undefined") return "/";
  let pathname = location.pathname;
  if (demo) {
    try {
      pathname = new URL(location.hash.slice(1) || "/", location.origin).pathname;
    } catch {
      pathname = "/";
    }
  }
  return pathname.replace(/\/+$/, "") || "/";
}

export function showToast(
  message: string,
  opts: {
    id?: string | number;
    description?: string;
    error?: boolean;
    tone?: ToastTone;
    undo?: UndoSpec;
    link?: ToastLink;
    action?: ToastAction;
    duration?: number;
    release?: boolean;
  } = {},
) {
  const parsed = opts.error || opts.description !== undefined ? { title: message } : parseToastMessage(message);
  const title = parsed.title;
  const description = opts.description ?? parsed.description;
  const duration = opts.duration ?? (opts.error ? 6500 : opts.undo ? 8000 : opts.link ? 6000 : 4500);
  const persistent = duration === Number.POSITIVE_INFINITY;

  const id =
    opts.id ??
    (opts.undo
      ? opts.undo.type === "restore"
        ? `deleted-bag-${opts.undo.id}`
        : `bag-${opts.undo.id}`
      : parsed.dedupeId);

  let className: string | undefined;
  let finalDescription = description;
  if (!opts.error) {
    const tone = opts.tone ?? parsed.tone ?? inferTone(message);
    className = `offroast-toast-${tone}`;
    if (opts.release) className += " offroast-toast-release";
  } else if (!finalDescription) {
    finalDescription = message;
  }
  if (persistent) {
    className = className ? `${className} offroast-toast-persistent` : "offroast-toast-persistent";
  }

  let action: ToastAction | undefined;
  if (opts.undo) {
    const undoSpec = opts.undo;
    const originRoute = currentRoutePath();
    action = {
      label: "Undo",
      onClick: () => {
        void (async () => {
          try {
            const res = await runUndo(undoSpec, localToday());
            if (res.error) {
              showToast(res.error.message, { error: true });
              return;
            }
            if (document.querySelector("[data-board]")) {
              window.dispatchEvent(new CustomEvent("offroast:sync-board"));
              showToast("Undone.");
            } else if (currentRoutePath() !== originRoute || hasUnsavedChanges()) {
              showToast("Undone.");
            } else {
              reloadWithToast({ message: "Undone." });
            }
          } catch {
            showToast(NETWORK_ERROR, { error: true });
          }
        })();
      },
    };
  } else if (opts.action) {
    action = opts.action;
  } else if (opts.link) {
    const link = opts.link;
    action = {
      label: link.label,
      onClick: () => {
        navigate(link.href);
      },
    };
  }

  return pushToast({
    id,
    title: opts.error ? (description ? title : "Error") : title,
    description: finalDescription,
    error: opts.error,
    className,
    duration,
    action,
  });
}

function takeQueuedToast(): ToastSpec | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(TOAST_KEY);
    sessionStorage.removeItem(TOAST_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as ToastSpec;
    return data?.message ? data : null;
  } catch {
    return null;
  }
}

export function showNavFailureToast(to: URL) {
  const queued = takeQueuedToast();
  if (!queued) {
    showToast(NETWORK_ERROR, { id: "nav-offline", error: true });
    return;
  }
  const retry = {
    label: "Retry",
    onClick: () => {
      const samePage = to.pathname === location.pathname && to.search === location.search && to.hash === location.hash;
      if (samePage) refresh();
      else navigate(to.pathname + to.search + to.hash);
    },
  };
  // A toast has room for one button, so Undo or a link keeps its own toast and Retry gets a second one.
  if (queued.undo || queued.link) {
    showQueuedToast(queued);
    showToast("Saved, but couldn’t refresh the page.", { id: "nav-offline", error: true, action: retry });
    return;
  }
  const parsed =
    queued.error || queued.description !== undefined
      ? { title: queued.message, description: queued.description, tone: queued.tone }
      : parseToastMessage(queued.message);
  const suffix = "Saved, but couldn’t refresh the page.";
  const description = parsed.description
    ? /[.!?]$/.test(parsed.description)
      ? `${parsed.description} ${suffix}`
      : `${parsed.description} — saved, but couldn’t refresh the page.`
    : suffix;
  showToast(parsed.title, {
    id: "nav-offline",
    description,
    tone: queued.tone ?? parsed.tone ?? inferTone(queued.message),
    duration: 8000,
    action: retry,
  });
}

export function flushQueuedToast() {
  const data = takeQueuedToast();
  if (data) showQueuedToast(data);
}

function showQueuedToast(data: ToastSpec) {
  showToast(data.message, {
    id: data.id,
    description: data.description,
    error: data.error,
    tone: data.tone,
    undo: data.undo,
    link: data.link,
  });
  if (data.focusUpNext) {
    const nextBand =
      [...document.querySelectorAll<HTMLElement>("[data-up-next]")].find((el) => el.getClientRects().length > 0) ??
      document.querySelector<HTMLElement>("[data-up-next]");
    const live = document.querySelector<HTMLElement>("[data-up-next-live]");
    if (nextBand) {
      nextBand.focus({ preventScroll: true });
      if (live && nextBand.dataset.upNextName) {
        live.textContent = `Up next: ${nextBand.dataset.upNextName}.`;
      }
    } else {
      document.getElementById("main-content")?.focus({ preventScroll: true });
      if (live) live.textContent = "No unopened bags left up next.";
    }
  }
}

const UPDATE_KEY = "offroast-build";

const minorOf = (v: string) => v.split("-")[0].split(".").slice(0, 2).map(Number);
const isNewerMinor = (a: string, b: string) => {
  const [am, an] = minorOf(a);
  const [bm, bn] = minorOf(b);
  return am > bm || (am === bm && an > bn);
};
const isNewerMajor = (a: string, b: string) => minorOf(a)[0] > minorOf(b)[0];
const noop = () => {};

/**
 * Announces a new minor or major release (any new commit on previews), waiting out a toast already
 * showing. On phones only a major (breaking) release is announced. Returns a cancel function.
 */
export function notifyIfUpdated(
  build: { version: string; commit: string; build?: string; preview: boolean } = {
    version: __APP_VERSION__,
    commit: __APP_COMMIT__,
    build: __APP_BUILD__,
    preview: __APP_VERSION__.endsWith("-dev") || (typeof __DEMO_PREVIEW__ !== "undefined" && Boolean(__DEMO_PREVIEW__)),
  },
  attempt = 0,
): () => void {
  if (demo && !build.preview) return noop;
  const buildNum = build.build ?? __APP_BUILD__;
  const current = build.preview ? `${build.commit}+${buildNum}` : build.version;
  if (!current || build.commit === "unknown" || build.version === "0.0.0") return noop;
  let seen: string | null = null;
  try {
    seen = localStorage.getItem(UPDATE_KEY);
  } catch {
    return noop;
  }
  const remember = (value: string) => {
    try {
      localStorage.setItem(UPDATE_KEY, value);
    } catch {
      // ignore storage errors
    }
  };
  const phone = typeof matchMedia === "function" && matchMedia("(max-width: 47.999rem)").matches;
  const latest = LATEST_CHANGELOG_ENTRY;
  let seenEntry: string | null = null;
  let toastedEntry: string | null = null;
  try {
    seenEntry = localStorage.getItem("offroast:changelog-seen");
    toastedEntry = localStorage.getItem("offroast:changelog-toasted");
  } catch {
    // ignore storage errors
  }
  const hasNewEntry = Boolean(latest && seenEntry !== latest.id && toastedEntry !== latest.id);
  const announce =
    seen &&
    (build.preview
      ? !phone && seen !== current
      : hasNewEntry && (phone ? isNewerMajor(current, seen) : isNewerMinor(current, seen)));
  if (!announce) {
    remember(!build.preview && seen && isNewerMinor(seen, current) ? seen : current);
    return noop;
  }
  if (attempt < 3 && hasVisibleToasts()) {
    let cancelNext = noop;
    const timer = setTimeout(() => {
      cancelNext = notifyIfUpdated(build, attempt + 1);
    }, 5000);
    return () => {
      clearTimeout(timer);
      cancelNext();
    };
  }
  remember(current);
  if (!build.preview && latest) {
    try {
      localStorage.setItem("offroast:changelog-toasted", latest.id);
    } catch {
      // ignore storage errors
    }
  }
  const latestTitle = !build.preview && latest ? latest.title : "";
  const feature = build.preview
    ? ""
    : (() => {
        const chars = Array.from(latestTitle);
        return chars.length > 90 ? `${chars.slice(0, 89).join("")}…` : latestTitle;
      })();
  const label = build.preview ? `${build.commit}+${buildNum}` : `v${build.version}`;
  const href = !build.preview && latest ? route(`/changelog#release-${latest.id}`) : route("/changelog");
  showToast(feature ? label : `Updated to ${label}`, {
    id: "app-updated",
    description: feature || undefined,
    tone: "muted",
    release: true,
    link: { label: "Changelog", href },
    duration: 6000,
  });
  return noop;
}

/** Wires the persistent toast host, flushes any queued toast, and schedules the release check. */
export function initToastHost(): () => void {
  const unmount = mountToastHost();
  restoreScroll();
  flushQueuedToast();
  let idle: number | undefined;
  let cancel: (() => void) | undefined;
  const timer = window.setTimeout(() => {
    if (window.requestIdleCallback) idle = window.requestIdleCallback(() => (cancel = notifyIfUpdated()));
    else cancel = notifyIfUpdated();
  }, 3000);
  return () => {
    window.clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback?.(idle);
    cancel?.();
    unmount();
  };
}
