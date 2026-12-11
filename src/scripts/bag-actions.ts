import { actions } from "astro:actions";
import { localToday } from "../shared/dates";

const SCROLL_KEY = "bag-actions-scroll";
const TOAST_KEY = "bag-actions-toast";

type UndoSpec = { type: "state"; id: number; state: "sealed" | "open" | "empty" };

const saved = sessionStorage.getItem(SCROLL_KEY);
if (saved) {
  sessionStorage.removeItem(SCROLL_KEY);
  const { path, y } = JSON.parse(saved) as { path: string; y: number };
  if (path === location.pathname + location.search) window.scrollTo(0, y);
}

let hideTimer: ReturnType<typeof setTimeout> | undefined;

function hideToast() {
  clearTimeout(hideTimer);
  document.getElementById("toast")?.remove();
  document.body.classList.remove("pb-24");
}

function showToast(message: string, opts: { error?: boolean; undo?: UndoSpec } = {}) {
  hideToast();
  const el = document.createElement("div");
  el.id = "toast";
  el.setAttribute("role", opts.error ? "alert" : "status");
  el.className = opts.error ? "note note-error toast items-center" : "note toast items-center text-ink";

  const text = document.createElement("p");
  text.className = "m-0";
  text.textContent = message;
  el.appendChild(text);

  const controls = document.createElement("div");
  controls.className = "flex shrink-0 items-center gap-1.5";

  if (opts.undo) {
    const undoSpec = opts.undo;
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "btn btn-small btn-quiet -my-1";
    undoBtn.textContent = "Undo";
    undoBtn.addEventListener("click", () => {
      clearTimeout(hideTimer);
      const today = localToday();
      void run(undoBtn, actions.bags.update({ id: undoSpec.id, state: undoSpec.state, today }), { message: "Undone." });
    });
    controls.appendChild(undoBtn);
  }

  const close = document.createElement("button");
  close.type = "button";
  close.className = "btn btn-small btn-quiet -my-1";
  close.textContent = "Close";
  close.addEventListener("click", hideToast);
  controls.appendChild(close);

  el.appendChild(controls);
  document.body.appendChild(el);
  document.body.classList.add("pb-24");
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideToast, 8000);
}

const pendingToast = sessionStorage.getItem(TOAST_KEY);
if (pendingToast) {
  sessionStorage.removeItem(TOAST_KEY);
  try {
    const data = JSON.parse(pendingToast) as { message: string; undo?: UndoSpec };
    showToast(data.message, { undo: data.undo });
  } catch {
    // ignore malformed toast payload
  }
}

async function run(
  control: HTMLButtonElement | HTMLSelectElement,
  work: Promise<{ error?: { message: string } }>,
  afterToast?: { message: string; undo?: UndoSpec },
) {
  control.disabled = true;
  const label = control instanceof HTMLButtonElement ? control.textContent : null;
  if (control instanceof HTMLButtonElement) control.textContent = "Saving…";
  const { error } = await work;
  if (error) {
    control.disabled = false;
    if (label !== null) control.textContent = label;
    showToast(error.message, { error: true });
    return false;
  }
  hideToast();
  if (afterToast) sessionStorage.setItem(TOAST_KEY, JSON.stringify(afterToast));
  sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ path: location.pathname + location.search, y: window.scrollY }));
  location.reload();
  return true;
}

document.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button[data-bag-action]");
  if (!button || button.disabled) return;
  const id = Number(button.dataset.id);
  const today = localToday();
  const action = button.dataset.bagAction;
  const prevState = button.dataset.prevState as "sealed" | "open" | "frozen" | "empty" | undefined;
  const bagName = button.dataset.bagName;
  const subject = bagName ? `${bagName} ` : "";

  const message =
    action === "thaw"
      ? `${subject}thawed.`.replace(/^./, (c) => c.toUpperCase())
      : action === "freeze"
        ? `${subject}frozen.`.replace(/^./, (c) => c.toUpperCase())
        : action === "open"
          ? `${subject}opened.`.replace(/^./, (c) => c.toUpperCase())
          : `${subject}marked empty.`.replace(/^./, (c) => c.toUpperCase());

  let undo: UndoSpec | undefined;
  if ((action === "open" || action === "empty") && prevState && prevState !== "frozen") {
    undo = { type: "state", id, state: prevState };
  }

  void run(
    button,
    action === "thaw"
      ? actions.bags.thaw({ id, today })
      : action === "freeze"
        ? actions.bags.freeze({ id, today })
        : actions.bags.update({ id, state: action === "open" ? "open" : "empty", today }),
    { message, undo },
  );
});

document.addEventListener(
  "toggle",
  (event) => {
    const menu = event.target as HTMLElement;
    if (!menu.matches?.("[data-bag-menu]")) return;
    const button = document.querySelector<HTMLElement>(`[popovertarget="${CSS.escape(menu.id)}"]`);
    const open = (event as ToggleEvent).newState === "open";
    button?.setAttribute("aria-expanded", String(open));
    if (!open || !button) return;
    const r = button.getBoundingClientRect();
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    const bar = document.querySelector<HTMLElement>("[data-tabbar]");
    const floor = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
    const below = r.bottom + 4 + height <= floor - 8;
    menu.style.left = `${left}px`;
    menu.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - 4 - height)}px`;
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  },
  true,
);

document.addEventListener("keydown", (event) => {
  const menu = (event.target as Element)?.closest<HTMLElement>("[data-bag-menu]");
  if (!menu) return;
  const items = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement as HTMLButtonElement);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    items[(idx + 1) % items.length]?.focus();
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    items[(idx - 1 + items.length) % items.length]?.focus();
  } else if (event.key === "Home") {
    event.preventDefault();
    items[0]?.focus();
  } else if (event.key === "End") {
    event.preventDefault();
    items[items.length - 1]?.focus();
  }
});

window.addEventListener("scroll", () => {
  for (const menu of document.querySelectorAll<HTMLElement>("[data-bag-menu]:popover-open")) {
    if (!menu.querySelector("button:disabled")) menu.hidePopover();
  }
}, { passive: true });

document.addEventListener("change", async (event) => {
  const select = event.target as HTMLSelectElement;
  if (!select.matches?.("select[data-bag-state]")) return;
  const state = select.value as "sealed" | "open" | "empty";
  const ok = await run(select, actions.bags.update({ id: Number(select.dataset.id), state, today: localToday() }));
  if (!ok) select.value = select.dataset.bagState!;
});
