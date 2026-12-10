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
  void run(button, button.dataset.bagAction === "thaw"
      ? actions.bags.thaw({ id, today: localToday() })
      : actions.bags.freeze({ id, today: localToday() }));
});

document.addEventListener("change", async (event) => {
  const select = event.target as HTMLSelectElement;
  if (!select.matches?.("select[data-bag-state]")) return;
  const state = select.value as "sealed" | "open" | "empty";
  const ok = await run(select, actions.bags.update({ id: Number(select.dataset.id), state, today: localToday() }));
  if (!ok) select.value = select.dataset.bagState!;
});
