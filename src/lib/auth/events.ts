import { errorFields, log } from "../log";
import { DAY, iso } from "./time";

const KEEP = 90 * DAY;

export type SecurityEvent =
  | "signin_passkey"
  | "signin_email"
  | "passkey_added"
  | "passkey_removed"
  | "email_changed"
  | "deletion_started"
  | "deletion_canceled";

/**
 * `label` is a passkey or device name, never an IP address. Failures are only logged, since the sign-in
 * or change being recorded has already happened.
 */
export async function recordEvent(
  db: D1Database,
  userId: number,
  kind: SecurityEvent,
  label: string | null = null,
  now = Date.now(),
) {
  try {
    await db
      .prepare("INSERT INTO security_events (user_id, kind, label, created_at) VALUES (?, ?, ?, ?)")
      .bind(userId, kind, label, iso(now))
      .run();
  } catch (err) {
    log.error("auth.security_event_failed", { kind, ...errorFields(err) });
  }
}

export async function pruneEvents(db: D1Database, now = Date.now()) {
  await db
    .prepare("DELETE FROM security_events WHERE created_at < ?")
    .bind(iso(now - KEEP))
    .run();
}
