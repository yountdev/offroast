import { firstFocusable, focusElement } from "./focus-element";

export interface ToastHostAction {
  label: string;
  onClick: () => void;
}

export interface ToastHostOptions {
  id?: string | number;
  title: string;
  description?: string;
  error?: boolean;
  className?: string;
  duration: number;
  action?: ToastHostAction;
}

interface ActiveToast {
  id: string;
  duration: number;
  remaining: number;
  startedAt: number | null;
  timerId: ReturnType<typeof setTimeout> | null;
  el: HTMLLIElement;
}

const MAX_VISIBLE_TOASTS = 4;

let nextId = 0;
let active: ActiveToast[] = [];
let hovered = false;
let focused = false;
let listEl: HTMLOListElement | null = null;
let politeAnnouncerEl: HTMLElement | null = null;
let assertiveAnnouncerEl: HTMLElement | null = null;
let previousFocusEl: HTMLElement | null = null;
let lastOutsideFocusEl: HTMLElement | null = null;
const listControllers = new WeakMap<HTMLOListElement, AbortController>();
const announcerSeq = new WeakMap<HTMLElement, symbol>();

function isRestorableOutsideElement(node: EventTarget | null, list: HTMLOListElement): node is HTMLElement {
  return (
    node instanceof HTMLElement &&
    node.isConnected &&
    node !== document.body &&
    node !== document.documentElement &&
    !list.contains(node)
  );
}

function formatAnnouncement(title: string, description?: string): string {
  const trimmedTitle = title.trim();
  const trimmedDescription = description?.trim();
  if (!trimmedDescription) return trimmedTitle;
  if (!trimmedTitle) return trimmedDescription;
  const separator = /[.!?:]$/.test(trimmedTitle) ? " " : ": ";
  return `${trimmedTitle}${separator}${trimmedDescription}`;
}

function announceToast(opts: ToastHostOptions): void {
  const el = opts.error ? assertiveAnnouncerEl : politeAnnouncerEl;
  if (!el || !el.isConnected) return;
  const message = formatAnnouncement(opts.title, opts.description);
  if (!message) return;

  const seq = Symbol();
  announcerSeq.set(el, seq);

  if (el.textContent === message) {
    el.textContent = "";
    queueMicrotask(() => {
      if (announcerSeq.get(el) !== seq || !el.isConnected) return;
      el.textContent = message;
    });
  } else {
    el.textContent = message;
  }
}

function restoreFocusAfterDismiss(nextIndex?: number): void {
  if (nextIndex !== undefined && active.length > 0) {
    const candidate = active[nextIndex] ?? active[nextIndex - 1];
    if (candidate && focusElement(firstFocusable(candidate.el))) {
      return;
    }
  }

  const saved = previousFocusEl ?? lastOutsideFocusEl;
  previousFocusEl = null;
  if (saved && (!listEl || !listEl.contains(saved)) && focusElement(saved) && document.activeElement === saved) {
    return;
  }

  focusElement(document.getElementById("main-content"));
}

function isPaused(): boolean {
  return hovered || focused || (typeof document !== "undefined" && document.hidden);
}

function clearToastTimer(item: ActiveToast): void {
  if (item.timerId !== null) {
    clearTimeout(item.timerId);
    item.timerId = null;
  }
}

function pauseToastTimer(item: ActiveToast): void {
  if (item.timerId === null) return;
  clearTimeout(item.timerId);
  item.timerId = null;
  if (item.startedAt !== null) {
    item.remaining = Math.max(0, item.remaining - (Date.now() - item.startedAt));
    item.startedAt = null;
  }
}

function startToastTimer(item: ActiveToast): void {
  if (!Number.isFinite(item.duration) || isPaused() || item.timerId !== null) return;
  item.startedAt = Date.now();
  item.timerId = setTimeout(() => {
    item.timerId = null;
    item.startedAt = null;
    dismissToast(item.id);
  }, item.remaining);
}

function pauseAllTimers(): void {
  for (const item of active) pauseToastTimer(item);
}

function syncAllTimers(): void {
  if (isPaused()) {
    pauseAllTimers();
    return;
  }
  for (const item of active) startToastTimer(item);
}

function detachList(list: HTMLOListElement): void {
  const controller = listControllers.get(list);
  if (controller) {
    controller.abort();
    listControllers.delete(list);
  }
}

