/** Moves focus to a connected element without scrolling by default. */
export function focusElement(
  target: HTMLElement | null | undefined,
  options: FocusOptions = { preventScroll: true },
): boolean {
  if (!target || !target.isConnected) return false;
  target.focus(options);
  return true;
}
