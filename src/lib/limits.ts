import { SYSTEM_ID } from "./auth/users";
import { DbError } from "./db/errors";

export const LIMITS = {
  writesPerHour: 500,
  scrapesPerHour: 60,
  emailsPerHour: 200,
  imageBytes: 30 * 1024 * 1024,
};

const hour = (now: number) => new Date(now).toISOString().slice(0, 13);

const countUse = (db: D1Database, kind: "write" | "scrape" | "email", userId: number, now: number) =>
  db.prepare("INSERT INTO usage_counters (key, value) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET value = value + 1 RETURNING value").bind(`${kind}:${userId}:${hour(now)}`);

const tooMany = () => new DbError("TOO_MANY_REQUESTS", "That's a lot of changes at once. Try again in an hour.");

const serviceMode = (db: D1Database) => db.prepare("SELECT value FROM settings WHERE user_id = ? AND key = 'service_mode'").bind(SYSTEM_ID);

/** True while an operator has paused all changes, for example during a restore. */
export const isReadOnly = async (db: D1Database) => (await serviceMode(db).first("value")) === "read_only";

/** Runs before anything that changes data. */
export async function beforeWrite(db: D1Database, userId: number, now = Date.now()) {
  const [mode, uses] = await db.batch<{ value: string | number }>([
    serviceMode(db),
    countUse(db, "write", userId, now),
  ]);
  if (mode.results[0]?.value === "read_only") {
    throw new DbError("SERVICE_UNAVAILABLE", "Off Roast is read-only for a little while. Your data is safe.");
  }
  if (Number(uses.results[0].value) > LIMITS.writesPerHour) throw tooMany();
}

/** Runs before the Worker fetches a page or photo for someone. */
export async function beforeScrape(db: D1Database, userId: number, now = Date.now()) {
  const uses = await countUse(db, "scrape", userId, now).first<{ value: number }>();
  if (uses!.value > LIMITS.scrapesPerHour) throw tooMany();
}

export async function beforeEmail(db: D1Database, now = Date.now()) {
  const uses = await countUse(db, "email", SYSTEM_ID, now).first<{ value: number }>();
  if (uses!.value > LIMITS.emailsPerHour) throw new Error("Hourly email limit reached");
}

export const pruneCounters = (db: D1Database, now = Date.now()) =>
  db.prepare("DELETE FROM usage_counters WHERE substr(key, -13) < ?").bind(hour(now - 2 * 3_600_000)).run();
