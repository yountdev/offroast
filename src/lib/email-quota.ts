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
/** The last quarter is for members. */
const SIGNUP_SHARE = `CAST(${field("quota")} * 0.75 AS INTEGER)`;

const iso = (time: number) => new Date(time).toISOString();

/** Counts an email in the current window, or starts one. A single statement, so emails sent at once can't pass the limit together. */
const count = async (db: D1Database, member: boolean, now: number) =>
  db
    .prepare(
      `INSERT INTO settings (user_id, key, value)
       VALUES (0, '${KEY}', json_object('quota', ${DEFAULT_QUOTA}, 'unit', 'day', 'sent', 1, 'resets_at', ?2, 'exact', 0))
       ON CONFLICT (user_id, key) DO UPDATE SET value = json_set(value,
         '$.sent', ${SENT} + 1,
         '$.resets_at', CASE WHEN ${RUNNING} THEN ${field("resets_at")} WHEN ${field("unit")} = 'hour' THEN ?3 ELSE ?2 END,
         '$.exact', CASE WHEN ${RUNNING} THEN ${field("exact")} ELSE 0 END)
       WHERE ?4 OR ${SENT} < ${SIGNUP_SHARE}
       RETURNING ${field("resets_at")} AS resets_at`,
    )
    .bind(iso(now), iso(now + 24 * HOUR), iso(now + HOUR), member ? 1 : 0)
    .first<string>("resets_at");

/** Never refuses. Returns the window the email counts in. */
export const countMemberEmail = (db: D1Database, now = Date.now()) => count(db, true, now);

/** Null once only the members' share is left. */
export const claimSignupEmail = (db: D1Database, now = Date.now()) => count(db, false, now);

/** Takes back an email that wasn't sent. */
export const uncountEmail = (db: D1Database, window: string) =>
  db
    .prepare(`UPDATE settings SET value = json_set(value, '$.sent', max(${field("sent")} - 1, 0)) WHERE user_id = 0 AND key = '${KEY}' AND ${field("resets_at")} = ?`)
    .bind(window)
    .run();

/** Records that Cloudflare refused an email over the quota. Returns when the quota resets, if Cloudflare has said. */
export async function markQuotaUsedUp(db: D1Database, now = Date.now()): Promise<string | null> {
  const row = await db
    .prepare(
      `UPDATE settings SET value = json_set(value, '$.sent', max(${field("sent")}, ${field("quota")}))
        WHERE user_id = 0 AND key = '${KEY}' AND ${RUNNING}
        RETURNING ${field("resets_at")} AS resets_at, ${field("exact")} AS exact`,
    )
    .bind(iso(now))
    .first<{ resets_at: string; exact: number }>();
  return row?.exact ? row.resets_at : null;
}

/** Saves what Cloudflare reported. Anything it left out keeps its last known value. */
export async function saveEmailLimits(db: D1Database, { quota, usage }: EmailLimits, now = Date.now()) {
  const resets = usage?.resets_at ? iso(Date.parse(usage.resets_at)) : null;
  await db
    .prepare(
      // Cloudflare's count can trail ours by a few emails, so the higher one wins.
      `INSERT INTO settings (user_id, key, value)
       VALUES (0, '${KEY}', json_object('quota', coalesce(?2, ${DEFAULT_QUOTA}), 'unit', coalesce(?3, 'day'), 'sent', ?4, 'resets_at', ?5, 'exact', ?5 IS NOT NULL))
       ON CONFLICT (user_id, key) DO UPDATE SET value = json_set(value,
         '$.quota', coalesce(?2, ${field("quota")}),
         '$.unit', coalesce(?3, ${field("unit")}),
         '$.sent', max(${SENT}, ?4),
         '$.resets_at', coalesce(?5, ${field("resets_at")}),
         '$.exact', CASE WHEN ?5 IS NULL THEN ${field("exact")} ELSE 1 END)`,
    )
    .bind(iso(now), quota?.value ?? null, quota?.unit ?? null, usage?.sent ?? 0, resets)
    .run();
  if (quota && usage && !usage.over_quota && usage.sent < quota.value) {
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
      `SELECT CASE WHEN ${field("exact")} AND ${RUNNING} THEN ${field("resets_at")} END AS until, ${SENT} >= ${SIGNUP_SHARE} AS paused
         FROM settings WHERE user_id = 0 AND key = '${KEY}'
       UNION ALL
       SELECT NULL, value > ?1 FROM settings WHERE user_id = 0 AND key = 'email_paused_until'`,
    )
    .bind(iso(now))
    .all<{ until: string | null; paused: number }>();
  return results.some((row) => row.paused) ? { until: results.find((row) => row.until)?.until ?? null } : null;
}
