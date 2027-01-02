import { countFailedSignIn } from "./failed-signins";
import type { AstroCookies } from "astro";
import { deviceName } from "../device-name";
import { DbError } from "../db/errors";
import { render, type Message } from "../email/layout";
import { confirmCodeEmail, linkEmail, signInCodeEmail } from "../email/messages";
import { claimSignupEmail, clearRefused, countMemberEmail, stillRefused, uncountEmail } from "../email-quota";
import { beforeEmail, pauseEmail } from "../limits";
import { errorFields, log } from "../log";
import { notifyNewMember, notifyOperatorOnce, type NotifyEnv } from "../notify";
import { siteOrigin, type RelyingParty } from "./config";
import { randomToken, sha256 } from "./crypto";
import { recordEvent } from "./events";
import { mailShare, type MailAccount } from "./mail-share";
import { hasPasskey } from "./passkeys";
import { createSession } from "./sessions";
import { DAY, HOUR, MINUTE, iso } from "./time";
import { emailPurpose, normalizeEmail, OWNER_ID, type LoginPurpose, type VerifiedEmail } from "./users";

export type MailEnv = Pick<Env, "EMAIL" | "MAIL_FROM" | "DB" | "ORIGIN" | "BARK_URL">;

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
  return {
    sql: `${sent} < ? AND ${sent} < ?`,
    binds: [email, iso(now - HOUR), MAX_PER_HOUR, email, iso(now - DAY), MAX_PER_DAY],
  };
};

/** Addresses are kept for a day to limit emails, then removed. */
export const pruneLoginTokens = (db: D1Database, now: number) =>
  db
    .prepare("DELETE FROM login_tokens WHERE created_at < ?")
    .bind(iso(now - DAY))
    .run();

/** Null when the address has had too many emails lately. */
export async function issueLoginToken(
  db: D1Database,
  to: VerifiedEmail,
  browser: string,
  now = Date.now(),
  codeTtl = TOKEN_TTL,
): Promise<{ token: string; code: string } | null> {
  const token = randomToken();
  const code = newCode();
  const tokenHash = await sha256(token);
  const browserHash = await sha256(browser);
  const limit = withinAddressLimit(to.email, now);
  const [, inserted] = await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE created_at < ?").bind(iso(now - DAY)),
    db
      .prepare(
        `INSERT INTO login_tokens (token_hash, email, purpose, invite_hash, created_at, expires_at, browser_hash, code_hash, code_expires_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${limit.sql}`,
      )
      .bind(
        tokenHash,
        to.email,
        to.purpose,
        to.inviteHash,
        iso(now),
        iso(now + TOKEN_TTL),
        browserHash,
        await sha256(code),
        iso(now + Math.min(codeTtl, TOKEN_TTL)),
        ...limit.binds,
      ),
    // Turn off older codes from the same browser atomically when the insert succeeds, keeping older links valid.
    db
      .prepare(
        `UPDATE login_tokens SET code_hash = NULL, code_expires_at = NULL
          WHERE browser_hash = ? AND token_hash != ? AND code_hash IS NOT NULL AND ${SIGNS_IN}
            AND EXISTS (SELECT 1 FROM login_tokens WHERE token_hash = ?)`,
      )
      .bind(browserHash, tokenHash, tokenHash),
  ]);
  return inserted.meta.changes === 1 ? { token, code } : null;
}

const COOKIE_OPTIONS = { path: "/", httpOnly: true, secure: true, sameSite: "lax" } as const;

export function setLoginBrowser(cookies: AstroCookies): string {
  const browser = cookies.get(LOGIN_COOKIE)?.value || randomToken();
  cookies.set(LOGIN_COOKIE, browser, { ...COOKIE_OPTIONS, maxAge: TOKEN_TTL / 1000 });
  return browser;
}

export const clearLoginBrowser = (cookies: AstroCookies) => cookies.delete(LOGIN_COOKIE, COOKIE_OPTIONS);

/** Completes browser email sign-in after a link or code has resolved to a user. */
export async function completeEmailSignIn(
  env: NotifyEnv & { DB: D1Database },
  waitUntil: (promise: Promise<unknown>) => void,
  request: Request,
  cookies: AstroCookies,
  resolved: { id: number; created: boolean },
  options: { checkPasskey?: boolean } = {},
): Promise<{ suggestPasskey: boolean }> {
  const device = deviceName(request.headers.get("user-agent"));
  clearLoginBrowser(cookies);
  await createSession(env.DB, cookies, resolved.id, "email", device);
  await recordEvent(env.DB, resolved.id, "signin_email", device);
  if (resolved.created) waitUntil(notifyNewMember(env));
  const suggestPasskey = Boolean(options.checkPasskey) && !(await hasPasskey(env.DB, resolved.id));
  return { suggestPasskey };
}

