let enabled = true;
const listeners = new Set<(enabled: boolean) => void>();

/** Whether single-character keyboard shortcuts are currently enabled on this client. */
export function keyboardShortcutsEnabled(): boolean {
  return enabled;
}

/** Updates the live client shortcut preference and notifies subscribers. */
export function setKeyboardShortcutsEnabled(value: boolean): void {
  if (enabled === value) return;
  enabled = value;
  for (const listener of listeners) listener(enabled);
}

/** Subscribes to live changes in the keyboard shortcuts preference. Returns an unsubscribe function. */
export function onKeyboardShortcutsChange(listener: (enabled: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
