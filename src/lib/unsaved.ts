export function guardUnsavedChanges(pending: () => boolean) {
  const guard = (event: Event) => {
    if (pending()) event.preventDefault();
  };
  window.addEventListener("beforeunload", guard);
  window.addEventListener("offroast:before-leave", guard);
  return () => {
    window.removeEventListener("beforeunload", guard);
    window.removeEventListener("offroast:before-leave", guard);
  };
}

export function hasUnsavedChanges() {
  return !window.dispatchEvent(new Event("offroast:before-leave", { cancelable: true }));
}

export function canLeaveDemo(event?: HashChangeEvent) {
  if (!hasUnsavedChanges()) return true;
  if (confirm("Discard unsaved changes?")) return true;
  if (event) history.replaceState(history.state, "", event.oldURL);
  return false;
}
