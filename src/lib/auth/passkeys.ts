import { countFailedSignIn } from "./failed-signins";
import { log } from "../log";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { RelyingParty } from "./config";
import { base64url, randomToken, sha256 } from "./crypto";
import { MINUTE, iso } from "./time";

const CHALLENGE_TTL = 5 * MINUTE;
const RP_NAME = "Off Roast";
/** Classical COSE algorithms (ES256, RS256, EdDSA), set explicitly so a runtime flag can't switch to ML-DSA silently. */
export const SUPPORTED_PASSKEY_ALGORITHMS = [-7, -257, -8] as const;
/** No vowels, 0, 1, I or L, so a code is easy to read and never spells a word. */
const NAME_ALPHABET = "23456789BCDFGHJKMNPQRSTVWXYZ";

/** Passkeys made since this have the permanent name. Older ones may show an email. */
export const NAMED_SINCE = "2026-12-23T12:00:00.000Z";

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

/**
 * What password managers call an account's passkeys. They keep the name a passkey was made with, so it comes
 * from the id that never changes, not from the email. It's only a label, and isn't unique.
 */
async function passkeyAccountName(webauthnId: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", webauthnId));
  const code = Array.from(digest.subarray(0, 4), (b) => NAME_ALPHABET[b % NAME_ALPHABET.length]).join("");
  return `${RP_NAME} ${code}`;
}

async function webauthnUserId(db: D1Database, userId: number) {
  const id = await db
    .prepare("SELECT webauthn_user_id FROM users WHERE id = ?")
    .bind(userId)
    .first<ArrayBuffer>("webauthn_user_id");
  if (!id) throw new Error("No such user");
  return new Uint8Array(id);
}

/** What a browser needs to rename this user's passkeys. */
export async function passkeyAccount(db: D1Database, userId: number) {
  const bytes = await webauthnUserId(db, userId);
  const userIdText = base64url(bytes);
  const name = await passkeyAccountName(bytes);
  return { userId: userIdText, name, code: await renameCode(userIdText, name) };
}

/** Stands for an account and its name in the browser, without giving away either. */
export const renameCode = async (webauthnId: string, name: string) =>
  (await sha256(`passkey-rename:${webauthnId}:${name}`)).slice(0, 16);

/** Prepared statement that fetches webauthn_user_id if the user has any passkey older than NAMED_SINCE. */
export const passkeyRenameQuery = (db: D1Database, userId: number) =>
  db
    .prepare(
      "SELECT u.webauthn_user_id FROM passkeys p JOIN users u ON u.id = p.user_id WHERE p.user_id = ? AND p.created_at < ? LIMIT 1",
    )
    .bind(userId, NAMED_SINCE);

/** Derives the rename code from a raw webauthn_user_id value, or null if absent. */
export async function passkeyRenameCodeFromId(
  id: ArrayBuffer | ArrayLike<number> | null | undefined,
): Promise<string | null> {
  if (!id) return null;
  const bytes = new Uint8Array(id);
  const userIdText = base64url(bytes);
  const name = await passkeyAccountName(bytes);
  return renameCode(userIdText, name);
}

