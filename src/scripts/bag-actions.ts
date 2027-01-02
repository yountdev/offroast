import { handleBagMenuKeydown, positionBagMenu } from "../lib/bag-menu-dom";
import { type BagTransitionResult, runBagTransition } from "../lib/bag-transitions";
import { NETWORK_ERROR, demo, onNavFailed } from "../lib/client";
import { focusElement } from "../lib/focus-element";
import { announceInRegion } from "../lib/live-region";
import { reloadWithToast, showToast, type ToastSpec } from "../lib/toast";
import { bagMenuItems } from "../shared/bag-menu";
import { createIconSvg } from "../shared/icons";
import { localToday } from "../shared/dates";
import type { BagState } from "../shared/rest";

const pendingRestores = new Set<() => void>();
const activeTriggers = new WeakMap<HTMLElement, HTMLElement>();
let pendingTrigger: HTMLElement | null = null;

// The Workers types merge into Element, so a select no longer counts as an HTMLElement.
type FocusTarget = HTMLElement | HTMLSelectElement;

function canRefocus(control: FocusTarget | null, menu: HTMLElement | null): boolean {
  const active = document.activeElement;
  return (
    !active ||
    active === document.body ||
    active === document.documentElement ||
    active === control ||
    Boolean(menu?.contains(active))
  );
}

function refocus(target: FocusTarget | null | undefined, control: FocusTarget | null, menu: HTMLElement | null): void {
  if (!target || !canRefocus(control, menu)) return;
  if (target.matches(":disabled")) return;
  focusElement(target as HTMLElement);
}

onNavFailed(() => {
  const restores = [...pendingRestores];
  pendingRestores.clear();
  for (const restore of restores) restore();
  for (const popover of document.querySelectorAll<HTMLElement>("[data-bag-menu]:popover-open")) {
    popover.hidePopover?.();
  }
});

document.addEventListener("astro:after-swap", () => {
  pendingRestores.clear();
});

async function run(control: HTMLButtonElement | HTMLSelectElement, work: Promise<BagTransitionResult>) {
  const menu = control.closest<HTMLElement>("[data-bag-menu]");
  const menuTrigger = menu ? (activeTriggers.get(menu) ?? null) : null;
  const upNextError = control.closest("[data-up-next]")?.querySelector<HTMLElement>("[data-up-next-error]");
  const prevUpNextError = upNextError?.textContent?.trim() ?? "";
  if (upNextError) announceInRegion(upNextError, "");
  control.disabled = true;
  control.setAttribute("aria-busy", "true");
  const labelEl =
    control instanceof HTMLButtonElement ? control.querySelector<HTMLElement>("[data-action-label]") : null;
  const busyEl = control instanceof HTMLButtonElement ? control.querySelector<HTMLElement>("[data-action-busy]") : null;
  const contents = control instanceof HTMLButtonElement && !labelEl ? Array.from(control.childNodes) : null;
  const restoreControl = () => {
    control.disabled = false;
    control.removeAttribute("aria-busy");
    if (labelEl && busyEl) {
      labelEl.removeAttribute("aria-hidden");
      busyEl.setAttribute("aria-hidden", "true");
    } else if (contents) {
      control.replaceChildren(...contents);
    }
  };
  if (labelEl && busyEl) {
    labelEl.setAttribute("aria-hidden", "true");
    busyEl.removeAttribute("aria-hidden");
  } else if (control instanceof HTMLButtonElement) {
    control.textContent = "Saving…";
  }
  let error: { message: string } | undefined;
  let toast: ToastSpec | undefined;
  let succeeded = false;
  try {
    const result = await work;
    error = result.error;
    toast = result.toast;
    if (!error) succeeded = true;
  } catch {
    error = { message: NETWORK_ERROR };
  } finally {
    if (!succeeded) {
      restoreControl();
    }
  }
  if (error) {
    const detail = error.message?.trim();
    if (upNextError) {
      const actionLabel = control.dataset.bagAction === "thaw" ? "thaw" : "open";
      const bagName = control.dataset.bagName;
      const message = detail || `Couldn’t ${actionLabel} ${bagName || "this bag"}. Try again.`;
      announceInRegion(upNextError, message, { reannounce: message === prevUpNextError });
      refocus(control, control, menu);
      showToast(`Couldn’t ${actionLabel} bag.`, { error: true, description: message });
    } else {
      showToast(detail || "Couldn’t update this bag. Try again.", { error: true });
      const target = !menu || menu.matches(":popover-open") ? control : menuTrigger;
      refocus(target, control, menu);
    }
    return false;
  }
  if (menu) {
    menu.hidePopover?.();
    refocus(menuTrigger, control, menu);
  }
  const onBoard = Boolean(document.querySelector("[data-board]"));
  if (onBoard) {
    window.dispatchEvent(new CustomEvent("offroast:sync-board"));
    if (toast) showToast(toast.message, { tone: toast.tone, undo: toast.undo });
    return true;
  }
  const nextToast = toast && control.hasAttribute("data-up-next-action") ? { ...toast, focusUpNext: true } : toast;
  // The row is stale until the redraw, so its menu must not send the same change twice. The demo redraws at once.
  const lockedTrigger = demo ? null : menuTrigger;
  lockedTrigger?.setAttribute("aria-disabled", "true");
  pendingRestores.add(() => {
    lockedTrigger?.removeAttribute("aria-disabled");
    restoreControl();
    refocus(menu ? menuTrigger : control, control, menu);
  });
  reloadWithToast(nextToast);
  return true;
}

