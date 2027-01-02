import { tick } from "svelte";
import {
  type FocusContainer,
  firstFocusable,
  focusElement,
  focusedElement,
  focusLost,
  focusLostOrOn,
} from "./focus-element";

export { type FocusContainer, firstFocusable, focusElement, focusedElement, focusLost, focusLostOrOn };

export type FocusTarget = HTMLElement | null | undefined | (() => HTMLElement | null | undefined);
export type ContainerTarget = FocusContainer | null | undefined | (() => FocusContainer | null | undefined);

function resolveElement(target: FocusTarget): HTMLElement | null {
  const el = typeof target === "function" ? target() : target;
  return el?.isConnected ? el : null;
}

function resolveContainer(container: ContainerTarget): FocusContainer | null {
  const node = typeof container === "function" ? container() : container;
  if (!node) return null;
  if ("isConnected" in node && !node.isConnected) return null;
  return node;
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

/**
 * `restoreFocus` for a control that may have dropped focus by being disabled while it worked. Does nothing
 * if focus is still somewhere after the update.
 */
export async function refocusIfLost(target: FocusTarget, fallback?: FocusTarget) {
  await tick();
  if (!focusLost()) return false;
  return focusElement(resolveElement(target) ?? (fallback ? resolveElement(fallback) : null));
}
