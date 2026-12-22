import { DAY, iso } from "./time";

const KEEP = 90 * DAY;

export type SecurityEvent = "signin_passkey" | "signin_email" | "passkey_added" | "passkey_removed";

/** `label` is a passkey or device name, never an IP address. */
export async function recordEvent(db: D1Database, userId: number, kind: SecurityEvent, label: string | null = null, now = Date.now()) {
  await db.prepare("INSERT INTO security_events (user_id, kind, label, created_at) VALUES (?, ?, ?, ?)").bind(userId, kind, label, iso(now)).run();
}

export async function pruneEvents(db: D1Database, now = Date.now()) {
  await db.prepare("DELETE FROM security_events WHERE created_at < ?").bind(iso(now - KEEP)).run();
}
