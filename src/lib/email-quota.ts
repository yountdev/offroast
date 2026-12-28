/** Shared with the backup Worker, which reads the limit from Cloudflare every hour. Keep it free of app imports. */

/** What a new Cloudflare account gets. Used until the first successful check. */
const DEFAULT_QUOTA = 200;
const HOUR = 3_600_000;
const KEY = "email_quota";

export interface EmailLimits {
  quota: { value: number; unit: "day" | "hour" } | null;
  /** `resets_at` is null when no window is running. Cloudflare starts one with the first email. */
  usage: { sent: number; over_quota: boolean; resets_at: string | null } | null;
}

const field = (name: string) => `json_extract(value, '$.${name}')`;
// ?1 is always the current time.
const RUNNING = `${field("resets_at")} > ?1`;
const SENT = `CASE WHEN ${RUNNING} THEN ${field("sent")} ELSE 0 END`;
/** The part of the quota that anyone can use. The last quarter is for members. */
export const OPEN_SHARE = 0.75;
const SIGNUP_SHARE = `CAST(${field("quota")} * ${OPEN_SHARE} AS INTEGER)`;
/** Cloudflare has turned an email away in this window. */
const REFUSED = `(${RUNNING} AND coalesce(${field("refused")}, 0))`;
const PAUSED = `(${REFUSED} OR ${SENT} >= ${SIGNUP_SHARE})`;
/** Two reports of when the same window ends can differ a little. */
const SAME_WINDOW = `abs(julianday(${field("resets_at")}) - julianday(?5)) * 24 * 60 < 5`;

const iso = (time: number) => new Date(time).toISOString();

/** Counts an email in the current window, or starts one. A single statement, so emails sent at once can't pass the limit together. */
const count = async (db: D1Database, share: number | null, signup: boolean, now: number) =>
  db
    .prepare(
      `INSERT INTO settings (user_id, key, value)
       VALUES (0, '${KEY}', json_object('quota', ${DEFAULT_QUOTA}, 'unit', 'day', 'sent', 1, 'resets_at', ?2, 'exact', 0))
       ON CONFLICT (user_id, key) DO UPDATE SET value = json_set(value,
         '$.sent', ${SENT} + 1,
         '$.resets_at', CASE WHEN ${RUNNING} THEN ${field("resets_at")} WHEN ${field("unit")} = 'hour' THEN ?3 ELSE ?2 END,
         '$.exact', CASE WHEN ${RUNNING} THEN ${field("exact")} ELSE 0 END,
         '$.refused', ${REFUSED})
       WHERE (?4 IS NULL OR ${SENT} < CAST(${field("quota")} * ?4 AS INTEGER)) AND NOT (?5 AND ${REFUSED})
       RETURNING ${field("resets_at")} AS resets_at`,
    )
    .bind(iso(now), iso(now + 24 * HOUR), iso(now + HOUR), share, signup ? 1 : 0)
    .first<string>("resets_at");

/** Returns the window the email counts in, or null once `share` of the quota is used. Without a share it never refuses. */
export const countMemberEmail = (db: D1Database, share: number | null, now = Date.now()) =>
  count(db, share, false, now);

/** Null once only the members' share is left. */
export const claimSignupEmail = (db: D1Database, now = Date.now()) => count(db, OPEN_SHARE, true, now);

/** Takes back an email that wasn't sent. */
export const uncountEmail = (db: D1Database, window: string) =>
  db
    .prepare(
      `UPDATE settings SET value = json_set(value, '$.sent', max(${field("sent")} - 1, 0)) WHERE user_id = 0 AND key = '${KEY}' AND ${field("resets_at")} = ?`,
    )
    .bind(window)
    .run();

/** Records that Cloudflare refused an email over the quota. Returns the reset time if Cloudflare gave one. */
export const markRefused = (db: D1Database, now = Date.now()) =>
  db
    .prepare(
      `UPDATE settings SET value = json_set(value, '$.refused', 1) WHERE user_id = 0 AND key = '${KEY}' AND ${RUNNING}
       RETURNING CASE WHEN ${field("exact")} THEN ${field("resets_at")} END AS resets_at`,
    )
    .bind(iso(now))
    .first<string>("resets_at");

