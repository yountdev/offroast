import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { formatDeletionDate } from "../account-deleted";
import { runWithConcurrency } from "../concurrency";
import { conflict, DbError } from "../db/errors";
import type { Message } from "../email/layout";
import {
  deletionEmail,
  emailChangedEmail,
  newAddressCodeEmail,
  oldAddressEmail,
  passkeyAddedEmail,
  passkeyRemovedEmail,
} from "../email/messages";
import { OPEN_SHARE, signupPause } from "../email-quota";
import { beforeNotice } from "../limits";
import { errorFields, log } from "../log";
import { siteOrigin, type RelyingParty } from "./config";
import { randomToken, sha256 } from "./crypto";
import { MAX_CODE_ATTEMPTS, newCode, normalizeCode, sendMail, withinAddressLimit, type MailEnv } from "./email-link";
import { recordEvent, type SecurityEvent } from "./events";
import { isNewAccount, mailShare, type MailAccount } from "./mail-share";
import { registerPasskey, type PasskeySummary } from "./passkeys";
import { OWNED, PURGED_DAYS, PURGED_PREFIX, purgedKey } from "./purged";
import { sessionLastUsed, type Session, type SessionKind } from "./sessions";
import { DAY, iso, MINUTE } from "./time";
import {
  findUserByEmail,
  isEmail,
  normalizeEmail,
  OWNER_ID,
  recordLastUserIdStatement,
  SYSTEM_ID,
  validTimeZone,
} from "./users";

const CODE_TTL = 10 * MINUTE;
/** Codes for a new address can go to anyone, so an account only gets a few a day. */
const NEW_ADDRESS_CODES = 5;
const NEW_ADDRESS_CODES_NEW_ACCOUNT = 3;
export const GRACE_DAYS = 7;
export const PASSKEY_SAVE_ERROR = "That passkey couldn't be saved. Try again.";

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

export async function accountEmail(db: D1Database, userId: number): Promise<string> {
  const email = await db.prepare("SELECT email FROM users WHERE id = ?").bind(userId).first<string>("email");
  if (!email) throw new Error("No such user");
  return email;
}

export async function accountOverview(
  db: D1Database,
  session: Session,
  now = Date.now(),
  options: { includeHasOrders?: boolean } = {},
) {
  const includeHasOrders = options.includeHasOrders ?? true;
  const statements = [
    db.prepare("SELECT email, time_zone FROM users WHERE id = ?").bind(session.userId),
    db
      .prepare(
        "SELECT id_hash, kind, label, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY expires_at DESC",
      )
      .bind(session.userId, iso(now)),
    db
      .prepare(
        "SELECT kind, label, created_at FROM security_events WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 20",
      )
      .bind(session.userId),
  ];
  if (includeHasOrders) {
    statements.push(
      db.prepare("SELECT EXISTS(SELECT 1 FROM orders WHERE user_id = ?) AS has_orders").bind(session.userId),
    );
  }
  const [user, sessions, events, orders] = await db.batch(statements);
  const { email, time_zone } = user.results[0] as { email: string; time_zone: string };
  const hasOrders = Boolean((orders?.results[0] as { has_orders?: number } | undefined)?.has_orders);
  const devices = (
    sessions.results as { id_hash: string; kind: SessionKind; label: string | null; expires_at: string }[]
  ).map(
    (s): Device => ({
      id: s.id_hash,
      kind: s.kind,
      label: s.label,
      lastUsedAt: sessionLastUsed(s.kind, s.expires_at),
      current: s.id_hash === session.idHash,
    }),
  );
  return {
    email,
    timeZone: time_zone,
    hasOrders,
    devices: devices.sort((a, b) => Number(b.current) - Number(a.current)),
    activity: (events.results as { kind: SecurityEvent; label: string | null; created_at: string }[]).map(
      (e): Activity => ({ kind: e.kind, label: e.label, at: e.created_at }),
    ),
  };
}

const accountOf = (db: D1Database, userId: number) =>
  db
    .prepare("SELECT id, email, created_at FROM users WHERE id = ?")
    .bind(userId)
    .first<MailAccount & { email: string }>();

const NOTICES = { passkey_added: passkeyAddedEmail, passkey_removed: passkeyRemovedEmail };

/** Tells the owner of an account about a change to it. Run it after responding. */
export async function notifyPasskeyChange(env: MailEnv, userId: number, kind: keyof typeof NOTICES) {
  try {
    const account = await accountOf(env.DB, userId);
    if (account)
      await notify(env, account.email, NOTICES[kind](siteOrigin(env)), () => dailyShare(env, account, "passkey"));
  } catch (err) {
    log.error("account.notice_failed", errorFields(err));
  }
}

/** Verifies and saves a new passkey, records the audit event, and returns the owner notice to run after responding. */
export async function addPasskey(
  env: MailEnv,
  rp: RelyingParty,
  response: RegistrationResponseJSON,
  name: string,
  userId: number,
  now = Date.now(),
): Promise<{ passkey: PasskeySummary; notice: () => Promise<void> } | null> {
  const passkey = await registerPasskey(env.DB, rp, response, name, userId, now);
  if (!passkey) return null;
  await recordEvent(env.DB, userId, "passkey_added", name, now);
  return {
    passkey,
    notice: () => notifyPasskeyChange(env, userId, "passkey_added"),
  };
}

