import { firstFocusable, focusableElements, focusElement } from "../lib/focus-element";

interface SheetState {
  sheet: HTMLElement;
  trigger: HTMLElement | null;
  stopMedia: (() => void) | null;
}

const NO_RESTORE_REASONS = new Set(["navigate", "resize", "swap"]);

let activeDispose: (() => void) | null = null;

function isDesktop(sheet: HTMLElement): boolean {
  const bp = sheet.dataset.sheetBreakpoint;
  if (!bp || typeof matchMedia !== "function") return false;
  return matchMedia(`(min-width: ${bp})`).matches;
}

function focusInitialTarget(dialog: HTMLDialogElement) {
  const current = dialog.querySelector<HTMLElement>('[aria-current="page"]');
  if (current) {
    current.scrollIntoView?.({ block: "nearest" });
    if (focusElement(current)) return;
  }
  focusElement(firstFocusable(dialog));
}

function isBackdropClick(dialog: HTMLDialogElement, event: MouseEvent): boolean {
  if (event.target !== dialog) return false;
  const rect = dialog.getBoundingClientRect();
  const hasBox = rect.width > 0 || rect.height > 0;
  if (!hasBox) return true;
  return (
    event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
  );
}

/** Wires modal mobile sheet dialogs across Astro layouts and the demo app. Returns a cleanup. */
export function initMobileSheets(): () => void {
  activeDispose?.();

  const ac = new AbortController();
  const { signal } = ac;
  const openSheets = new Map<HTMLDialogElement, SheetState>();

  const unwrapSheet = (dialog: HTMLDialogElement, sheet: HTMLElement | null) => {
    if (sheet && dialog.parentNode) {
      dialog.parentNode.insertBefore(sheet, dialog);
    }
    dialog.remove();
  };

  const cleanupSheet = (dialog: HTMLDialogElement, restoreFocus: boolean) => {
    const state = openSheets.get(dialog);
    openSheets.delete(dialog);
    state?.stopMedia?.();
    const sheet = state?.sheet ?? dialog.querySelector<HTMLElement>(":scope > [data-mobile-sheet]");
    unwrapSheet(dialog, sheet);
    const trigger = state?.trigger ?? null;
    trigger?.setAttribute("aria-expanded", "false");
    if (restoreFocus && trigger) focusElement(trigger);
    sheet?.dispatchEvent(new Event("close"));
  };

  const closeAllOpen = (reason: string) => {
    for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[data-mobile-sheet-dialog][open]")) {
      dialog.close(reason);
    }
  };

  const openSheet = (sheet: HTMLElement, trigger: HTMLElement) => {
    if (sheet.closest("dialog[data-mobile-sheet-dialog]") || !sheet.parentNode || isDesktop(sheet)) return;

    const dialog = document.createElement("dialog");
    dialog.setAttribute("data-mobile-sheet-dialog", "");
    dialog.className = sheet.className;
    const labelledBy = sheet.dataset.sheetLabelledby;
    if (labelledBy) dialog.setAttribute("aria-labelledby", labelledBy);

    sheet.parentNode.insertBefore(dialog, sheet);
    dialog.appendChild(sheet);
    dialog.showModal();
    trigger.setAttribute("aria-expanded", "true");

    let stopMedia: (() => void) | null = null;
    const bp = sheet.dataset.sheetBreakpoint;
    if (bp && typeof matchMedia === "function") {
      const mql = matchMedia(`(min-width: ${bp})`);
      const onChange = (event: MediaQueryListEvent) => {
        if (event.matches && dialog.open) dialog.close("resize");
      };
      mql.addEventListener("change", onChange);
      stopMedia = () => mql.removeEventListener("change", onChange);
    }

    openSheets.set(dialog, { sheet, trigger, stopMedia });
    focusInitialTarget(dialog);
  };

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target as Element | null;
      if (!target) return;

      const trigger = target.closest<HTMLElement>("[data-sheet-trigger]");
      if (trigger) {
        const id = trigger.dataset.sheetTrigger;
        if (!id) return;
        const el = document.getElementById(id);
        if (el instanceof HTMLElement && el.matches("[data-mobile-sheet]")) {
          openSheet(el, trigger);
        }
        return;
      }

      const closeBtn = target.closest<HTMLElement>("[data-sheet-close]");
      if (closeBtn) {
        const dialog = closeBtn.closest<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]");
        if (dialog?.open) dialog.close("dismiss");
        return;
      }

      const link = target.closest<HTMLAnchorElement>("a[href]");
      if (link) {
        const dialog = link.closest<HTMLDialogElement>("dialog[data-mobile-sheet-dialog]");
        if (dialog?.open) dialog.close("navigate");
        return;
      }

      if (target instanceof HTMLDialogElement && target.matches("[data-mobile-sheet-dialog]") && target.open) {
        if (isBackdropClick(target, event)) target.close("backdrop");
      }
    },
    { signal, capture: true },
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Tab" || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const dialog = document.querySelector<HTMLDialogElement>("dialog[data-mobile-sheet-dialog][open]");
      if (!dialog) return;
      const items = focusableElements(dialog);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          focusElement(last);
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        focusElement(first);
      }
    },
    { signal },
  );

  document.addEventListener(
    "close",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLDialogElement) || !target.matches("[data-mobile-sheet-dialog]")) return;
      if (target.open) return;
      const reason = target.returnValue;
      target.returnValue = "";
      cleanupSheet(target, !NO_RESTORE_REASONS.has(reason));
    },
    { signal, capture: true },
  );

  document.addEventListener("astro:before-swap", () => closeAllOpen("swap"), { signal });

  const dispose = () => {
    ac.abort();
    for (const [dialog, state] of openSheets) {
      state.stopMedia?.();
      if (dialog.open) dialog.close("swap");
      unwrapSheet(dialog, state.sheet);
      state.trigger?.setAttribute("aria-expanded", "false");
      state.sheet.dispatchEvent(new Event("close"));
    }
    openSheets.clear();
    if (activeDispose === dispose) activeDispose = null;
  };

  activeDispose = dispose;
  return dispose;
}