document.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button[data-bag-action]");
  if (!button || button.disabled) return;
  const id = Number(button.dataset.id);
  const today = localToday();
  const action = button.dataset.bagAction ?? "";
  const prevState = button.dataset.prevState as BagState | undefined;
  const bagName = button.dataset.bagName;

  void run(
    button,
    runBagTransition({
      id,
      action,
      today,
      prevState,
      bagName,
    }),
  );
});

function populateSharedMenu(popover: HTMLElement, trigger: HTMLElement) {
  const id = trigger.dataset.bagId;
  const state = trigger.dataset.bagState as BagState | undefined;
  if (!id || !state) return;
  const name = trigger.dataset.bagName ?? "";
  const frozenDoses = trigger.dataset.hasFrozenDoses === "true";

  const titleEl = document.createElement("p");
  titleEl.className = "bag-menu-title";
  titleEl.id = "bag-menu-title";
  titleEl.setAttribute("role", "presentation");
  popover.setAttribute("aria-labelledby", titleEl.id);
  titleEl.textContent = name;

  const buttons = bagMenuItems(state, frozenDoses).map((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    button.className = "bag-menu-item";
    button.dataset.bagAction = item.action;
    button.dataset.id = id;
    button.dataset.prevState = state;
    button.dataset.bagName = name;

    button.appendChild(createIconSvg(item.icon, 17));
    button.appendChild(document.createTextNode(item.label));
    return button;
  });

  popover.replaceChildren(titleEl, ...buttons);
}

document.addEventListener(
  "click",
  (event) => {
    const trigger = (event.target as Element | null)?.closest<HTMLButtonElement>(
      "[data-bag-menu-button][popovertarget]",
    );
    if (!trigger) return;
    if (trigger.getAttribute("aria-disabled") === "true") {
      event.preventDefault();
      return;
    }
    const targetId = trigger.getAttribute("popovertarget");
    if (!targetId) return;
    const popover = document.getElementById(targetId);
    if (!popover?.matches("[data-bag-menu]")) return;
    const current = activeTriggers.get(popover);
    pendingTrigger = trigger;
    if (popover.hasAttribute("data-shared-bag-menu")) {
      populateSharedMenu(popover, trigger);
      if (current && current !== trigger && popover.matches(":popover-open")) {
        popover.hidePopover?.();
      }
    }
  },
  true,
);

document.addEventListener(
  "toggle",
  (event) => {
    const popover = event.target as HTMLElement;
    if (!popover.matches?.("[data-bag-menu]")) return;
    const open = (event as ToggleEvent).newState === "open";
    const previous = activeTriggers.get(popover);
    if (!open) {
      previous?.setAttribute("aria-expanded", "false");
      activeTriggers.delete(popover);
      const switching = Boolean(pendingTrigger && pendingTrigger !== previous);
      if (pendingTrigger === previous) pendingTrigger = null;
      if (!switching && !popover.querySelector("button:disabled")) {
        refocus(previous, null, popover);
      }
      return;
    }
    const source = (event as ToggleEvent & { source?: Element | null }).source;
    const button =
      (source instanceof HTMLElement && source.matches("[data-bag-menu-button]") ? source : null) ??
      (pendingTrigger && pendingTrigger.getAttribute("popovertarget") === popover.id ? pendingTrigger : null) ??
      document.querySelector<HTMLElement>(`[popovertarget="${CSS.escape(popover.id)}"]`);
    pendingTrigger = null;
    if (previous && previous !== button) previous.setAttribute("aria-expanded", "false");
    if (!button) return;
    if (popover.hasAttribute("data-shared-bag-menu") || button.hasAttribute("data-bag-id")) {
      populateSharedMenu(popover, button);
    }
    activeTriggers.set(popover, button);
    button.setAttribute("aria-expanded", "true");
    positionBagMenu(popover, button);
    popover.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  },
  true,
);

document.addEventListener("keydown", (event) => {
  const menu = (event.target as Element)?.closest<HTMLElement>("[data-bag-menu]");
  if (!menu) return;
  handleBagMenuKeydown(menu, event);
});

window.addEventListener(
  "scroll",
  () => {
    for (const popover of document.querySelectorAll<HTMLElement>("[data-bag-menu]:popover-open")) {
      if (!popover.querySelector("button:disabled")) popover.hidePopover();
    }
  },
  { passive: true },
);
