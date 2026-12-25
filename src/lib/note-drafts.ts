/** Unsaved notes and edits in this browser. The demo keeps its own in the session. */
export const NOTE_DRAFTS = "offroast:note-draft:";

export function clearNoteDrafts() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(NOTE_DRAFTS)) localStorage.removeItem(key);
  } catch {}
}

/** Clears them when a sign-out form on the page is sent. */
export function clearNoteDraftsOnSignOut() {
  document.addEventListener("submit", (event) => {
    if (event.target instanceof HTMLFormElement && event.target.action.includes("auth.signOut")) clearNoteDrafts();
  });
}
