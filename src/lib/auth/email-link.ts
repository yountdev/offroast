import type { AstroCookies } from "astro";
import type { RelyingParty } from "./config";
import { randomToken, sha256 } from "./crypto";
import { DAY, HOUR, MINUTE, iso } from "./time";
import { beforeEmail, pauseEmail } from "../limits";
import { emailPurpose, normalizeEmail, type LoginPurpose, type VerifiedEmail } from "./users";

export type MailEnv = Pick<Env, "EMAIL" | "MAIL_FROM" | "DB">;

const TOKEN_TTL = 15 * MINUTE;
const CODE_TTL = 10 * MINUTE;
const MAX_PER_HOUR = 5;
const MAX_PER_DAY = 20;
export const MAX_CODE_ATTEMPTS = 5;
export const LOGIN_COOKIE = "__Host-coffee_login";
// No 0/O, 1/I/L, so a code reads the same on any screen.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;
/** Tokens for anything else, such as confirming a new address, never sign anyone in. */
const SIGNS_IN = "purpose IN ('signin', 'signup') AND email IS NOT NULL";

/** A condition that holds while an address hasn't had too many emails lately. */
export const withinAddressLimit = (email: string, now: number) => {
  const sent = "(SELECT COUNT(*) FROM login_tokens WHERE email = ? AND created_at > ?)";
  return { sql: `${sent} < ? AND ${sent} < ?`, binds: [email, iso(now - HOUR), MAX_PER_HOUR, email, iso(now - DAY), MAX_PER_DAY] };
};

/** Addresses are kept for a day to limit emails, then removed. */
export const pruneLoginTokens = (db: D1Database, now: number) => db.prepare("DELETE FROM login_tokens WHERE created_at < ?").bind(iso(now - DAY)).run();

/** Null when the address has had too many emails lately. */
export async function issueLoginToken(db: D1Database, to: VerifiedEmail, browser: string, now = Date.now()): Promise<string | null> {
  const token = randomToken();
  const limit = withinAddressLimit(to.email, now);
  const [, inserted] = await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE created_at < ?").bind(iso(now - DAY)),
    db
      .prepare(
        `INSERT INTO login_tokens (token_hash, email, purpose, invite_hash, created_at, expires_at, browser_hash)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${limit.sql}`,
      )
      .bind(
        await sha256(token), to.email, to.purpose, to.inviteHash, iso(now), iso(now + TOKEN_TTL), await sha256(browser),
        ...limit.binds,
      ),
  ]);
  return inserted.meta.changes === 1 ? token : null;
}

const COOKIE_OPTIONS = { path: "/", httpOnly: true, secure: true, sameSite: "lax" } as const;

export function setLoginBrowser(cookies: AstroCookies): string {
  const browser = cookies.get(LOGIN_COOKIE)?.value || randomToken();
  cookies.set(LOGIN_COOKIE, browser, { ...COOKIE_OPTIONS, maxAge: TOKEN_TTL / 1000 });
  return browser;
}

export const clearLoginBrowser = (cookies: AstroCookies) => cookies.delete(LOGIN_COOKIE, COOKIE_OPTIONS);

export type LinkCheck = "same-browser" | "other-browser" | "expired";

export async function checkLoginToken(db: D1Database, token: string, browser: string | undefined, now = Date.now()): Promise<LinkCheck> {
  const row = await db
    .prepare(`SELECT browser_hash FROM login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? AND ${SIGNS_IN}`)
    .bind(await sha256(token), iso(now))
    .first<{ browser_hash: string | null }>();
  if (!row) return "expired";
  return browser && row.browser_hash === (await sha256(browser)) ? "same-browser" : "other-browser";
}

/** Whether a link, even a dead one, was for creating an account. */
export const isSignupLink = async (db: D1Database, token: string) =>
  (await db.prepare("SELECT purpose FROM login_tokens WHERE token_hash = ?").bind(await sha256(token)).first("purpose")) === "signup";

interface TokenRow {
  email: string;
  purpose: LoginPurpose;
  invite_hash: string | null;
}
const verified = (row: TokenRow): VerifiedEmail => ({ email: row.email, purpose: row.purpose, inviteHash: row.invite_hash });

/** The address the link was sent to, or null if it can't be used here. */
export async function consumeLoginToken(db: D1Database, token: string, browser: string | undefined, now = Date.now()): Promise<VerifiedEmail | null> {
  if (!browser) return null;
  const row = await db
    .prepare(
      `UPDATE login_tokens SET used_at = ?
        WHERE token_hash = ? AND browser_hash = ? AND used_at IS NULL AND expires_at > ? AND ${SIGNS_IN}
        RETURNING email, purpose, invite_hash`,
    )
    .bind(iso(now), await sha256(token), await sha256(browser), iso(now))
    .first<TokenRow>();
  return row && verified(row);
}

export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH * 2));
  let code = "";
  for (const b of bytes) {
    if (b >= 248) continue; // 248 = 31 * 8, keeps every character equally likely
    code += CODE_ALPHABET[b % CODE_ALPHABET.length];
    if (code.length === CODE_LENGTH) return code;
  }
  return newCode();
}

export const normalizeCode = (input: string) => input.toUpperCase().replace(/[^0-9A-Z]/g, "");

export async function issueLoginCode(db: D1Database, token: string, now = Date.now()): Promise<string | null> {
  const code = newCode();
  const result = await db
    .prepare(
      `UPDATE login_tokens SET code_hash = ?, code_expires_at = min(?, expires_at)
        WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? AND code_attempts < ?`,
    )
    .bind(await sha256(code), iso(now + CODE_TTL), await sha256(token), iso(now), MAX_CODE_ATTEMPTS)
    .run();
  return result.meta.changes === 1 ? code : null;
}