function attachList(list: HTMLOListElement): void {
  if (listControllers.has(list)) return;
  const ac = new AbortController();
  const { signal } = ac;
  listControllers.set(list, ac);

  list.addEventListener(
    "mouseenter",
    () => {
      hovered = true;
      pauseAllTimers();
    },
    { signal },
  );
  list.addEventListener(
    "mouseleave",
    () => {
      hovered = false;
      syncAllTimers();
    },
    { signal },
  );
  if (isRestorableOutsideElement(document.activeElement, list)) {
    lastOutsideFocusEl = document.activeElement;
  }

  document.addEventListener(
    "focusin",
    (event) => {
      if (isRestorableOutsideElement(event.target, list)) {
        lastOutsideFocusEl = event.target;
      }
    },
    { signal },
  );
  list.addEventListener(
    "focusin",
    (event) => {
      if (!focused) {
        if (isRestorableOutsideElement(event.relatedTarget, list)) {
          previousFocusEl = event.relatedTarget;
        } else if (isRestorableOutsideElement(lastOutsideFocusEl, list)) {
          previousFocusEl = lastOutsideFocusEl;
        }
      }
      focused = true;
      pauseAllTimers();
    },
    { signal },
  );
  list.addEventListener(
    "focusout",
    (event) => {
      const next = event.relatedTarget;
      if (next instanceof Node && list.contains(next)) return;
      focused = false;
      previousFocusEl = null;
      syncAllTimers();
    },
    { signal },
  );
  list.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      const target = event.target instanceof Element ? event.target.closest<HTMLLIElement>("[data-toast]") : null;
      const toastId = target?.dataset.toastId;
      if (toastId) dismissToast(toastId);
    },
    { signal },
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      syncAllTimers();
    },
    { signal },
  );
}

function ensureAnnouncer(host: HTMLElement, list: HTMLOListElement, politeness: "polite" | "assertive"): HTMLElement {
  let el = host.querySelector<HTMLElement>(`[data-toast-live="${politeness}"]`);
  if (!el) {
    el = document.createElement("div");
    el.setAttribute("data-toast-live", politeness);
    el.setAttribute("role", politeness === "assertive" ? "alert" : "status");
    el.setAttribute("aria-live", politeness);
    el.setAttribute("aria-atomic", "true");
    el.className = "sr-only";
    host.insertBefore(el, list);
  }
  return el;
}

function ensureList(): HTMLOListElement | null {
  if (typeof document === "undefined" || !document.body) return null;

  if (listEl && !listEl.isConnected) {
    for (const item of active) clearToastTimer(item);
    active = [];
    hovered = false;
    focused = false;
    previousFocusEl = null;
    lastOutsideFocusEl = null;
    politeAnnouncerEl = null;
    assertiveAnnouncerEl = null;
    detachList(listEl);
    listEl = null;
  }

  const host = document.querySelector<HTMLElement>("[data-toast-host]");
  if (!host) return null;

  let list = host.querySelector<HTMLOListElement>("[data-toast-list]");
  if (!list) {
    list = document.createElement("ol");
    list.setAttribute("data-toast-list", "");
    host.appendChild(list);
  }

  politeAnnouncerEl = ensureAnnouncer(host, list, "polite");
  assertiveAnnouncerEl = ensureAnnouncer(host, list, "assertive");

  if (listEl && listEl !== list) {
    detachList(listEl);
  }
  listEl = list;
  attachList(list);
  return list;
}

