import { tick } from "svelte";

export type FocusTarget = HTMLElement | null | undefined | (() => HTMLElement | null | undefined);
export type FocusContainer = HTMLElement | Document | DocumentFragment;
export type ContainerTarget = FocusContainer | null | undefined | (() => FocusContainer | null | undefined);

const FOCUSABLE_SELECTOR = [
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "button:not([disabled])",
  "a[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function resolveElement(target: FocusTarget): HTMLElement | null {
  const el = typeof target === "function" ? target() : target;
  return el && el.isConnected ? el : null;
}

function resolveContainer(container: ContainerTarget): FocusContainer | null {
  const node = typeof container === "function" ? container() : container;
  if (!node) return null;
  if ("isConnected" in node && !node.isConnected) return null;
  return node;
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

/** Finds the first enabled, focusable descendant inside a container. */
export function firstFocusable(container: FocusContainer | null | undefined): HTMLElement | null {
  if (!container) return null;
  for (const el of container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
    if (el.getAttribute("aria-hidden") === "true" || el.closest("[inert]")) continue;
    return el;
  }
  return null;
}

/** Waits for Svelte DOM updates and moves focus to the resolved target. */
export async function focusAfterTick(target: FocusTarget, options?: FocusOptions): Promise<boolean> {
  await tick();
  return focusElement(resolveElement(target), options);
}

/** Waits for Svelte DOM updates and moves focus to the first focusable child in a container. */
export async function focusFirstAfterTick(container: ContainerTarget, options?: FocusOptions): Promise<boolean> {
  await tick();
  return focusElement(firstFocusable(resolveContainer(container)), options);
}

/**
 * Waits for Svelte DOM updates and restores focus to a trigger element,
 * falling back to an alternate element or container when the original row is gone.
 */
export async function restoreFocus(
  target: FocusTarget,
  fallback?: FocusTarget,
  options?: FocusOptions,
): Promise<boolean> {
  await tick();
  const primary = resolveElement(target);
  if (primary) return focusElement(primary, options);
  return focusElement(fallback ? resolveElement(fallback) : null, options);
}
