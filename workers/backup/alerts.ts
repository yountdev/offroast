import { failedSignInKey, pruneFailedSignIns } from "../../src/lib/auth/failed-signins";
import { dumpKeys } from "./dump";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A little under a day, so a daily reminder doesn't slip an hour each time. */
const COOLDOWN = 23 * HOUR;

/** Wrong codes and refused passkeys in one clock hour. */
export const FAILED_SIGNINS_AT = 20;
/** New accounts in the last 24 hours. */
export const SIGNUPS_AT = 10;
/** Share of Cloudflare's current sending quota. Sign-ups pause at 75%. */
export const EMAIL_SHARE_AT = 0.5;
/** UTC. The dump starts at 07:30 and its retries can take most of an hour. */
const DUMP_DUE_HOUR = 9;

type Notify = (subject: string, text: string) => Promise<unknown>;
interface AlertEnv {
  DB: D1Database;
  DUMPS: R2Bucket;
}

/** Sends at most once a day per kind. Saved last, so a failed email is sent again an hour later. */
async function alert(db: D1Database, kind: string, now: number, notify: Notify, subject: string, text: string) {
  const key = `alert_sent:${kind}`;
  const sent = await db.prepare("SELECT value FROM settings WHERE user_id = 0 AND key = ?").bind(key).first("value");
  if (typeof sent === "string" && now - Date.parse(sent) < COOLDOWN) return;
  await notify(subject, text);
  await db
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(key, new Date(now).toISOString())
    .run();
}

const LOGS = "Check the offroast Worker's logs in Cloudflare.";

async function checkDump(env: AlertEnv, now: number, notify: Notify) {
  const due = new Date(now).getUTCHours() >= DUMP_DUE_HOUR ? now : now - DAY;
  const key = dumpKeys(new Date(due))[0]!;
  if (await env.DUMPS.head(key)) return;
  await alert(
    env.DB,
    "missing_dump",
    now,
    notify,
    "Off Roast is missing a nightly backup",
    `There is no database dump at ${key}.\n\nCheck the offroast-backup Worker's logs and cron triggers in Cloudflare.`,
  );
}

async function checkFailedSignIns({ DB }: AlertEnv, now: number, notify: Notify) {
  // The last full hour, which can no longer change.
  const hour = now - HOUR;
  const count = Number(
    await DB.prepare("SELECT value FROM settings WHERE user_id = 0 AND key = ?")
      .bind(failedSignInKey(hour))
      .first("value"),
  );
  if (count >= FAILED_SIGNINS_AT)
    await alert(
      DB,
      "failed_signins",
      now,
      notify,
      "Off Roast has many failed sign-ins",
      `${count} sign-ins failed in one hour.\n\n${LOGS}`,
    );
  await pruneFailedSignIns(DB, hour);
}

async function checkSignUps({ DB }: AlertEnv, now: number, notify: Notify) {
  const count = await DB.prepare("SELECT count(*) AS n FROM users WHERE id > 0 AND created_at > ?")
    .bind(new Date(now - DAY).toISOString())
    .first<number>("n");
  if (count! >= SIGNUPS_AT)
    await alert(
      DB,
      "signups",
      now,
      notify,
      "Off Roast has many new sign-ups",
      `${count} accounts were created in the last 24 hours.\n\n${LOGS}`,
    );
}

async function checkEmailUse({ DB }: AlertEnv, now: number, notify: Notify) {
  const row = await DB.prepare(
    `SELECT json_extract(value, '$.sent') AS sent, json_extract(value, '$.quota') AS quota
       FROM settings WHERE user_id = 0 AND key = 'email_quota' AND json_extract(value, '$.resets_at') > ?`,
  )
    .bind(new Date(now).toISOString())
    .first<{ sent: number; quota: number }>();
  if (row && row.sent >= row.quota * EMAIL_SHARE_AT)
    await alert(
      DB,
      "email_use",
      now,
      notify,
      "Off Roast is sending a lot of email",
      `${row.sent} of the ${row.quota} emails in the current quota window have been sent.\n\n${LOGS}`,
    );
}

/** Counts only, never who. One check failing doesn't stop the others. */
export async function watchActivity(env: AlertEnv, now: number, notify: Notify) {
  const results = await Promise.allSettled(
    [checkDump, checkFailedSignIns, checkSignUps, checkEmailUse].map((check) => check(env, now, notify)),
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}