export type CodeResult = VerifiedEmail | "wrong" | "expired";

export async function redeemLoginCode(db: D1Database, input: string, browser: string | undefined, now = Date.now()): Promise<CodeResult> {
  if (!browser) return "expired";
  // Counts the try before checking it, so parallel guesses can't get past the limit.
  const row = await db
    .prepare(
      `UPDATE login_tokens SET code_attempts = code_attempts + 1
        WHERE token_hash = (
          SELECT token_hash FROM login_tokens
           WHERE browser_hash = ? AND used_at IS NULL AND expires_at > ? AND code_hash IS NOT NULL
             AND code_expires_at > ? AND code_attempts < ? AND ${SIGNS_IN}
           ORDER BY created_at DESC LIMIT 1)
          AND code_attempts < ?
        RETURNING token_hash, code_hash`,
    )
    .bind(await sha256(browser), iso(now), iso(now), MAX_CODE_ATTEMPTS, MAX_CODE_ATTEMPTS)
    .first<{ token_hash: string; code_hash: string }>();
  if (!row) return "expired";
  const code = normalizeCode(input);
  if (code.length !== CODE_LENGTH || (await sha256(code)) !== row.code_hash) return "wrong";
  const used = await db
    .prepare("UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL RETURNING email, purpose, invite_hash")
    .bind(iso(now), row.token_hash)
    .first<TokenRow>();
  return used ? verified(used) : "expired";
}

const FOOTER = (email: string) => ["", "If you didn't ask for this, you can ignore it.", "", `Sent to ${email} because someone entered it on Off Roast.`];

async function deliver(env: MailEnv, to: string, subject: string, lines: string[], footer: string[] = FOOTER(to).slice(1)) {
  try {
    await env.EMAIL.send({ from: { email: env.MAIL_FROM, name: "Off Roast" }, to, subject, text: [...lines, "", ...footer].join("\n") });
  } catch (err) {
    if ((err as { code?: string })?.code === "E_DAILY_LIMIT_EXCEEDED") await pauseEmail(env.DB);
    throw err;
  }
}

/** Counts every email to members, so a bug or abuse can't run through the quota. */
export async function sendMail(env: MailEnv, ...mail: [to: string, subject: string, lines: string[], footer?: string[]]) {
  await beforeEmail(env.DB);
  await deliver(env, ...mail);
}

/** Sign-up emails aren't counted, so a rush of them can't stop members from signing in. */
const sender = (purpose: LoginPurpose) => (purpose === "signup" ? deliver : sendMail);

const sendLink = (env: MailEnv, { email, purpose }: VerifiedEmail, link: string) =>
  sender(purpose)(env, email, purpose === "signup" ? "Finish creating your Off Roast account" : "Sign in to Off Roast", [
    `Open this link to ${purpose === "signup" ? "finish creating your account" : "sign in to Off Roast"}. It works once and expires in 15 minutes.`,
    "",
    link,
    "",
    "If it opens in a different browser from the one where you asked, it shows a code to type there instead.",
  ]);

const sendCode = (env: MailEnv, { email, purpose }: VerifiedEmail, code: string) =>
  sender(purpose)(env, email, purpose === "signup" ? `Off Roast sign-up code: ${code}` : `Off Roast sign-in code: ${code}`, [
    `Type this code in the Off Roast app to ${purpose === "signup" ? "finish creating your account" : "sign in"}: ${code}`,
    "",
    "It works once and expires in 10 minutes.",
  ]);

/** Emails signed-in users a code to confirm it's them, for accounts without a passkey at hand. */
export async function emailConfirmCode(env: MailEnv, rp: RelyingParty, email: string, browser: string, now = Date.now()): Promise<boolean> {
  const to: VerifiedEmail = { email, purpose: "signin", inviteHash: null };
  const token = await issueLoginToken(env.DB, to, browser, now);
  const code = token && (await issueLoginCode(env.DB, token, now));
  if (!code) return false;
  if (rp.local) console.log(`Sign-in code: ${code}`);
  else await sendCode(env, to, code);
  return true;
}

interface EmailRequest {
  email: string;
  invite?: string;
  /** The browser cookie, or the request id of an app that can't hold one. */
  browser: string;
  /** Apps get a code to type, since no link can open in them. */
  via: "link" | "app";
  /** Asked only before a sign-up email. */
  maySignUp: () => Promise<boolean>;
}

/**
 * Emails a way in, if the address should get one. Run it after responding and never report the outcome:
 * a different answer, error or delay would reveal who has an account.
 */
export async function emailSignIn(env: MailEnv & Pick<Env, "DB">, rp: RelyingParty, request: EmailRequest, now = Date.now()): Promise<void> {
  try {
    const email = normalizeEmail(request.email);
    const allowed = await emailPurpose(env.DB, email, request.invite, now);
    if (!allowed) return;
    if (allowed.purpose === "signup" && !(await request.maySignUp())) return console.warn("Sign-up email skipped: too many from one network");
    const to = { email, ...allowed };
    const token = await issueLoginToken(env.DB, to, request.browser, now);
    if (!token) return console.warn("Sign-in email skipped: too many for one address");
    if (request.via === "link") {
      const link = `${rp.origin}/login/email?t=${encodeURIComponent(token)}`;
      if (rp.local) console.log(`Sign-in link: ${link}`);
      else await sendLink(env, to, link);
    } else {
      const code = await issueLoginCode(env.DB, token, now);
      if (!code) return;
      if (rp.local) console.log(`Sign-in code: ${code}`);
      else await sendCode(env, to, code);
    }
  } catch (err) {
    const { code, message } = (err ?? {}) as { code?: string; message?: string };
    console.error("Sign-in email failed", code, message?.replace(/[^\s<>]+@[^\s<>]+/g, "[address]"));
  }
}