export type LinkCheck = "same-browser" | "other-browser" | "expired";

export async function checkLoginToken(
  db: D1Database,
  token: string,
  browser: string | undefined,
  now = Date.now(),
): Promise<LinkCheck> {
  const row = await db
    .prepare(
      `SELECT browser_hash FROM login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? AND ${SIGNS_IN}`,
    )
    .bind(await sha256(token), iso(now))
    .first<{ browser_hash: string | null }>();
  if (!row) return "expired";
  return browser && row.browser_hash === (await sha256(browser)) ? "same-browser" : "other-browser";
}

/** Whether a link, even a dead one, was for creating an account. */
export const isSignupLink = async (db: D1Database, token: string) =>
  (await db
    .prepare("SELECT purpose FROM login_tokens WHERE token_hash = ?")
    .bind(await sha256(token))
    .first("purpose")) === "signup";

interface TokenRow {
  email: string;
  purpose: LoginPurpose;
  invite_hash: string | null;
}
const verified = (row: TokenRow): VerifiedEmail => ({
  email: row.email,
  purpose: row.purpose,
  inviteHash: row.invite_hash,
});

/** The address the link was sent to, or null if it can't be used here. */
export async function consumeLoginToken(
  db: D1Database,
  token: string,
  browser: string | undefined,
  now = Date.now(),
): Promise<VerifiedEmail | null> {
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

export type CodeResult = VerifiedEmail | "wrong" | "expired";

export async function redeemLoginCode(
  db: D1Database,
  input: string,
  browser: string | undefined,
  now = Date.now(),
): Promise<CodeResult> {
  const result = await checkLoginCode(db, input, browser, now);
  if (typeof result === "string") await countFailedSignIn(db, now);
  return result;
}

async function checkLoginCode(
  db: D1Database,
  input: string,
  browser: string | undefined,
  now: number,
): Promise<CodeResult> {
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
    .prepare(
      "UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL RETURNING email, purpose, invite_hash",
    )
    .bind(iso(now), row.token_hash)
    .first<TokenRow>();
  return used ? verified(used) : "expired";
}

/** `window` is the quota window the email was counted in. */
async function deliver(env: MailEnv, to: string, message: Message, window: string | null, now: number) {
  try {
    await env.EMAIL.send({
      from: { email: env.MAIL_FROM, name: "Off Roast" },
      to,
      ...render(message, siteOrigin(env)),
    });
  } catch (err) {
    if ((err as { code?: string })?.code === "E_DAILY_LIMIT_EXCEEDED") {
      try {
        await pauseEmail(env.DB, now);
      } catch (pauseErr) {
        log.error("failed_to_pause_email", errorFields(pauseErr));
      }
      await notifyOperatorOnce(
        env,
        "email_daily_limit",
        {
          title: "Daily email limit reached",
          body: "Cloudflare refused an email over the daily quota. Email sign-in is paused for up to 30 minutes.",
          group: "quota",
          level: "timeSensitive",
          url: "https://dash.cloudflare.com",
        },
        now,
      );
    } else if (window) {
      try {
        await uncountEmail(env.DB, window);
      } catch (rollbackErr) {
        log.error("failed_to_uncount_email", errorFields(rollbackErr));
      }
    }
    throw err;
  }
}

/** One of the app's own limits held an email back. */
export class MailLimitError extends Error {}

/**
 * Counts every email to members, so a bug or abuse can't run through the quota.
 * `share` is how much of the limits can be used up before this email is refused, or null for all of them.
 */
export async function sendMail(
  env: MailEnv,
  to: string,
  message: Message,
  share: number | null = null,
  now = Date.now(),
) {
  // Members get their email even if it can't be counted.
  const window = await countMemberEmail(env.DB, share, now).catch((err: unknown) => {
    log.error("mail.count_failed", errorFields(err));
    return undefined;
  });
  if (window === null) throw new MailLimitError("The rest of the quota is for other members");
  try {
    await beforeEmail(env.DB, share, now);
  } catch (err) {
    if (window) {
      await uncountEmail(env.DB, window).catch((rollbackErr) => {
        log.error("failed_to_uncount_email", errorFields(rollbackErr));
      });
    }
    if (err instanceof DbError && err.code === "TOO_MANY_REQUESTS") throw new MailLimitError(err.message);
    throw err;
  }
  await deliver(env, to, message, window ?? null, now);
  // The owner's address can be verified with Cloudflare, and emails to those don't use the quota.
  const owner = await env.DB.prepare("SELECT email FROM users WHERE id = ?")
    .bind(OWNER_ID)
    .first<string>("email")
    .catch((err) => {
      log.error("failed_to_look_up_owner_email_after_delivery", errorFields(err));
      return to;
    });
  if (to !== owner) {
    await clearRefused(env.DB).catch((err) => {
      log.error("failed_to_clear_refused_email_state_after_delivery", errorFields(err));
    });
  }
}

/** Run it after issuing the token, which is what counts the email. */
async function signInShare(db: D1Database, email: string, now: number) {
  const account = await db
    .prepare(
      `SELECT id, created_at, (SELECT COUNT(*) FROM login_tokens WHERE email = ?1 AND purpose = 'signin' AND created_at > ?2) AS today
         FROM users WHERE email = ?1`,
    )
    .bind(email, iso(now - DAY))
    .first<MailAccount & { today: number }>();
  return account && mailShare(account, account.today, now);
}

/** Emails signed-in users a code to confirm it's them, for accounts without a passkey at hand. */
export async function emailConfirmCode(
  env: MailEnv,
  rp: RelyingParty,
  email: string,
  browser: string,
  now = Date.now(),
): Promise<boolean> {
  const to: VerifiedEmail = { email, purpose: "signin", inviteHash: null };
  const issued = await issueLoginToken(env.DB, to, browser, now, CODE_TTL);
  if (!issued) return false;
  if (rp.local) log.info("auth.local_signin_code", { code: issued.code, message: `Sign-in code: ${issued.code}` });
  else await sendMail(env, email, confirmCodeEmail(email, issued.code), await signInShare(env.DB, email, now), now);
  return true;
}

/**
 * Once Cloudflare refuses email, a member's request pauses it again. Other addresses do the same, or trying them would show who has an account.
 * That needs a recent check that found no room. Otherwise strangers could keep members from ever trying again.
 */
const repeatPause = async (db: D1Database, now: number) => {
  if (await stillRefused(db, now)) await pauseEmail(db, now);
};

interface EmailRequest {
  email: string;
  invite?: string;
  /** Whether an unknown address can get an account, if `signup_mode` allows it. */
  newAccounts: boolean;
  /** The browser cookie, or the request id of an app that can't hold one. */
  browser: string;
  /** Apps get a code to type, since no link can open in them. */
  via: "link" | "app";
}

/**
 * Emails a way in, if the address should get one. Run it after responding and never report the outcome:
 * a different answer, error or delay would reveal who has an account.
 */
export async function emailSignIn(
  env: MailEnv & Pick<Env, "DB">,
  rp: RelyingParty,
  request: EmailRequest,
  now = Date.now(),
): Promise<void> {
  try {
    const email = normalizeEmail(request.email);
    const allowed = await emailPurpose(env.DB, email, request.invite, request.newAccounts, now);
    if (!allowed) return void (await repeatPause(env.DB, now));
    const to = { email, ...allowed };
    // First, so repeated requests stop counting at the same point for a member and a new address.
    const issued = await issueLoginToken(env.DB, to, request.browser, now);
    if (!issued) return log.warn("auth.signin_email_skipped", { reason: "address_rate_limit" });
    const window = allowed.purpose === "signup" ? await claimSignupEmail(env.DB, now) : null;
    if (allowed.purpose === "signup" && !window) {
      // Keep the row for per-address counting, but disable the token and code since no email will go out.
      await env.DB.prepare(
        "UPDATE login_tokens SET used_at = ?, code_hash = NULL, code_expires_at = NULL WHERE token_hash = ?",
      )
        .bind(iso(now), await sha256(issued.token))
        .run();
      await repeatPause(env.DB, now);
      await notifyOperatorOnce(
        env,
        "signup_reserve",
        {
          title: "Sign-ups paused",
          body: "Email usage hit the 75% reserve. New sign-ups are paused until the quota resets; members can still sign in.",
          group: "quota",
          level: "timeSensitive",
          url: "https://dash.cloudflare.com",
        },
        now,
      );
      return log.warn("auth.signup_email_skipped", { reason: "quota_reserve" });
    }
    // Sign-up emails stay out of the members' hourly limit, so a rush of them can't stop members from signing in.
    const mail = async (message: Message) =>
      window
        ? deliver(env, email, message, window, now)
        : sendMail(env, email, message, await signInShare(env.DB, email, now), now);
    if (request.via === "link") {
      const path = to.purpose === "signup" ? "/signup/email" : "/login/email";
      const link = `${rp.origin}${path}#t=${encodeURIComponent(issued.token)}`;
      if (rp.local)
        log.info("auth.local_signin_link", {
          link,
          code: issued.code,
          message: `Sign-in link: ${link} (code: ${issued.code})`,
        });
      else await mail(linkEmail(email, to.purpose, link, issued.code));
    } else {
      if (rp.local) log.info("auth.local_signin_code", { code: issued.code, message: `Sign-in code: ${issued.code}` });
      else await mail(signInCodeEmail(email, to.purpose, issued.code));
    }
  } catch (err) {
    log.error("auth.signin_email_failed", errorFields(err));
  }
}
