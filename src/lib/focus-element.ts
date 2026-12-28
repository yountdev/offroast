export type FocusContainer = HTMLElement | Document | DocumentFragment;

const FOCUSABLE_SELECTOR = [
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "button:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/** Finds the first enabled, focusable descendant inside a container. */
export function firstFocusable(container: FocusContainer | null | undefined): HTMLElement | null {
  if (!container) return null;
  for (const el of container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
    if (el.getAttribute("aria-hidden") === "true" || el.closest("[inert]")) continue;
    return el;
  }
  return null;
}

/** Moves focus to a connected element without scrolling by default. */
export function focusElement(
  target: HTMLElement | null | undefined,
  options: FocusOptions = { preventScroll: true },
): boolean {
  if (!target || !target.isConnected) return false;
  target.focus(options);
  return true;
}
