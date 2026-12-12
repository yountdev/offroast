import { actions } from "astro:actions";
import { toast, type ExternalToast } from "svelte-sonner";
import { localToday } from "../shared/dates";

const TOAST_KEY = "parchment-toast";
const LEGACY_TOAST_KEY = "bag-actions-toast";
const SCROLL_KEY = "bag-actions-scroll";

export type UndoSpec =
  | { type: "state"; id: number; state: "sealed" | "open" | "empty" }
  | { type: "thaw"; id: number }
  | { type: "freeze"; id: number };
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
};

interface ParsedToast {
  title: string;
  description?: string;
  dedupeId?: string;
  tone?: ToastTone;
}

const BAG_SUFFIXES: Array<{ re: RegExp; title: string; tone: ToastTone }> = [
  { re: /^(.+?)\s+thawed and marked empty\.?$/i, title: "Thawed & finished", tone: "muted" },
  { re: /^(.+?)\s+thawed and opened\.?$/i, title: "Thawed & opened", tone: "open" },
  { re: /^(.+?)\s+thawed and marked sealed\.?$/i, title: "Thawed & sealed", tone: "sealed" },
  { re: /^(.+?)\s+frozen\.?$/i, title: "Frozen", tone: "frozen" },
  { re: /^(.+?)\s+thawed\.?$/i, title: "Thawed", tone: "open" },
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
    return { title: "Merged", description: `${match[1].trim()} → ${match[2].trim()}`, tone: "default" };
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
  if (/\b(opened|reopened|thawed|added|saved|restored|undone)\b/i.test(message)) return "open";
  if (/\b(deleted|removed|marked empty)\b/i.test(message)) return "muted";
  return "default";
}

export function saveScroll() {
  try {
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ path: location.pathname + location.search, y: window.scrollY }));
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
    if (path === location.pathname + location.search) window.scrollTo(0, y);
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
  location.reload();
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
  } = {},
) {
  const parsed = opts.error || opts.description !== undefined ? { title: message } : parseToastMessage(message);
  const title = parsed.title;
  const description = opts.description ?? parsed.description;
  const duration =
    opts.duration ?? (opts.error ? 6500 : opts.undo ? 8000 : opts.link ? 6000 : 4500);

  const options: ExternalToast = {
    duration,
    description,
    style: `--toast-duration: ${duration}ms;`,
  };

  const id = opts.id ?? (opts.undo ? `bag-${opts.undo.id}` : parsed.dedupeId);
  if (id !== undefined) options.id = id;

  if (!opts.error) {
    const tone = opts.tone ?? parsed.tone ?? inferTone(message);
    options.class = opts.undo ? `parchment-toast-${tone} parchment-toast-has-undo` : `parchment-toast-${tone}`;
  } else if (!description) {
    options.description = message;
  }

  if (opts.undo) {
    const undoSpec = opts.undo;
    options.action = {
      label: "Undo",
      onClick: () => {
        void (async () => {
          const today = localToday();
          const res =
            undoSpec.type === "thaw"
              ? await actions.bags.thaw({ id: undoSpec.id, today })
              : undoSpec.type === "freeze"
                ? await actions.bags.freeze({ id: undoSpec.id, today })
                : await actions.bags.update({ id: undoSpec.id, state: undoSpec.state, today });
          if (res.error) {
            showToast(res.error.message, { error: true });
            return;
          }
          if (document.querySelector("[data-board]")) {
            window.dispatchEvent(new CustomEvent("parchment:sync-board"));
            showToast("Undone.");
          } else {
            reloadWithToast({ message: "Undone." });
          }
        })();
      },
    };
  } else if (opts.action) {
    options.action = opts.action;
  } else if (opts.link) {
    const link = opts.link;
    options.action = {
      label: link.label,
      onClick: () => {
        location.assign(link.href);
      },
    };
  }

  if (opts.error) {
    return toast.error(description ? title : "Error", options);
  }

  return toast(title, options);
}

export function flushQueuedToast() {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(TOAST_KEY) ?? sessionStorage.getItem(LEGACY_TOAST_KEY);
    sessionStorage.removeItem(TOAST_KEY);
    sessionStorage.removeItem(LEGACY_TOAST_KEY);
  } catch {
    return;
  }
  if (!raw) return;
  try {
    const data = JSON.parse(raw) as ToastSpec;
    if (data?.message) {
      showToast(data.message, {
        id: data.id,
        description: data.description,
        error: data.error,
        tone: data.tone,
        undo: data.undo,
        link: data.link,
      });
    }
  } catch {
    // ignore malformed toast payload
  }
}
