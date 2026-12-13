import { actions } from "astro:actions";
import { reloadWithToast, showToast, undoState, type ToastAction, type ToastSpec, type UndoSpec } from "../lib/toast";
import { localToday } from "../shared/dates";

export { reloadWithToast, showToast, type ToastAction, type ToastSpec, type UndoSpec };

async function run(
  control: HTMLButtonElement | HTMLSelectElement,
  work: Promise<{ error?: { message: string } }>,
  afterToast?: ToastSpec,
) {
  control.disabled = true;
  const contents = control instanceof HTMLButtonElement ? Array.from(control.childNodes) : null;
  if (control instanceof HTMLButtonElement) control.textContent = "Saving…";
  const { error } = await work;
  if (error) {
    control.disabled = false;
    if (contents) control.replaceChildren(...contents);
    showToast(error.message, { error: true });
    return false;
  }
  const onBoard = Boolean(document.querySelector("[data-board]"));
  if (onBoard) {
    control.closest<HTMLElement>("[data-bag-menu]")?.hidePopover?.();
    window.dispatchEvent(new CustomEvent("offroast:sync-board"));
    if (afterToast) showToast(afterToast.message, { undo: afterToast.undo });
    return true;
  }
  reloadWithToast(afterToast);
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

  if (action === "freeze-doses") {
    void run(button, actions.bags.freeze({ id, today, mode: "doses" }), {
      message: `${subject}frozen in single doses.`, undo: { type: "thaw", id },
    });
    return;
  }
  if (action === "thaw-doses") {
    void run(button, actions.bags.thaw({ id, today }), {
      message: `${subject}thawed.`, undo: { type: "freeze", id, doses: true },
    });
    return;
  }

  const message =
    action === "thaw"
      ? `${subject}thawed.`.replace(/^./, (c) => c.toUpperCase())
      : action === "thaw-open"
        ? `${subject}thawed and opened.`.replace(/^./, (c) => c.toUpperCase())
        : action === "thaw-seal"
          ? `${subject}thawed and marked sealed.`.replace(/^./, (c) => c.toUpperCase())
          : action === "thaw-empty"
            ? `${subject}thawed and marked empty.`.replace(/^./, (c) => c.toUpperCase())
            : action === "freeze"
              ? `${subject}frozen.`.replace(/^./, (c) => c.toUpperCase())
              : action === "seal"
                ? `${subject}marked sealed.`.replace(/^./, (c) => c.toUpperCase())
                : action === "open"
                  ? `${subject}${prevState === "empty" ? "reopened" : "opened"}.`.replace(/^./, (c) => c.toUpperCase())
                  : `${subject}marked empty.`.replace(/^./, (c) => c.toUpperCase());

  let undo: UndoSpec | undefined;
  if (action === "freeze") {
    undo = { type: "thaw", id };
  } else if (action === "thaw" || action === "thaw-open" || action === "thaw-seal" || action === "thaw-empty") {
    undo = { type: "freeze", id };
  } else if ((action === "open" || action === "seal" || action === "empty") && prevState && prevState !== "frozen") {
    undo = { type: "state", id, state: prevState };
  }

  const toast: ToastSpec = { message, undo };
  const work = (async (): Promise<{ error?: { message: string } }> => {
    if (action === "thaw") return actions.bags.thaw({ id, today });
    if (action === "freeze") return actions.bags.freeze({ id, today });
    if (action === "thaw-open" || action === "thaw-seal" || action === "thaw-empty") {
      const target = action === "thaw-open" ? "open" : action === "thaw-seal" ? "sealed" : "empty";
      const thawed = await actions.bags.thaw({ id, today });
      if (thawed.error) return thawed;
      if (thawed.data?.state !== target) {
        toast.undo = { type: "freeze", id, restore: undoState(thawed.data) };
        return actions.bags.update({ id, state: target, today });
      }
      return thawed;
    }
    const target = action === "open" ? "open" : action === "seal" ? "sealed" : "empty";
    const updated = await actions.bags.update({ id, state: target, today });
    if (toast.undo?.type === "state" && updated.data) {
      toast.undo = { ...toast.undo, doses: updated.data.previous.doses, opened_on: updated.data.previous.opened_on, emptied_on: updated.data.previous.emptied_on };
    }
    return updated;
  })();

  void run(button, work, toast);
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
