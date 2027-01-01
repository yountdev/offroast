/** Shared with the backup Worker, which reads the counts. Keep it free of app imports. */
import { errorFields, log } from "../log";

const PREFIX = "failed_signins:";

/** One count per clock hour (UTC), with nothing about who tried. */
export const failedSignInKey = (time: number) => `${PREFIX}${new Date(time).toISOString().slice(0, 13)}`;

/** Never throws, so counting can't change how a sign-in fails. */
export async function countFailedSignIn(db: D1Database, now = Date.now()) {
  try {
    await db
      .prepare(
        "INSERT INTO settings (user_id, key, value) VALUES (0, ?, '1') ON CONFLICT (user_id, key) DO UPDATE SET value = CAST(value AS INTEGER) + 1",
      )
      .bind(failedSignInKey(now))
      .run();
  } catch (error) {
    log.error("auth.failed_signin_count_failed", errorFields(error));
  }
}

/** The highest count among the saved hours before the one `before` is in. */
export const worstFailedSignInHour = (db: D1Database, before: number) =>
  db
    .prepare(
      "SELECT substr(key, ?1) AS hour, CAST(value AS INTEGER) AS count FROM settings WHERE user_id = 0 AND key >= ?2 AND key < ?3 ORDER BY count DESC LIMIT 1",
    )
    .bind(PREFIX.length + 1, PREFIX, failedSignInKey(before))
    .first<{ hour: string; count: number }>();

export const pruneFailedSignIns = (db: D1Database, before: number) =>
  db
    .prepare("DELETE FROM settings WHERE user_id = 0 AND key >= ? AND key < ?")
    .bind(PREFIX, failedSignInKey(before))
    .run();
