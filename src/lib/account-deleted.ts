const DELETED_AT_KEY = "offroast:account-deleted-at";

/** Stores the scheduled deletion timestamp in tab-scoped storage for the post-deletion confirmation page. */
export function rememberAccountDeleted(deletingAt: string) {
  try {
    sessionStorage.setItem(DELETED_AT_KEY, deletingAt);
  } catch {}
}

/** Reads a valid scheduled deletion timestamp from tab-scoped storage, or null if absent or malformed. */
export function readAccountDeleted(): string | null {
  try {
    const value = sessionStorage.getItem(DELETED_AT_KEY);
    if (!value || Number.isNaN(Date.parse(value))) return null;
    return value;
  } catch {
    return null;
  }
}

/** Formats an ISO deletion timestamp as a long calendar date in the requested locale and time zone. */
export function formatDeletionDate(deletingAt: string, locale?: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(deletingAt));
}
