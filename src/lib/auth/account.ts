import { conflict, DbError } from "../db/errors";
import { ISSUES } from "../feedback";
import { randomToken, sha256 } from "./crypto";
import { MAX_CODE_ATTEMPTS, newCode, normalizeCode, sendMail, withinAddressLimit, type MailEnv } from "./email-link";
import { recordEvent, type SecurityEvent } from "./events";
import { endOtherSessions, sessionLastUsed, type Session, type SessionKind } from "./sessions";
import { DAY, iso, MINUTE } from "./time";
import { findUserByEmail, isEmail, normalizeEmail, SYSTEM_ID, validTimeZone } from "./users";

const CODE_TTL = 10 * MINUTE;
export const GRACE_DAYS = 7;

export interface Device {
  id: string;
  kind: SessionKind;
  label: string | null;
  lastUsedAt: string;
  current: boolean;
}

export interface Activity {
  kind: SecurityEvent;
  label: string | null;
  at: string;
}

export async function accountOverview(db: D1Database, session: Session, now = Date.now()) {
  const [user, sessions, events] = await db.batch([
    db.prepare("SELECT email, time_zone FROM users WHERE id = ?").bind(session.userId),
    db.prepare("SELECT id_hash, kind, label, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY expires_at DESC").bind(session.userId, iso(now)),
    db.prepare("SELECT kind, label, created_at FROM security_events WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 20").bind(session.userId),
  ]);
  const { email, time_zone } = user.results[0] as { email: string; time_zone: string };
  const devices = (sessions.results as { id_hash: string; kind: SessionKind; label: string | null; expires_at: string }[]).map(
    (s): Device => ({ id: s.id_hash, kind: s.kind, label: s.label, lastUsedAt: sessionLastUsed(s.kind, s.expires_at), current: s.id_hash === session.idHash }),
  );
  return {
    email,
    timeZone: time_zone,
    devices: devices.sort((a, b) => Number(b.current) - Number(a.current)),
    activity: (events.results as { kind: SecurityEvent; label: string | null; created_at: string }[]).map((e): Activity => ({ kind: e.kind, label: e.label, at: e.created_at })),
  };
}

const emailOf = (db: D1Database, userId: number) => db.prepare("SELECT email FROM users WHERE id = ?").bind(userId).first<string>("email");

const NOTICES = {
  passkey_added: ["A passkey was added to your Off Roast account", "A new passkey can now sign in to your account."],
  passkey_removed: ["A passkey was removed from your Off Roast account", "A passkey was removed, and your other devices were signed out."],
} as const;

/** Tells the owner of an account about a change to it. Run it after responding. */
export async function notifyPasskeyChange(env: MailEnv, userId: number, kind: keyof typeof NOTICES) {
  const email = await emailOf(env.DB, userId);
  if (email) await notify(env, email, NOTICES[kind][0], [NOTICES[kind][1]]);
}

const NOT_YOU = "If this wasn't you, sign in, remove any passkeys you don't recognize and sign out your other devices.";
// The old address can no longer get a sign-in link.
const NOT_YOU_OLD_ADDRESS = `If this wasn't you, sign in with a passkey and change the email back. If you don't have one, ask for help at ${ISSUES}. Issues are public, so leave out your email address.`;

async function notify(env: MailEnv, to: string, subject: string, lines: string[], footer = NOT_YOU) {
  try {
    await sendMail(env, to, subject, lines, [footer]);
  } catch (err) {
    console.error("Account notice failed", (err as { code?: string })?.code);
  }
}

export async function setTimeZone(db: D1Database, userId: number, timeZone: string) {
  const zone = validTimeZone(timeZone);
  if (!zone) throw new DbError("BAD_REQUEST", "Pick a time zone from the list.");
  await db.prepare("UPDATE users SET time_zone = ? WHERE id = ?").bind(zone, userId).run();
  return zone;
}

/**
 * Saves a code for the new address and returns the step that emails it, to run after responding. An address
 * that already has an account gets nothing, and neither the answer nor its timing gives that away.
 */
export async function requestEmailChange(env: MailEnv, session: Session, input: string, now = Date.now()) {
  const email = normalizeEmail(input);
  if (!isEmail(email)) throw new DbError("BAD_REQUEST", "Enter a full email address.");
  if (email === (await emailOf(env.DB, session.userId))) throw conflict("That's already your email.");
  const limit = withinAddressLimit(email, now);
  const code = newCode();
  const saved = await env.DB
    .prepare(
      `INSERT INTO login_tokens (token_hash, email, purpose, user_id, created_at, expires_at, browser_hash, code_hash, code_expires_at)
       SELECT ?, ?, 'change_email', ?, ?, ?, ?, ?, ? WHERE ${limit.sql}
          AND (SELECT count(*) FROM login_tokens WHERE user_id = ? AND created_at > ?) < 10`,
    )
    .bind(await sha256(randomToken()), email, session.userId, iso(now), iso(now + CODE_TTL), session.idHash, await sha256(code), iso(now + CODE_TTL), ...limit.binds, session.userId, iso(now - DAY))
    .run();
  if (saved.meta.changes === 0) throw new DbError("TOO_MANY_REQUESTS", "Too many codes sent. Try again later.");
  return async () => {
    try {
      if (await findUserByEmail(env.DB, email)) return;
      await sendMail(env, email, `Off Roast code: ${code}`, [`Type this code in Off Roast to use this address for your account: ${code}`, "", "It works once and expires in 10 minutes."]);
    } catch (err) {
      console.error("Email change code failed", (err as { code?: string })?.code);
    }
  };
}

