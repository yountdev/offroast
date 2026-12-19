import { actions } from "../lib/client";
import { reloadWithToast, showToast, undoState, type ToastSpec, type UndoSpec } from "../lib/toast";
import { upperFirst } from "../lib/ui";
import { localToday } from "../shared/dates";

const ACTION_VERB: Record<string, string> = {
  thaw: "thawed",
  "thaw-open": "thawed and opened",
  "thaw-seal": "thawed and marked sealed",
  "thaw-empty": "thawed and marked empty",
  freeze: "frozen",
  seal: "marked sealed",
  open: "opened",
};

async function run(
  control: HTMLButtonElement | HTMLSelectElement,
  work: Promise<{ error?: { message: string } }>,
  afterToast?: ToastSpec,
) {
  const upNextError = control.closest("[data-up-next]")?.querySelector<HTMLElement>("[data-up-next-error]");
  if (upNextError) {
    upNextError.textContent = "";
    upNextError.classList.add("hidden");
  }
  control.disabled = true;
  control.setAttribute("aria-busy", "true");
  const labelEl = control instanceof HTMLButtonElement ? control.querySelector<HTMLElement>("[data-action-label]") : null;
  const busyEl = control instanceof HTMLButtonElement ? control.querySelector<HTMLElement>("[data-action-busy]") : null;
  const contents = control instanceof HTMLButtonElement && !labelEl ? Array.from(control.childNodes) : null;
  if (labelEl && busyEl) {
    labelEl.setAttribute("aria-hidden", "true");
    busyEl.removeAttribute("aria-hidden");
  } else if (control instanceof HTMLButtonElement) {
    control.textContent = "Saving…";
  }
  const { error } = await work;
  if (error) {
    control.disabled = false;
    control.removeAttribute("aria-busy");
    if (labelEl && busyEl) {
      labelEl.removeAttribute("aria-hidden");
      busyEl.setAttribute("aria-hidden", "true");
    } else if (contents) {
      control.replaceChildren(...contents);
    }
    const detail = error.message?.trim();
    if (upNextError) {
      const actionLabel =
        control.dataset.bagAction === "thaw" || control.dataset.bagAction === "thaw-seal"
          ? "thaw"
          : control.dataset.bagAction === "thaw-open"
            ? "thaw and open"
            : "open";
      const bagName = control.dataset.bagName;
      const message = detail || `Couldn’t ${actionLabel} ${bagName || "this bag"}. Try again.`;
      upNextError.textContent = message;
      upNextError.classList.remove("hidden");
      control.focus();
      showToast(`Couldn’t ${actionLabel} bag.`, { error: true, description: message });
    } else {
      showToast("Couldn’t update bag.", { error: true, description: detail || "Couldn’t update this bag. Try again." });
    }
    return false;
  }
  const onBoard = Boolean(document.querySelector("[data-board]"));
  if (onBoard) {
    control.closest<HTMLElement>("[data-bag-menu]")?.hidePopover?.();
    window.dispatchEvent(new CustomEvent("offroast:sync-board"));
    if (afterToast) showToast(afterToast.message, { undo: afterToast.undo });
    return true;
  }
  const nextToast = afterToast && control.hasAttribute("data-up-next-action") ? { ...afterToast, focusUpNext: true } : afterToast;
  reloadWithToast(nextToast);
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

  const verb = action === "open" && prevState === "empty" ? "reopened" : (ACTION_VERB[action ?? ""] ?? "marked empty");
  const message = upperFirst(`${subject}${verb}.`);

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
    const popover = event.target as HTMLElement;
    const isMenu = popover.matches?.("[data-bag-menu]");
    const isWhy = popover.matches?.("[data-up-next-why]");
    if (!isMenu && !isWhy) return;
    const buttons = document.querySelectorAll<HTMLElement>(`[popovertarget="${CSS.escape(popover.id)}"]`);
    const open = (event as ToggleEvent).newState === "open";
    const button = open ? [...buttons].find((el) => el.getClientRects().length) : null;
    for (const trigger of buttons) trigger.setAttribute("aria-expanded", String(trigger === button));
    if (!button) return;
    const r = button.getBoundingClientRect();
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    const preferredLeft = isWhy ? r.left : r.right - width;
    const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - width - 8));
    const bar = document.querySelector<HTMLElement>("[data-tabbar]");
    const floor = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : window.innerHeight;
    const below = r.bottom + 4 + height <= floor - 8;
    popover.style.left = `${left}px`;
    popover.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - 4 - height)}px`;
    if (isMenu) popover.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    else popover.focus();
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
  for (const popover of document.querySelectorAll<HTMLElement>("[data-bag-menu]:popover-open, [data-up-next-why]:popover-open")) {
    if (!popover.querySelector("button:disabled")) popover.hidePopover();
  }
}, { passive: true });
