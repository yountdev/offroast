import { signupMode, SYSTEM_ID } from "./auth/users";
import { DbError } from "./db/errors";
import { markRefused, signupPause } from "./email-quota";

export const LIMITS = {
  writesPerHour: 500,
  scrapesPerHour: 60,
  emailsPerHour: 200,
  noticesPerDay: 10,
  imageBytes: 30 * 1024 * 1024,
};

const hour = (now: number) => new Date(now).toISOString().slice(0, 13);

const countUse = (db: D1Database, kind: "write" | "scrape", userId: number, now: number) =>
  db
    .prepare(
      "INSERT INTO usage_counters (key, value) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET value = value + 1 RETURNING value",
    )
    .bind(`${kind}:${userId}:${hour(now)}`);

const tooMany = () => new DbError("TOO_MANY_REQUESTS", "That's a lot of changes at once. Try again in an hour.");

export const serviceModeQuery = (db: D1Database) =>
  db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'service_mode'").bind(SYSTEM_ID);

/** @internal True while an operator has paused all changes, for example during a restore. */
export const isReadOnly = async (db: D1Database) => (await serviceModeQuery(db).first("value")) === "read_only";

export type WritePreflightResult = Pick<D1Result<{ value: string | number }>, "results">;

/** Statements for checking service mode and incrementing the hourly write counter in a D1 batch. */
export const beforeWriteStatements = (
  db: D1Database,
  userId: number,
  now = Date.now(),
): [D1PreparedStatement, D1PreparedStatement] => [serviceModeQuery(db), countUse(db, "write", userId, now)];

/** Validates the pair of batch results returned for `beforeWriteStatements`. */
export function checkBeforeWrite(mode: WritePreflightResult, uses: WritePreflightResult) {
  if (mode.results[0]?.value === "read_only") {
    throw new DbError("SERVICE_UNAVAILABLE", "Off Roast is read-only for a little while. Your data is safe.");
  }
  if (Number(uses.results[0].value) > LIMITS.writesPerHour) throw tooMany();
}

/** Runs before anything that changes data. */
export async function beforeWrite(db: D1Database, userId: number, now = Date.now()) {
  const [mode, uses] = await db.batch<{ value: string | number }>(beforeWriteStatements(db, userId, now));
  checkBeforeWrite(mode, uses);
}

/** Runs before the Worker fetches a page or photo for someone. */
export async function beforeScrape(db: D1Database, userId: number, now = Date.now()) {
  const uses = await countUse(db, "scrape", userId, now).first<{ value: number }>();
  if (uses!.value > LIMITS.scrapesPerHour) throw tooMany();
}

/** A refused email isn't counted, so asking again and again can't use up what's left for others. */
export async function beforeEmail(db: D1Database, share: number | null, now = Date.now()) {
  const counted = await db
    .prepare(
      "INSERT INTO usage_counters (key, value) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET value = value + 1 WHERE value < ? RETURNING value",
    )
    .bind(`email:${SYSTEM_ID}:${hour(now)}`, Math.floor(LIMITS.emailsPerHour * (share ?? 1)))
    .first();
  if (!counted) throw new Error("Hourly email limit reached");
}

/** Counts a notice to an account and returns how many it's had today. */
export async function beforeNotice(db: D1Database, userId: number, now = Date.now()) {
  // Hour 24 sorts after the rest of the day, so pruneCounters keeps it until the day is over.
  const uses = await db
    .prepare(
      "INSERT INTO usage_counters (key, value) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET value = value + 1 RETURNING value",
    )
    .bind(`notice:${userId}:${new Date(now).toISOString().slice(0, 10)}T24`)
    .first<number>("value");
  if (uses! > LIMITS.noticesPerDay) throw new Error("Daily notice limit reached");
  return uses!;
}

const EMAIL_PAUSE = 30 * 60_000;

/** Remembers that Cloudflare's daily email quota ran out, so people hear about it instead of waiting for an email. */
export async function pauseEmail(db: D1Database, now = Date.now()) {
  const retry = new Date(now + EMAIL_PAUSE).toISOString();
  const resets = await markRefused(db, now);
  await db
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (?, 'email_paused_until', ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(SYSTEM_ID, resets && resets < retry ? resets : retry)
    .run();
}

/** Only while there are sign-ups to pause. */
export const openSignupPause = async (db: D1Database, now = Date.now()) =>
  (await signupMode(db)) === "closed" ? null : signupPause(db, now);

/** For apps. The web shows SignupPaused.svelte instead. */
export const AT_CAPACITY =
  "Off Roast is at capacity for new accounts right now. Try again later. If you already have an account, sign in instead.";

/** The answer is the same for every address, so it doesn't reveal who has an account. */
export async function whenEmailWorks(db: D1Database, now = Date.now()) {
  const until = await db
    .prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'email_paused_until'")
    .bind(SYSTEM_ID)
    .first<string>("value");
  if (until && until > new Date(now).toISOString()) {
    throw new DbError(
      "SERVICE_UNAVAILABLE",
      "Off Roast has sent all the emails it can for now. Try again in a few hours. If you have a passkey, you can sign in with that.",
    );
  }
}

export const pruneCounters = (db: D1Database, now = Date.now()) =>
  db
    .prepare("DELETE FROM usage_counters WHERE substr(key, -13) < ?")
    .bind(hour(now - 2 * 3_600_000))
    .run();
