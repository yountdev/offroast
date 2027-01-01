import { pruneFailedSignIns, worstFailedSignInHour } from "../../src/lib/auth/failed-signins";
import { dumpKeys } from "./dump";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A little under a day, so a daily reminder doesn't slip an hour each time. */
const COOLDOWN = 23 * HOUR;

/** Wrong codes and refused passkeys in one clock hour. */
export const FAILED_SIGNINS_AT = 3;
/** This many is worth hearing about at once, unless the last alert already reported as many. */
export const FAILED_SIGNINS_SURGE_AT = 30;
/** Share of Cloudflare's current sending quota. Sign-ups pause at 75%. */
export const EMAIL_SHARE_AT = 0.5;
/** UTC. The dump starts at 07:30 and its retries can take most of an hour. */
const DUMP_DUE_HOUR = 9;

type Notify = (subject: string, text: string) => Promise<unknown>;
interface AlertEnv {
  DB: D1Database;
  DUMPS: R2Bucket;
}

const saved = (db: D1Database, kind: string) =>
  db
    .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = ?")
    .bind(`alert_sent:${kind}`)
    .first<string>("value");

/** Saved last, so a failed email is sent again an hour later. */
async function send(db: D1Database, kind: string, value: string, notify: Notify, subject: string, text: string) {
  await notify(subject, text);
  await db
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(`alert_sent:${kind}`, value)
    .run();
}

/** At most once a day per kind, except for the first `count` to reach `surgeAt`. False when it's held back. */
async function alert(
  db: D1Database,
  kind: string,
  now: number,
  notify: Notify,
  subject: string,
  text: string,
  { count, surgeAt }: { count: number; surgeAt: number } = { count: 0, surgeAt: Number.POSITIVE_INFINITY },
) {
  const [sent, reported] = (await saved(db, kind))?.split("|") ?? [];
  const surge = count >= surgeAt && Number(reported) < surgeAt;
  if (sent && now - Date.parse(sent) < COOLDOWN && !surge) return false;
  await send(db, kind, `${new Date(now).toISOString()}|${count}`, notify, subject, text);
  return true;
}

const LOGS = "Check the offroast Worker's logs in Cloudflare.";

async function checkDump(env: AlertEnv, now: number, notify: Notify) {
  const due = new Date(now).getUTCHours() >= DUMP_DUE_HOUR ? now : now - DAY;
  const key = dumpKeys(new Date(due))[0]!;
  // Once per missing dump, so one night can't hold back the next one's alert.
  if ((await env.DUMPS.head(key)) || (await saved(env.DB, "missing_dump")) === key) return;
  await send(
    env.DB,
    "missing_dump",
    key,
    notify,
    "Off Roast is missing a nightly backup",
    `There is no database dump at ${key}.\n\nCheck the offroast-backup Worker's logs and cron triggers in Cloudflare.`,
  );
}

async function checkFailedSignIns({ DB }: AlertEnv, now: number, notify: Notify) {
  const worst = await worstFailedSignInHour(DB, now);
  // Hours are kept until they're reported, so neither a failed email nor an earlier alert can hide a bigger one.
  if (
    worst &&
    worst.count >= FAILED_SIGNINS_AT &&
    !(await alert(
      DB,
      "failed_signins",
      now,
      notify,
      "Off Roast has many failed sign-ins",
      `${worst.count} sign-ins failed in the hour from ${worst.hour}:00 UTC.\n\n${LOGS}`,
      { count: worst.count, surgeAt: FAILED_SIGNINS_SURGE_AT },
    ))
  )
    return;
  await pruneFailedSignIns(DB, now);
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
    [checkDump, checkFailedSignIns, checkEmailUse].map((check) => check(env, now, notify)),
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}
