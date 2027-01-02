export type FocusContainer = HTMLElement | Document | DocumentFragment;

const FOCUSABLE_SELECTOR = [
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "button:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function isVisibleFocusable(el: HTMLElement): boolean {
  if (el.matches(':disabled, [tabindex="-1"]') || el.closest('[inert], [aria-hidden="true"]')) return false;
  for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
    if (cur.hidden || cur.style.display === "none") return false;
    const style = getComputedStyle(cur);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

/** Finds all enabled, visible focusable descendants inside a container. */
export function focusableElements(container: FocusContainer | null | undefined): HTMLElement[] {
  if (!container) return [];
  const list: HTMLElement[] = [];
  for (const el of container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
    if (isVisibleFocusable(el)) list.push(el);
  }
  return list;
}

/** Finds the first enabled, focusable descendant inside a container. */
export function firstFocusable(container: FocusContainer | null | undefined): HTMLElement | null {
  return focusableElements(container)[0] ?? null;
}

/** The focused element, or null when focus rests on the page itself. */
export function focusedElement(): HTMLElement | null {
  const el = document.activeElement;
  return el instanceof HTMLElement && el !== document.body ? el : null;
}

/** Whether focus has dropped to the page, as when its control is disabled or removed. */
export function focusLost(): boolean {
  return !document.activeElement || document.activeElement === document.body;
}

/** Whether focus is on `el` or has dropped to the page, so moving it won't pull anyone away from something else. */
export function focusLostOrOn(el: Element | null | undefined): boolean {
  return focusLost() || (!!el && document.activeElement === el);
}

/** Moves focus to a connected element without scrolling by default. */
export function focusElement(
  target: HTMLElement | null | undefined,
  options: FocusOptions = { preventScroll: true },
): boolean {
  if (!target?.isConnected) return false;
  target.focus(options);
  return true;
}

/** Wraps Tab at the ends of a modal container. Call from its keydown handler. */
export function trapTab(event: KeyboardEvent, container: HTMLElement) {
  if (event.key !== "Tab" || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  const items = focusableElements(container);
  if (items.length === 0) return;
  const edge = event.shiftKey ? items[0] : items[items.length - 1];
  const active = document.activeElement;
  if (active !== edge && active !== container && container.contains(active)) return;
  event.preventDefault();
  focusElement(event.shiftKey ? items[items.length - 1] : items[0]);
}
