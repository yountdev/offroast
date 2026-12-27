import { z } from "astro/zod";
import { HOME_TIME_ZONE } from "../../shared/dates";
import { randomBytes, sha256 } from "./crypto";
import { iso } from "./time";

/** Holds app-wide settings such as `signup_mode`. Nobody can sign in as it. */
export const SYSTEM_ID = 0;
/** The first account (migrations/0018_users.sql). */
export const OWNER_ID = 1;

export type SignupMode = "closed" | "invite" | "open";
export type LoginPurpose = "signin" | "signup";

export interface User {
  id: number;
  email: string;
}

/** Someone who proved they can read this address's email. */
export interface VerifiedEmail {
  email: string;
  purpose: LoginPurpose;
  inviteHash: string | null;
}

export const normalizeEmail = (email: string) => email.trim().normalize("NFC").toLowerCase();
export const isEmail = (email: string) => email.length <= 254 && z.email().safeParse(email).success;

export const hashInvite = (code: string) => sha256(code.toUpperCase().replace(/[^0-9A-Z]/g, ""));

const MODE = `COALESCE((SELECT value FROM settings WHERE user_id = ${SYSTEM_ID} AND key = 'signup_mode'), 'closed')`;
const PAUSED = `EXISTS (SELECT 1 FROM settings WHERE user_id = ${SYSTEM_ID} AND key = 'service_mode' AND value = 'read_only')`;
const VALID_INVITE =
  "EXISTS (SELECT 1 FROM invites WHERE code_hash = ? AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?))";
/** An invite is needed even while sign-ups are open to everyone. */
const MAY_SIGN_UP_INVITED = `NOT ${PAUSED} AND ${MODE} IN ('open', 'invite') AND ${VALID_INVITE}`;
const MAY_SIGN_UP = `NOT ${PAUSED} AND (${MODE} = 'open' OR (${MODE} = 'invite' AND ${VALID_INVITE}))`;

/** Closed also while changes are paused. */
export async function signupMode(db: D1Database): Promise<SignupMode> {
  const mode = await db.prepare(`SELECT CASE WHEN NOT ${PAUSED} THEN ${MODE} END AS mode`).first<string>("mode");
  return mode === "open" || mode === "invite" ? mode : "closed";
}

const pageModes = new WeakMap<Request, SignupMode>();

/** Fixes the mode a public page renders with, so it matches the key its copy is saved under. */
export const setPageMode = (request: Request, mode: SignupMode) => void pageModes.set(request, mode);

/** Public pages should load even when the database doesn't. */
export const pageMode = async (request: Request, db: D1Database): Promise<SignupMode> =>
  pageModes.get(request) ?? (await signupMode(db).catch(() => "closed" as const));

export const findUserByEmail = (db: D1Database, email: string) =>
  db
    .prepare("SELECT id, email FROM users WHERE email = ? AND id > ?")
    .bind(normalizeEmail(email), SYSTEM_ID)
    .first<User>();

/** Who an email request can create accounts for: whoever `signup_mode` allows, only people with an invite, or nobody. */
export type NewAccounts = "allowed" | "invited" | "none";

/** What an email to this address should do, or null when it shouldn't get one. */
export async function emailPurpose(
  db: D1Database,
  email: string,
  invite: string | undefined,
  newAccounts: NewAccounts,
  now = Date.now(),
): Promise<Omit<VerifiedEmail, "email"> | null> {
  if (await findUserByEmail(db, email)) return { purpose: "signin", inviteHash: null };
  if (newAccounts === "none" || !isEmail(email)) return null;
  const inviteHash = invite ? await hashInvite(invite) : null;
  const rule = newAccounts === "invited" ? MAY_SIGN_UP_INVITED : MAY_SIGN_UP;
  const allowed = await db.prepare(`SELECT 1 WHERE ${rule}`).bind(inviteHash, iso(now)).first();
  return allowed ? { purpose: "signup", inviteHash } : null;
}

export function validTimeZone(timeZone: string | undefined) {
  if (!timeZone) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/**
 * The account behind a verified address, created on first use, plus whether this call created it.
 * Null when signup closed or ran out of invites after the email went out.
 */
export async function resolveUserForEmail(
  db: D1Database,
  verified: VerifiedEmail,
  timeZone?: string,
  now = Date.now(),
): Promise<{ id: number; created: boolean } | null> {
  const existing = await findUserByEmail(db, verified.email);
  if (existing || verified.purpose !== "signup") return existing ? { id: existing.id, created: false } : null;

  const webauthnId = randomBytes(32);
  const zone = validTimeZone(timeZone) ?? HOME_TIME_ZONE;
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO users (email, webauthn_user_id, created_at, verified_at, time_zone)
         SELECT ?, ?, ?, ?, ? WHERE ${MAY_SIGN_UP}
         ON CONFLICT (email) DO NOTHING`,
      )
      .bind(verified.email, webauthnId, iso(now), iso(now), zone, verified.inviteHash, iso(now)),
    // Only spends the invite if the insert above happened.
    db
      .prepare(
        "UPDATE invites SET uses = uses + 1 WHERE code_hash = ? AND EXISTS (SELECT 1 FROM users WHERE webauthn_user_id = ?)",
      )
      .bind(verified.inviteHash, webauthnId),
  ]);
  const user = await findUserByEmail(db, verified.email);
  return user ? { id: user.id, created: inserted.meta.changes === 1 } : null;
}

/** @internal */
export const userForEmail = async (
  db: D1Database,
  verified: VerifiedEmail,
  timeZone?: string,
  now = Date.now(),
): Promise<number | null> => (await resolveUserForEmail(db, verified, timeZone, now))?.id ?? null;
