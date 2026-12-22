import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { RelyingParty } from "./config";
import { randomToken } from "./crypto";
import { MINUTE, iso } from "./time";

const CHALLENGE_TTL = 5 * MINUTE;
const RP_NAME = "Off Roast";

type ChallengeKind = "register" | "authenticate";

export interface PasskeyRow {
  id: string;
  user_id: number;
  public_key: ArrayBuffer;
  counter: number;
  transports: string | null;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export interface PasskeySummary {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

async function saveChallenge(db: D1Database, kind: ChallengeKind, challenge: string, userId: number | null, now: number) {
  await db.batch([
    db.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(iso(now)),
    db
      .prepare("INSERT INTO auth_challenges (id, kind, challenge, user_id, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(randomToken(16), kind, challenge, userId, iso(now + CHALLENGE_TTL)),
  ]);
}

async function takeChallenge(db: D1Database, kind: ChallengeKind, challenge: string, userId: number | null, now: number) {
  const result = await db
    .prepare("DELETE FROM auth_challenges WHERE kind = ? AND challenge = ? AND user_id IS ? AND expires_at > ?")
    .bind(kind, challenge, userId, iso(now))
    .run();
  return result.meta.changes === 1;
}

export async function listPasskeys(db: D1Database, userId: number): Promise<PasskeySummary[]> {
  const { results } = await db
    .prepare("SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at")
    .bind(userId)
    .all<Pick<PasskeyRow, "id" | "name" | "created_at" | "last_used_at">>();
  return results.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

export async function registrationOptions(db: D1Database, userId: number, rp: RelyingParty, now = Date.now()) {
  const { results } = await db.prepare("SELECT id, transports FROM passkeys WHERE user_id = ?").bind(userId).all<Pick<PasskeyRow, "id" | "transports">>();
  const user = await db
    .prepare("SELECT email, webauthn_user_id FROM users WHERE id = ?")
    .bind(userId)
    .first<{ email: string; webauthn_user_id: ArrayBuffer }>();
  if (!user) throw new Error("No such user");
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rp.rpID,
    userName: user.email,
    userDisplayName: user.email,
    userID: new Uint8Array(user.webauthn_user_id),
    attestationType: "none",
    excludeCredentials: results.map((r) => ({ id: r.id, transports: parseTransports(r.transports) })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await saveChallenge(db, "register", options.challenge, userId, now);
  return options;
}

export async function registerPasskey(
  db: D1Database,
  rp: RelyingParty,
  response: RegistrationResponseJSON,
  name: string,
  userId: number,
  now = Date.now(),
): Promise<PasskeySummary | null> {
  let challengeOk = false;
  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: async (c) => (challengeOk = await takeChallenge(db, "register", c, userId, now)),
    expectedOrigin: rp.origins,
    expectedRPID: rp.rpID,
    requireUserVerification: true,
  }).catch(() => null);
  if (!verification?.verified || !challengeOk) return null;

  const { credential } = verification.registrationInfo;
  const createdAt = iso(now);
  const added = await db
    .prepare("INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
    .bind(credential.id, userId, credential.publicKey, credential.counter, JSON.stringify(credential.transports ?? []), name, createdAt)
    .run();
  if (added.meta.changes !== 1) return null;
  return { id: credential.id, name, createdAt, lastUsedAt: null };
}

export async function authenticationOptions(db: D1Database, rp: RelyingParty, now = Date.now()) {
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: "required" });
  await saveChallenge(db, "authenticate", options.challenge, null, now);
  return options;
}

/** The id of the user the passkey belongs to, or null if it does not check out. */
export async function verifyPasskey(
  db: D1Database,
  rp: RelyingParty,
  response: AuthenticationResponseJSON,
  now = Date.now(),
): Promise<number | null> {
  const row = await db
    .prepare("SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = ? AND user_id IS NOT NULL")
    .bind(response.id)
    .first<PasskeyRow>();
  if (!row) return null;

  let challengeOk = false;
  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: async (c) => (challengeOk = await takeChallenge(db, "authenticate", c, null, now)),
    expectedOrigin: rp.origins,
    expectedRPID: rp.rpID,
    requireUserVerification: true,
    credential: {
      id: row.id,
      publicKey: new Uint8Array(row.public_key),
      counter: row.counter,
      transports: parseTransports(row.transports),
    },
  }).catch(() => null);
  if (!verification?.verified || !challengeOk) return null;

  await db
    .prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?")
    .bind(verification.authenticationInfo.newCounter, iso(now), row.id)
    .run();
  return row.user_id;
}

export async function renamePasskey(db: D1Database, userId: number, id: string, name: string) {
  const r = await db.prepare("UPDATE passkeys SET name = ? WHERE user_id = ? AND id = ?").bind(name, userId, id).run();
  return r.meta.changes === 1;
}

/** The removed passkey's name, or null if this user has no such passkey. */
/** Also signs out every session but `keep`, in one step, so a failure can't leave a lost device signed in. */
export async function deletePasskey(db: D1Database, userId: number, id: string, keep: string) {
  const others = "user_id = ?1 AND id_hash != ?2 AND EXISTS (SELECT 1 FROM passkeys WHERE user_id = ?1 AND id = ?3)";
  const [, , removed] = await db.batch<{ name: string }>([
    db.prepare(`DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE ${others})`).bind(userId, keep, id),
    db.prepare(`DELETE FROM sessions WHERE ${others}`).bind(userId, keep, id),
    db.prepare("DELETE FROM passkeys WHERE user_id = ? AND id = ? RETURNING name").bind(userId, id),
  ]);
  return removed.results[0]?.name ?? null;
}

function parseTransports(value: string | null): string[] | undefined {
  if (!value) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}