function applyToastElement(li: HTMLLIElement, id: string, opts: ToastHostOptions): void {
  const persistent = !Number.isFinite(opts.duration);
  const classes = ["offroast-toast"];
  if (opts.error) classes.push("offroast-toast-error");
  if (opts.className) {
    for (const cls of opts.className.split(/\s+/)) {
      if (cls) classes.push(cls);
    }
  }
  if (persistent && !classes.includes("offroast-toast-persistent")) {
    classes.push("offroast-toast-persistent");
  }

  li.className = classes.join(" ");
  li.setAttribute("data-toast", "");
  li.dataset.toastId = id;

  if (persistent) {
    li.style.removeProperty("--toast-duration");
  } else {
    li.style.setProperty("--toast-duration", `${opts.duration}ms`);
  }

  const content = document.createElement("div");
  content.setAttribute("data-toast-content", "");

  const title = document.createElement("div");
  title.setAttribute("data-toast-title", "");
  title.className = "offroast-toast-title";
  title.textContent = opts.title;
  content.appendChild(title);

  if (opts.description) {
    const description = document.createElement("div");
    description.setAttribute("data-toast-description", "");
    description.className = "offroast-toast-description";
    description.textContent = opts.description;
    content.appendChild(description);
  }

  const children: HTMLElement[] = [content];

  if (opts.action) {
    const action = opts.action;
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.setAttribute("data-toast-action", "");
    actionBtn.className = "offroast-toast-action";
    actionBtn.textContent = action.label;
    actionBtn.addEventListener("click", () => {
      dismissToast(id);
      action.onClick();
    });
    children.push(actionBtn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.setAttribute("data-toast-close", "");
  closeBtn.className = "offroast-toast-close";
  closeBtn.setAttribute("aria-label", "Dismiss notification");

  const closeIcon = document.createElement("span");
  closeIcon.setAttribute("aria-hidden", "true");
  closeIcon.className = "icon-[ph--x-bold] shrink-0";
  closeIcon.style.fontSize = "14px";
  closeBtn.appendChild(closeIcon);

  closeBtn.addEventListener("click", () => {
    dismissToast(id);
  });
  children.push(closeBtn);

  li.replaceChildren(...children);
}

export function pushToast(opts: ToastHostOptions): string {
  const id = opts.id !== undefined ? String(opts.id) : `toast-${++nextId}`;
  const list = ensureList();
  if (!list) return id;

  const existingIndex = active.findIndex((item) => item.id === id);
  if (existingIndex !== -1) {
    const existing = active[existingIndex];
    clearToastTimer(existing);
    const keepFocus = existing.el.contains(document.activeElement);
    if (keepFocus) {
      applyToastElement(existing.el, id, opts);
      if (!existing.el.contains(document.activeElement)) {
        focusElement(firstFocusable(existing.el));
      }
    } else {
      const nextEl = document.createElement("li");
      applyToastElement(nextEl, id, opts);
      existing.el.remove();
      list.appendChild(nextEl);
      existing.el = nextEl;
    }
    existing.duration = opts.duration;
    existing.remaining = opts.duration;
    existing.startedAt = null;
    active.splice(existingIndex, 1);
    active.push(existing);
    announceToast(opts);
    startToastTimer(existing);
    return id;
  }

  let evictedFocused = false;
  while (active.length >= MAX_VISIBLE_TOASTS) {
    const oldest = active.shift();
    if (!oldest) break;
    if (oldest.el.contains(document.activeElement)) evictedFocused = true;
    clearToastTimer(oldest);
    oldest.el.remove();
  }

  const li = document.createElement("li");
  applyToastElement(li, id, opts);
  list.appendChild(li);

  const item: ActiveToast = {
    id,
    duration: opts.duration,
    remaining: opts.duration,
    startedAt: null,
    timerId: null,
    el: li,
  };
  active.push(item);
  if (evictedFocused) {
    focusElement(firstFocusable(active[0]?.el));
  }
  announceToast(opts);
  startToastTimer(item);
  return id;
}

export function dismissToast(id: string | number): void {
  const key = String(id);
  const index = active.findIndex((item) => item.id === key);
  if (index === -1) return;
  const [item] = active.splice(index, 1);
  const hadFocus = item.el.contains(document.activeElement);
  clearToastTimer(item);
  item.el.remove();

  if (hadFocus) {
    restoreFocusAfterDismiss(index);
  }

  if (active.length === 0) {
    hovered = false;
    focused = false;
    previousFocusEl = null;
  } else if (listEl && !listEl.contains(document.activeElement)) {
    focused = false;
    previousFocusEl = null;
    syncAllTimers();
  }
}

export function dismissToasts(): void {
  const hadFocus = active.some((item) => item.el.contains(document.activeElement));
  for (const item of active) {
    clearToastTimer(item);
    item.el.remove();
  }
  active = [];
  hovered = false;
  focused = false;
  for (const el of [politeAnnouncerEl, assertiveAnnouncerEl]) {
    if (!el) continue;
    announcerSeq.delete(el);
    el.textContent = "";
  }
  if (hadFocus) {
    restoreFocusAfterDismiss();
  } else {
    previousFocusEl = null;
  }
}

export function hasVisibleToasts(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector("[data-toast]"));
}

export function mountToastHost(): () => void {
  const list = ensureList();
  return () => {
    if (list) detachList(list);
    if (listEl === list) {
      listEl = null;
      politeAnnouncerEl = null;
      assertiveAnnouncerEl = null;
      previousFocusEl = null;
      lastOutsideFocusEl = null;
    }
  };
}
