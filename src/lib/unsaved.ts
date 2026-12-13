export function guardUnsavedChanges(pending: () => boolean) {
  const guard = (event: Event) => {
    if (pending()) event.preventDefault();
  };
  window.addEventListener("beforeunload", guard);
  window.addEventListener("demo-before-leave", guard);
  return () => {
    window.removeEventListener("beforeunload", guard);
    window.removeEventListener("demo-before-leave", guard);
  };
}

export function canLeaveDemo(event?: HashChangeEvent) {
  if (window.dispatchEvent(new Event("demo-before-leave", { cancelable: true }))) return true;
  if (confirm("Discard unsaved changes?")) return true;
  if (event) history.replaceState(history.state, "", event.oldURL);
  return false;
}
