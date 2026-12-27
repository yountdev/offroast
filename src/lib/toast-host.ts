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
const listControllers = new WeakMap<HTMLOListElement, AbortController>();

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
  list.addEventListener(
    "focusin",
    () => {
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

function ensureList(): HTMLOListElement | null {
  if (typeof document === "undefined" || !document.body) return null;

  if (listEl && !listEl.isConnected) {
    for (const item of active) clearToastTimer(item);
    active = [];
    hovered = false;
    focused = false;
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
  li.setAttribute("role", opts.error ? "alert" : "status");
  li.setAttribute("aria-live", opts.error ? "assertive" : "polite");
  li.setAttribute("aria-atomic", "true");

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
    startToastTimer(existing);
    return id;
  }

  while (active.length >= MAX_VISIBLE_TOASTS) {
    const oldest = active.shift();
    if (!oldest) break;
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
  startToastTimer(item);
  return id;
}

export function dismissToast(id: string | number): void {
  const key = String(id);
  const index = active.findIndex((item) => item.id === key);
  if (index === -1) return;
  const [item] = active.splice(index, 1);
  clearToastTimer(item);
  item.el.remove();

  if (active.length === 0) {
    hovered = false;
    focused = false;
  } else if (listEl && !listEl.contains(document.activeElement)) {
    focused = false;
    syncAllTimers();
  }
}

export function dismissToasts(): void {
  for (const item of active) {
    clearToastTimer(item);
    item.el.remove();
  }
  active = [];
  hovered = false;
  focused = false;
}

export function hasVisibleToasts(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector("[data-toast]"));
}

export function mountToastHost(): () => void {
  const list = ensureList();
  return () => {
    if (list) detachList(list);
    if (listEl === list) listEl = null;
  };
}
