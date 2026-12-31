import type { AstroCookies } from "astro";
import { errorFields, log } from "../log";
import { randomToken, sha256 } from "./crypto";
import { DAY, iso } from "./time";

type Defer = (work: Promise<unknown>) => void;

export const SESSION_COOKIE = "__Host-coffee_session";
const SESSION_TTL = 30 * DAY;
const BEARER_TTL = 90 * DAY;
const REFRESH_AFTER = DAY;

export type SessionMethod = "passkey" | "email";
export type SessionKind = "cookie" | "bearer";

export interface Session {
  idHash: string;
  userId: number;
  timeZone: string;
  /** Set while the account waits to be deleted. */
  deletingAt?: string | null;
  method: SessionMethod;
  createdAt: string;
  expiresAt: string;
}

interface SessionRow {
  id_hash: string;
  user_id: number;
  time_zone: string;
  deleting_at: string | null;
  method: SessionMethod;
  created_at: string;
  expires_at: string;
}

const ttl = (kind: SessionKind) => (kind === "bearer" ? BEARER_TTL : SESSION_TTL);

/** Within a day, since that's how often a session in use is extended. */
export const sessionLastUsed = (kind: SessionKind, expiresAt: string) => iso(Date.parse(expiresAt) - ttl(kind));

async function insertSession(
  db: D1Database,
  userId: number,
  method: SessionMethod,
  kind: SessionKind,
  now: number,
  label: string | null = null,
) {
  const id = randomToken();
  const expiresAt = now + ttl(kind);
  await db
    .prepare(
      "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind, label) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(await sha256(id), userId, method, iso(now), iso(expiresAt), kind, label)
    .run();
  return { id, expiresAt };
}

/** Looks up a live session by its raw id, sliding its expiry forward once a day. */
async function lookupSession(db: D1Database, id: string, kind: SessionKind, now: number, defer?: Defer) {
  const idHash = await sha256(id);
  const row = await db
    .prepare(
      "SELECT s.id_hash, s.user_id, u.time_zone, u.deleting_at, s.method, s.created_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ? AND s.kind = ? AND s.expires_at > ?",
    )
    .bind(idHash, kind, iso(now))
    .first<SessionRow>();
  if (!row) return null;
  let expiresAt = row.expires_at;
  let refreshed = false;
  if (Date.parse(row.expires_at) - now < ttl(kind) - REFRESH_AFTER) {
    expiresAt = iso(now + ttl(kind));
    const persist = () =>
      db
        .prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ? AND expires_at < ?")
        .bind(expiresAt, idHash, expiresAt)
        .run();
    if (defer) {
      defer(
        (async () => {
          try {
            await persist();
          } catch (err) {
            log.warn("auth.session_refresh_failed", { kind, ...errorFields(err) });
          }
        })(),
      );
    } else {
      await persist();
    }
    refreshed = true;
  }
  return {
    session: {
      idHash,
      userId: row.user_id,
      timeZone: row.time_zone,
      deletingAt: row.deleting_at,
      method: row.method,
      createdAt: row.created_at,
      expiresAt,
    } satisfies Session,
    refreshed,
  };
}

export async function createSession(
  db: D1Database,
  cookies: AstroCookies,
  userId: number,
  method: SessionMethod,
  label: string | null = null,
  now = Date.now(),
) {
  const { id, expiresAt } = await insertSession(db, userId, method, "cookie", now, label);
  setCookie(cookies, id, expiresAt);
}

export const clearSessionCookie = (cookies: AstroCookies) =>
  cookies.delete(SESSION_COOKIE, { path: "/", httpOnly: true, secure: true, sameSite: "lax" });

/** `keepCookie` leaves a dead session's cookie alone. A slow request could otherwise delete the one that just replaced it. */
export async function readSession(
  db: D1Database,
  cookies: AstroCookies,
  keepCookie = false,
  now = Date.now(),
  defer?: Defer,
): Promise<Session | null> {
  const id = cookies.get(SESSION_COOKIE)?.value;
  if (!id) return null;
  const found = await lookupSession(db, id, "cookie", now, defer);
  if (!found) {
    if (!keepCookie) clearSessionCookie(cookies);
    return null;
  }
  if (found.refreshed) setCookie(cookies, id, Date.parse(found.session.expiresAt));
  return found.session;
}

/** Issues a token for a native app. Only its hash is stored. */
export async function createBearerSession(
  db: D1Database,
  userId: number,
  method: SessionMethod,
  label: string | null,
  now = Date.now(),
) {
  const { id, expiresAt } = await insertSession(db, userId, method, "bearer", now, label);
  return { token: id, expires_at: iso(expiresAt) };
}

export function bearerToken(request: Request): string | null {
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})\s*$/i.exec(request.headers.get("authorization") ?? "");
  return match ? match[1] : null;
}

export async function readBearerSession(
  db: D1Database,
  request: Request,
  now = Date.now(),
  defer?: Defer,
): Promise<Session | null> {
  const token = bearerToken(request);
  if (!token) return null;
  return (await lookupSession(db, token, "bearer", now, defer))?.session ?? null;
}

export async function endSessionByHash(db: D1Database, idHash: string) {
  await db.batch([
    db.prepare("DELETE FROM devices WHERE session_hash = ?").bind(idHash),
    db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(idHash),
  ]);
}

export async function endSession(db: D1Database, cookies: AstroCookies, session: Session | null) {
  if (session) await endSessionByHash(db, session.idHash);
  clearSessionCookie(cookies);
}

export async function endAllSessions(db: D1Database, cookies: AstroCookies, userId: number) {
  await db.batch([
    db
      .prepare("DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ?)")
      .bind(userId),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
  ]);
  clearSessionCookie(cookies);
}

/** False when the user has no such session. */
export async function endUserSession(db: D1Database, userId: number, idHash: string): Promise<boolean> {
  const [, ended] = await db.batch([
    db
      .prepare(
        "DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ? AND id_hash = ?)",
      )
      .bind(userId, idHash),
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash = ?").bind(userId, idHash),
  ]);
  return ended.meta.changes === 1;
}

export async function pruneSessions(db: D1Database, now = Date.now()) {
  await db.batch([
    db
      .prepare("DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE expires_at < ?)")
      .bind(iso(now)),
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(iso(now)),
  ]);
}

/** @internal Signs the user out everywhere except the session they're using. */
export async function endOtherSessions(db: D1Database, userId: number, keep: string) {
  await db.batch([
    db
      .prepare(
        "DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE user_id = ? AND id_hash != ?)",
      )
      .bind(userId, keep),
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash != ?").bind(userId, keep),
  ]);
}

function setCookie(cookies: AstroCookies, id: string, expiresAt: number) {
  cookies.set(SESSION_COOKIE, id, {
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    expires: new Date(expiresAt),
  });
}