/** Moves the account to the new address and signs out every other device. */
export async function confirmEmailChange(env: MailEnv, session: Session, input: string, now = Date.now()) {
  const db = env.DB;
  const row = await db
    .prepare(
      `UPDATE login_tokens SET code_attempts = code_attempts + 1
        WHERE token_hash = (
          SELECT token_hash FROM login_tokens
           WHERE purpose = 'change_email' AND user_id = ? AND browser_hash = ? AND used_at IS NULL AND code_expires_at > ?
           ORDER BY created_at DESC LIMIT 1)
          AND code_attempts < ?
        RETURNING token_hash, code_hash, email`,
    )
    .bind(session.userId, session.idHash, iso(now), MAX_CODE_ATTEMPTS)
    .first<{ token_hash: string; code_hash: string; email: string }>();
  const expired = () => new DbError("BAD_REQUEST", "That code expired or had too many tries. Ask for a new one.");
  if (!row) throw expired();
  if ((await sha256(normalizeCode(input))) !== row.code_hash) throw new DbError("BAD_REQUEST", "That code didn't match. Check it and try again.");
  const old = await emailOf(db, session.userId);
  const used = await db.prepare("UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").bind(iso(now), row.token_hash).run();
  if (used.meta.changes === 0) throw expired();
  const moved = await db
    .prepare("UPDATE users SET email = ?1, verified_at = ?2 WHERE id = ?3 AND NOT EXISTS (SELECT 1 FROM users WHERE email = ?1 AND id != ?3)")
    .bind(row.email, iso(now), session.userId)
    .run();
  if (moved.meta.changes === 0) throw expired();
  await endOtherSessions(db, session.userId, session.idHash);
  await recordEvent(db, session.userId, "email_changed", null, now);
  const subject = "Your Off Roast email changed";
  return {
    email: row.email,
    notices: () => Promise.all([notify(env, old!, subject, [`Your account now uses a different address, and your other devices were signed out.`], NOT_YOU_OLD_ADDRESS), notify(env, row.email, subject, ["Your account now uses this address."])]),
  };
}

/** Signs out everywhere and hides the account. Signing in again within the grace period can undo it. */
export async function scheduleDeletion(env: MailEnv, session: Session, typedEmail: string, now = Date.now()) {
  const db = env.DB;
  const email = await emailOf(db, session.userId);
  if (normalizeEmail(typedEmail) !== email?.toLowerCase()) throw new DbError("BAD_REQUEST", "That doesn't match your account's email.");
  const at = iso(now + GRACE_DAYS * DAY);
  await db.batch([
    db.prepare("UPDATE users SET deleting_at = ? WHERE id = ? AND deleting_at IS NULL").bind(at, session.userId),
    db.prepare("DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ?)").bind(session.userId),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(session.userId),
  ]);
  await recordEvent(db, session.userId, "deletion_started", null, now);
  return {
    deletingAt: at,
    notice: () => notify(env, email, "Your Off Roast account will be deleted", [`Your account and everything in it will be deleted in ${GRACE_DAYS} days.`, "", "To keep it, sign in before then and choose Keep my account."]),
  };
}

/** False once the grace period is over, since the purge may already be running. */
export async function keepAccount(db: D1Database, userId: number, now = Date.now()): Promise<boolean> {
  const kept = await db.prepare("UPDATE users SET deleting_at = NULL WHERE id = ? AND deleting_at > ?").bind(userId, iso(now)).run();
  if (kept.meta.changes === 0) return false;
  await recordEvent(db, userId, "deletion_canceled", null, now);
  return true;
}

// Children first, then the tables they point at.
const OWNED = ["deleted_bags", "notifications_sent", "bag_tags", "freezes", "bags", "orders", "subscriptions", "sellers", "tags", "roasters", "origins", "settings", "tombstones"];

/** Permanently deletes accounts whose grace period is over: photos first, so a failure can be retried. */
export async function purgeAccounts(db: D1Database, bucket: R2Bucket, now = Date.now()) {
  const { results } = await db.prepare("SELECT id, email FROM users WHERE id > ? AND deleting_at <= ?").bind(SYSTEM_ID, iso(now)).all<{ id: number; email: string }>();
  for (const { id, email } of results) {
    const { results: photos } = await db
      .prepare("SELECT image_key FROM bags WHERE user_id = ?1 AND image_key IS NOT NULL UNION SELECT image_key FROM deleted_bags WHERE user_id = ?1 AND image_key IS NOT NULL")
      .bind(id)
      .all<{ image_key: string }>();
    const keys = new Set(photos.map((p) => p.image_key));
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix: `users/${id}/`, cursor });
      for (const object of page.objects) keys.add(object.key);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    const all = [...keys];
    for (let i = 0; i < all.length; i += 1000) await bucket.delete(all.slice(i, i + 1000));
    await db.batch([
      db.prepare("DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ?)").bind(id),
      ...OWNED.map((table) => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(id)),
      db.prepare("DELETE FROM login_tokens WHERE email = ? OR user_id = ?").bind(email, id),
      // Passkeys, sessions, challenges and activity go with the user.
      db.prepare("DELETE FROM users WHERE id = ?").bind(id),
    ]);
  }
  return results.length;
}
