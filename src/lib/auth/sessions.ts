import type { AstroCookies } from "astro";
import { randomToken, sha256 } from "./crypto";
import { DAY, iso } from "./time";

export const SESSION_COOKIE = "__Host-coffee_session";
const SESSION_TTL = 30 * DAY;
const REFRESH_AFTER = DAY;

export type SessionMethod = "passkey" | "email";

export interface Session {
  idHash: string;
  method: SessionMethod;
  createdAt: string;
  expiresAt: string;
}

interface SessionRow {
  id_hash: string;
  method: SessionMethod;
  created_at: string;
  expires_at: string;
}

export async function createSession(db: D1Database, cookies: AstroCookies, method: SessionMethod, now = Date.now()) {
  const id = randomToken();
  const expiresAt = now + SESSION_TTL;
  await db
    .prepare("INSERT INTO sessions (id_hash, method, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(id), method, iso(now), iso(expiresAt))
    .run();
  setCookie(cookies, id, expiresAt);
}

export async function readSession(db: D1Database, cookies: AstroCookies, now = Date.now()): Promise<Session | null> {
  const id = cookies.get(SESSION_COOKIE)?.value;
  if (!id) return null;
  const idHash = await sha256(id);
  const row = await db
    .prepare("SELECT id_hash, method, created_at, expires_at FROM sessions WHERE id_hash = ? AND expires_at > ?")
    .bind(idHash, iso(now))
    .first<SessionRow>();
  if (!row) {
    cookies.delete(SESSION_COOKIE, { path: "/", httpOnly: true, secure: true, sameSite: "lax" });
    return null;
  }
  let expiresAt = row.expires_at;
  if (Date.parse(row.expires_at) - now < SESSION_TTL - REFRESH_AFTER) {
    expiresAt = iso(now + SESSION_TTL);
    await db.prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?").bind(expiresAt, idHash).run();
    setCookie(cookies, id, Date.parse(expiresAt));
  }
  return { idHash, method: row.method, createdAt: row.created_at, expiresAt };
}

export async function endSession(db: D1Database, cookies: AstroCookies, session: Session | null) {
  if (session) await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(session.idHash).run();
  cookies.delete(SESSION_COOKIE, { path: "/", httpOnly: true, secure: true, sameSite: "lax" });
}

export async function endAllSessions(db: D1Database, cookies: AstroCookies) {
  await db.prepare("DELETE FROM sessions").run();
  cookies.delete(SESSION_COOKIE, { path: "/", httpOnly: true, secure: true, sameSite: "lax" });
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
