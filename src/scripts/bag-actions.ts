import { actions } from "astro:actions";
import { localToday } from "../shared/dates";

function toast(message: string) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("p");
    el.id = "toast";
    el.setAttribute("role", "alert");
    el.className = "note note-error toast";
    document.body.appendChild(el);
  }
  el.textContent = message;
}

async function run(control: HTMLButtonElement | HTMLSelectElement, work: Promise<{ error?: { message: string } }>) {
  control.disabled = true;
  const { error } = await work;
  if (error) {
    control.disabled = false;
    toast(error.message);
    return false;
  }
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
