// Shared with scripts/restore/scrub.mjs, which Node runs directly, so this file imports nothing.

/** Tables with a user_id that don't empty themselves with the user. Children first, then the tables they point at. */
export const OWNED = [
  "deleted_notes",
  "deleted_bags",
  "notifications_sent",
  "bag_tags",
  "freezes",
  "bag_notes",
  "bags",
  "orders",
  "subscriptions",
  "sellers",
  "tags",
  "roasters",
  "origins",
  "settings",
  "tombstones",
];

export const PURGED_PREFIX = "ledger/purged/";
/** Longer than any backup lasts: 85 days, plus time for Cloudflare to delete it. */
export const PURGED_DAYS = 100;

/** Named by a hash of the account's random id. A user id can be reused, and an email would be personal data. */
export async function purgedKey(webauthnUserId: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(webauthnUserId)));
  return PURGED_PREFIX + Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