/** An email that went out shows there's room again. */
export const clearRefused = async (db: D1Database) =>
  db
    .prepare(
      `UPDATE settings SET value = json_set(value, '$.refused', 0) WHERE user_id = 0 AND key = '${KEY}' AND ${field("refused")}`,
    )
    .run();

/** Cloudflare refused an email, and a check in the last two hours found no room. */
export const stillRefused = async (db: D1Database, now = Date.now()) =>
  (await db
    .prepare(
      `SELECT ${REFUSED} AND coalesce(${field("full_at")} > ?2, 0) AS refused FROM settings WHERE user_id = 0 AND key = '${KEY}'`,
    )
    .bind(iso(now), iso(now - 2 * HOUR))
    .first<number>("refused")) === 1;

/** Saves what Cloudflare reported. Anything it left out keeps its last known value. */
export async function saveEmailLimits(db: D1Database, { quota, usage }: EmailLimits, now = Date.now()) {
  const resets = usage?.resets_at ? iso(Date.parse(usage.resets_at)) : null;
  const room = !!quota && !!usage && !usage.over_quota && usage.sent < quota.value;
  const full = !!usage && (usage.over_quota || (!!quota && usage.sent >= quota.value));
  await db
    .prepare(
      // Cloudflare's count can trail ours by a few emails, so the higher one wins, but only within one window.
      `INSERT INTO settings (user_id, key, value)
       VALUES (0, '${KEY}', json_object('quota', coalesce(?2, ${DEFAULT_QUOTA}), 'unit', coalesce(?3, 'day'), 'sent', coalesce(?4, 0), 'resets_at', ?5, 'exact', ?5 IS NOT NULL, 'full_at', ?7))
       ON CONFLICT (user_id, key) DO UPDATE SET value = json_set(value,
         '$.quota', coalesce(?2, ${field("quota")}),
         '$.unit', coalesce(?3, ${field("unit")}),
         '$.sent', CASE WHEN ?4 IS NULL THEN ${SENT} WHEN ${SAME_WINDOW} OR (?5 IS NULL AND ${field("exact")}) THEN max(${SENT}, ?4) ELSE ?4 END,
         '$.refused', ${REFUSED} AND NOT ?6,
         '$.full_at', ?7,
         '$.resets_at', coalesce(?5, ${field("resets_at")}),
         '$.exact', CASE WHEN ?5 IS NULL THEN ${field("exact")} ELSE 1 END)`,
    )
    .bind(
      iso(now),
      quota?.value ?? null,
      quota?.unit ?? null,
      usage?.sent ?? null,
      resets,
      room ? 1 : 0,
      full ? iso(now) : null,
    )
    .run();
  if (room) {
    await db.prepare("DELETE FROM settings WHERE user_id = 0 AND key = 'email_paused_until'").run();
  }
}

export interface SignupPause {
  /** When sign-ups should work again, or null if that isn't known. */
  until: string | null;
}

/** Set while the rest of the quota is kept for members, or all of it is gone. The same for every address. */
export async function signupPause(db: D1Database, now = Date.now()): Promise<SignupPause | null> {
  const { results } = await db
    .prepare(
      `SELECT CASE WHEN ${field("exact")} AND ${RUNNING} THEN ${field("resets_at")} END AS until, ${PAUSED} AS paused
         FROM settings WHERE user_id = 0 AND key = '${KEY}'
       UNION ALL
       SELECT NULL, value > ?1 FROM settings WHERE user_id = 0 AND key = 'email_paused_until'`,
    )
    .bind(iso(now))
    .all<{ until: string | null; paused: number }>();
  return results.some((row) => row.paused) ? { until: results.find((row) => row.until)?.until ?? null } : null;
}