async function saveChallenge(
  db: D1Database,
  kind: ChallengeKind,
  challenge: string,
  userId: number | null,
  now: number,
) {
  await db.batch([
    db.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(iso(now)),
    db
      .prepare("INSERT INTO auth_challenges (id, kind, challenge, user_id, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(randomToken(16), kind, challenge, userId, iso(now + CHALLENGE_TTL)),
  ]);
}

async function takeChallenge(
  db: D1Database,
  kind: ChallengeKind,
  challenge: string,
  userId: number | null,
  now: number,
) {
  const result = await db
    .prepare("DELETE FROM auth_challenges WHERE kind = ? AND challenge = ? AND user_id IS ? AND expires_at > ?")
    .bind(kind, challenge, userId, iso(now))
    .run();
  return result.meta.changes === 1;
}

export async function hasPasskey(db: D1Database, userId: number): Promise<boolean> {
  const row = await db.prepare("SELECT 1 FROM passkeys WHERE user_id = ? LIMIT 1").bind(userId).first();
  return row !== null;
}

export async function listPasskeys(db: D1Database, userId: number): Promise<PasskeySummary[]> {
  const { results } = await db
    .prepare("SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at")
    .bind(userId)
    .all<Pick<PasskeyRow, "id" | "name" | "created_at" | "last_used_at">>();
  return results.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

export async function registrationOptions(db: D1Database, userId: number, rp: RelyingParty, now = Date.now()) {
  const { results } = await db
    .prepare("SELECT id, transports FROM passkeys WHERE user_id = ?")
    .bind(userId)
    .all<Pick<PasskeyRow, "id" | "transports">>();
  const userID = await webauthnUserId(db, userId);
  const name = await passkeyAccountName(userID);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rp.rpID,
    userName: name,
    userDisplayName: name,
    userID,
    attestationType: "none",
    supportedAlgorithmIDs: [...SUPPORTED_PASSKEY_ALGORITHMS],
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
  const challenge = decodeClientChallenge(response.response?.clientDataJSON);
  if (!challenge) return null;
  if (!(await takeChallenge(db, "register", challenge, userId, now))) return null;
  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: rp.origins,
    expectedRPID: rp.rpID,
    requireUserVerification: true,
    supportedAlgorithmIDs: [...SUPPORTED_PASSKEY_ALGORITHMS],
  }).catch((err) => {
    log.warn("passkey_registration_verification_failed", {
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return null;
  });
  if (!verification?.verified) return null;

  const { credential } = verification.registrationInfo;
  const createdAt = iso(now);
  const added = await db
    .prepare(
      "INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
    )
    .bind(
      credential.id,
      userId,
      credential.publicKey,
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      name,
      createdAt,
    )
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
  const userId = await checkPasskey(db, rp, response, now);
  if (userId === null) await countFailedSignIn(db, now);
  return userId;
}

async function checkPasskey(
  db: D1Database,
  rp: RelyingParty,
  response: AuthenticationResponseJSON,
  now: number,
): Promise<number | null> {
  const row = await db
    .prepare("SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = ? AND user_id IS NOT NULL")
    .bind(response.id)
    .first<PasskeyRow>();
  if (!row) return null;

  const challenge = decodeClientChallenge(response.response?.clientDataJSON);
  if (!challenge) return null;
  if (!(await takeChallenge(db, "authenticate", challenge, null, now))) return null;
  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: rp.origins,
    expectedRPID: rp.rpID,
    requireUserVerification: true,
    credential: {
      id: row.id,
      publicKey: new Uint8Array(row.public_key),
      counter: row.counter,
      transports: parseTransports(row.transports),
    },
  }).catch((err) => {
    log.warn("passkey_authentication_verification_failed", {
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return null;
  });
  if (!verification?.verified) return null;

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
    db
      .prepare(`DELETE FROM devices WHERE session_hash IN (SELECT id_hash FROM sessions WHERE ${others})`)
      .bind(userId, keep, id),
    db.prepare(`DELETE FROM sessions WHERE ${others}`).bind(userId, keep, id),
    db.prepare("DELETE FROM passkeys WHERE user_id = ? AND id = ? RETURNING name").bind(userId, id),
  ]);
  return removed.results[0]?.name ?? null;
}

function decodeClientChallenge(clientDataJSON: unknown): string | null {
  if (typeof clientDataJSON !== "string" || !clientDataJSON) return null;
  try {
    const padded = clientDataJSON
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(clientDataJSON.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== "object" || parsed === null) return null;
    const challenge = (parsed as { challenge?: unknown }).challenge;
    return typeof challenge === "string" && challenge.length > 0 ? challenge : null;
  } catch {
    return null;
  }
}

function parseTransports(value: string | null): string[] | undefined {
  if (!value) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}
