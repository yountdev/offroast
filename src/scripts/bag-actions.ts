import { actions } from "astro:actions";
import { localToday } from "../shared/dates";

const SCROLL_KEY = "bag-actions-scroll";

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

function toast(message: string) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.setAttribute("role", "alert");
    el.className = "note note-error toast";
    const text = document.createElement("p");
    text.className = "m-0";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn btn-small btn-quiet -my-1";
    close.textContent = "Close";
    close.addEventListener("click", hideToast);
    el.appendChild(text);
    el.appendChild(close);
    document.body.appendChild(el);
  }
  el.querySelector("p")!.textContent = message;
  document.body.classList.add("pb-24");
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideToast, 8000);
}

async function run(control: HTMLButtonElement | HTMLSelectElement, work: Promise<{ error?: { message: string } }>) {
  control.disabled = true;
  const label = control instanceof HTMLButtonElement ? control.textContent : null;
  if (control instanceof HTMLButtonElement) control.textContent = "Saving…";
  const { error } = await work;
  if (error) {
    control.disabled = false;
    if (label !== null) control.textContent = label;
    toast(error.message);
    return false;
  }
  hideToast();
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
  void run(
    button,
    action === "thaw"
      ? actions.bags.thaw({ id, today })
      : action === "freeze"
        ? actions.bags.freeze({ id, today })
        : actions.bags.update({ id, state: action === "open" ? "open" : "empty", today }),
  );
});

document.addEventListener(
  "toggle",
  (event) => {
    const menu = event.target as HTMLElement;
    if (!menu.matches?.("[data-bag-menu]") || (event as ToggleEvent).newState !== "open") return;
    const button = document.querySelector<HTMLElement>(`[popovertarget="${CSS.escape(menu.id)}"]`);
    if (!button) return;
    const r = button.getBoundingClientRect();
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    const bar = document.querySelector<HTMLElement>("[data-tabbar]");
    const floor = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
    const below = r.bottom + 4 + height <= floor - 8;
    menu.style.left = `${left}px`;
    menu.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - 4 - height)}px`;
    menu.querySelector<HTMLButtonElement>("button")?.focus();
  },
  true,
);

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