/** Each kind has its own count, so repeating a harmless change can't hide a serious one. */
async function dailyShare(env: MailEnv, account: MailAccount, kind: "passkey" | "deletion") {
  const now = Date.now();
  const today = await beforeNotice(env.DB, kind, account.id, now);
  // New accounts can't use the reserve for passkey notices, since anyone can make many of them.
  if (kind === "passkey" && isNewAccount(account, now)) return OPEN_SHARE;
  return mailShare(account, today, now);
}

async function notify(env: MailEnv, to: string, message: Message, share: () => Promise<number | null>) {
  try {
    await sendMail(env, to, message, await share());
  } catch (err) {
    // Centralized logger redaction masks any email addresses in Cloudflare's own errors.
    log.error("account.notice_failed", errorFields(err));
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
  const account = (await accountOf(env.DB, session.userId))!;
  if (email === account.email) throw conflict("That's already your email.");
  const share = account.id === OWNER_ID ? null : OPEN_SHARE;
  if (share && (await signupPause(env.DB, now)))
    throw new DbError(
      "SERVICE_UNAVAILABLE",
      "Off Roast can't email new addresses right now. Try again in a few hours.",
    );
  const limit = withinAddressLimit(email, now);
  const code = newCode();
  const saved = await env.DB.prepare(
    `INSERT INTO login_tokens (token_hash, email, purpose, user_id, created_at, expires_at, browser_hash, code_hash, code_expires_at)
       SELECT ?, ?, 'change_email', ?, ?, ?, ?, ?, ? WHERE ${limit.sql}
          AND (SELECT count(*) FROM login_tokens WHERE user_id = ? AND created_at > ?) < ?`,
  )
    .bind(
      await sha256(randomToken()),
      email,
      session.userId,
      iso(now),
      iso(now + CODE_TTL),
      session.idHash,
      await sha256(code),
      iso(now + CODE_TTL),
      ...limit.binds,
      session.userId,
      iso(now - DAY),
      isNewAccount(account, now) ? NEW_ADDRESS_CODES_NEW_ACCOUNT : NEW_ADDRESS_CODES,
    )
    .run();
  if (saved.meta.changes === 0) throw new DbError("TOO_MANY_REQUESTS", "Too many codes sent. Try again later.");
  return async () => {
    try {
      if (await findUserByEmail(env.DB, email)) return;
      await sendMail(env, email, newAddressCodeEmail(email, code), share, now);
    } catch (err) {
      log.error("account.email_change_code_failed", errorFields(err));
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
  if ((await sha256(normalizeCode(input))) !== row.code_hash)
    throw new DbError("BAD_REQUEST", "That code didn't match. Check it and try again.");
  const account = (await accountOf(db, session.userId))!;
  const changedAt = iso(now);
  const [moved, , , used] = await db.batch([
    db
      .prepare(
        `UPDATE users SET email = ?1, verified_at = ?2
          WHERE id = ?3
            AND EXISTS (SELECT 1 FROM login_tokens WHERE token_hash = ?4 AND used_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM users WHERE email = ?1 AND id != ?3)`,
      )
      .bind(row.email, changedAt, session.userId, row.token_hash),
    db
      .prepare(
        `DELETE FROM devices
          WHERE session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ?1 AND id_hash != ?2)
            AND EXISTS (SELECT 1 FROM login_tokens WHERE token_hash = ?3 AND used_at IS NULL)
            AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND email = ?4)`,
      )
      .bind(session.userId, session.idHash, row.token_hash, row.email),
    db
      .prepare(
        `DELETE FROM sessions
          WHERE user_id = ?1 AND id_hash != ?2
            AND EXISTS (SELECT 1 FROM login_tokens WHERE token_hash = ?3 AND used_at IS NULL)
            AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND email = ?4)`,
      )
      .bind(session.userId, session.idHash, row.token_hash, row.email),
    db
      .prepare("UPDATE login_tokens SET used_at = ?1 WHERE token_hash = ?2 AND used_at IS NULL")
      .bind(changedAt, row.token_hash),
  ]);
  if (moved.meta.changes === 0 || used.meta.changes === 0) throw expired();
  await recordEvent(db, session.userId, "email_changed", null, now);
  return {
    email: row.email,
    notices: () =>
      Promise.all([
        notify(env, account.email, oldAddressEmail(siteOrigin(env)), async () =>
          account.id === OWNER_ID || (await beforeNotice(db, "old_address", account.id)) === 1 ? null : OPEN_SHARE,
        ),
        notify(env, row.email, emailChangedEmail(siteOrigin(env)), async () =>
          account.id === OWNER_ID ? null : OPEN_SHARE,
        ),
      ]),
  };
}

/** Signs out everywhere and hides the account. Signing in again within the grace period can undo it. */
export async function scheduleDeletion(env: MailEnv, session: Session, typedEmail: string, now = Date.now()) {
  const db = env.DB;
  const account = await accountOf(db, session.userId);
  if (!account || normalizeEmail(typedEmail) !== account.email.toLowerCase())
    throw new DbError("BAD_REQUEST", "That doesn't match your account's email.");
  const at = iso(now + GRACE_DAYS * DAY);
  await db.batch([
    db.prepare("UPDATE users SET deleting_at = ? WHERE id = ? AND deleting_at IS NULL").bind(at, session.userId),
    db
      .prepare("DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ?)")
      .bind(session.userId),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(session.userId),
  ]);
  await recordEvent(db, session.userId, "deletion_started", null, now);
  const timeZone = validTimeZone(session.timeZone) ?? "UTC";
  const deletionDate = formatDeletionDate(at, "en-US", timeZone);
  return {
    timeZone,
    deletingAt: at,
    notice: () =>
      notify(env, account.email, deletionEmail(siteOrigin(env), deletionDate), () =>
        dailyShare(env, account, "deletion"),
      ),
  };
}

/** False once the grace period is over, since the purge may already be running. */
export async function keepAccount(db: D1Database, userId: number, now = Date.now()): Promise<boolean> {
  const kept = await db
    .prepare("UPDATE users SET deleting_at = NULL WHERE id = ? AND deleting_at > ?")
    .bind(userId, iso(now))
    .run();
  if (kept.meta.changes === 0) return false;
  await recordEvent(db, userId, "deletion_canceled", null, now);
  return true;
}

export interface PurgeAccountsOptions {
  /** Max accounts purged concurrently. Defaults to 4. */
  concurrency?: number;
}

const DEFAULT_PURGE_CONCURRENCY = 4;

/**
 * Permanently deletes accounts whose grace period is over. Each one goes on the purge list first, so a restored
 * backup can't bring it back. If any step fails, the account keeps its deletion date and the next run tries again.
 */
export async function purgeAccounts(
  db: D1Database,
  bucket: R2Bucket,
  now = Date.now(),
  options: PurgeAccountsOptions = {},
) {
  const { results } = await db
    .prepare("SELECT id, email, webauthn_user_id FROM users WHERE id > ? AND deleting_at <= ?")
    .bind(SYSTEM_ID, iso(now))
    .all<{ id: number; email: string; webauthn_user_id: ArrayBuffer }>();
  const concurrency = options.concurrency ?? DEFAULT_PURGE_CONCURRENCY;
  let failed = 0;
  await runWithConcurrency(results, concurrency, async (user) => {
    try {
      await bucket.put(await purgedKey(user.webauthn_user_id), iso(now).slice(0, 10), {
        httpMetadata: { contentType: "text/plain" },
      });
      await purgeAccount(db, bucket, user.id, user.email);
    } catch (err) {
      failed += 1;
      const userHash = (await sha256(String(user.id))).slice(0, 12);
      log.error("account.purge_failed", { userHash, ...errorFields(err) });
    }
  });
  if (failed) throw new Error(`${failed} of ${results.length} accounts could not be purged`);
  return results.length;
}

/** Photos first, since the rows are what a retry finds them by. */
async function purgeAccount(db: D1Database, bucket: R2Bucket, id: number, email: string) {
  const [{ results: photos }, listedKeys] = await Promise.all([
    db
      .prepare(
        "SELECT image_key FROM bags WHERE user_id = ?1 AND image_key IS NOT NULL UNION SELECT image_key FROM deleted_bags WHERE user_id = ?1 AND image_key IS NOT NULL",
      )
      .bind(id)
      .all<{ image_key: string }>(),
    collectKeys(bucket, `users/${id}/`),
  ]);
  const keys = new Set(photos.map((p) => p.image_key));
  for (const key of listedKeys) keys.add(key);
  await deleteAll(bucket, [...keys]);
  await db.batch([
    db.prepare("DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ?)").bind(id),
    ...OWNED.map((table) => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(id)),
    db.prepare("DELETE FROM login_tokens WHERE email = ?").bind(email),
    db.prepare("DELETE FROM login_tokens WHERE user_id = ?").bind(id),
    recordLastUserIdStatement(db),
    // Passkeys, sessions, challenges and activity go with the user.
    db.prepare("DELETE FROM users WHERE id = ?").bind(id),
  ]);
}

async function collectKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  for await (const object of listAll(bucket, prefix)) keys.push(object.key);
  return keys;
}

/** Forgets purged accounts once every backup that could hold them has expired. */
export async function prunePurgeList(bucket: R2Bucket, now = Date.now()) {
  const old: string[] = [];
  for await (const object of listAll(bucket, PURGED_PREFIX))
    if (object.uploaded.getTime() < now - PURGED_DAYS * DAY) old.push(object.key);
  await deleteAll(bucket, old);
  return old.length;
}

async function* listAll(bucket: R2Bucket, prefix: string) {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    yield* page.objects;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

async function deleteAll(bucket: R2Bucket, keys: string[]) {
  for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
}
