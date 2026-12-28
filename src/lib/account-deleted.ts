const DELETED_AT_KEY = "offroast:account-deleted-at";

/** Stores the scheduled deletion timestamp in tab-scoped storage for the post-deletion confirmation page. */
export function rememberAccountDeleted(deletingAt: string, timeZone: string) {
  try {
    sessionStorage.setItem(DELETED_AT_KEY, JSON.stringify({ deletingAt, timeZone }));
  } catch {}
}

/** Reads the scheduled deletion date in the account time zone from tab-scoped storage, or null if absent or malformed. */
export function readAccountDeleted(): string | null {
  try {
    const value = sessionStorage.getItem(DELETED_AT_KEY);
    sessionStorage.removeItem(DELETED_AT_KEY);
    if (!value) return null;
    const { deletingAt, timeZone } = JSON.parse(value);
    if (typeof deletingAt !== "string" || typeof timeZone !== "string") return null;
    return formatDeletionDate(deletingAt, undefined, timeZone);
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
