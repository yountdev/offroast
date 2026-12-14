import type { AstroCookies } from "astro";
import { randomToken, sha256 } from "./crypto";
import { HOUR, MINUTE, iso } from "./time";

const TOKEN_TTL = 15 * MINUTE;
const CODE_TTL = 10 * MINUTE;
const MAX_PER_HOUR = 5;
const MAX_CODE_ATTEMPTS = 5;
export const LOGIN_COOKIE = "__Host-coffee_login";
// No 0/O, 1/I/L, so a code reads the same on any screen.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;

export async function issueLoginToken(db: D1Database, browser: string, now = Date.now()): Promise<string | null> {
  const recent = await db
    .prepare("SELECT COUNT(*) AS n FROM login_tokens WHERE created_at > ?")
    .bind(iso(now - HOUR))
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_PER_HOUR) return null;

  const token = randomToken();
  await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE created_at < ?").bind(iso(now - 24 * HOUR)),
    db
      .prepare("INSERT INTO login_tokens (token_hash, created_at, expires_at, browser_hash) VALUES (?, ?, ?, ?)")
      .bind(await sha256(token), iso(now), iso(now + TOKEN_TTL), await sha256(browser)),
  ]);
  return token;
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
    .prepare("SELECT browser_hash FROM login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
    .bind(await sha256(token), iso(now))
    .first<{ browser_hash: string | null }>();
  if (!row) return "expired";
  return browser && row.browser_hash === (await sha256(browser)) ? "same-browser" : "other-browser";
}

export async function consumeLoginToken(db: D1Database, token: string, browser: string | undefined, now = Date.now()): Promise<boolean> {
  if (!browser) return false;
  const result = await db
    .prepare("UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND browser_hash = ? AND used_at IS NULL AND expires_at > ?")
    .bind(iso(now), await sha256(token), await sha256(browser), iso(now))
    .run();
  return result.meta.changes === 1;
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

export type CodeResult = "ok" | "wrong" | "expired";

export async function redeemLoginCode(db: D1Database, input: string, browser: string | undefined, now = Date.now()): Promise<CodeResult> {
  if (!browser) return "expired";
  const browserHash = await sha256(browser);
  const row = await db
    .prepare(
      `SELECT token_hash, code_hash FROM login_tokens
        WHERE browser_hash = ? AND used_at IS NULL AND expires_at > ? AND code_hash IS NOT NULL
          AND code_expires_at > ? AND code_attempts < ?
        ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(browserHash, iso(now), iso(now), MAX_CODE_ATTEMPTS)
    .first<{ token_hash: string; code_hash: string }>();
  if (!row) return "expired";
  const code = normalizeCode(input);
  if (code.length === CODE_LENGTH && (await sha256(code)) === row.code_hash) {
    const used = await db
      .prepare("UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL")
      .bind(iso(now), row.token_hash)
      .run();
    return used.meta.changes === 1 ? "ok" : "expired";
  }
  await db.prepare("UPDATE login_tokens SET code_attempts = code_attempts + 1 WHERE token_hash = ?").bind(row.token_hash).run();
  return "wrong";
}

export async function sendLoginEmail(env: Env, link: string) {
  await env.EMAIL.send({
    from: { email: env.MAIL_FROM, name: "Off Roast" },
    to: env.OWNER_EMAIL,
    subject: "Sign in to Off Roast",
    text: [
      "Open this link to sign in to Off Roast. It works once and expires in 15 minutes.",
      "",
      link,
      "",
      "If it opens in a different browser from the one where you asked, it shows a code to type there instead.",
      "",
      "If you didn't ask for this, you can ignore it.",
    ].join("\n"),
  });
}

/**
 * Sign-in for apps that can't hold a cookie: the app keeps `request` (in place of the browser cookie)
 * and the email carries a code to type in, so no link has to open in the app.
 */
export async function issueAppLoginCode(db: D1Database, request: string, now = Date.now()): Promise<string | null> {
  const token = await issueLoginToken(db, request, now);
  return token ? issueLoginCode(db, token, now) : null;
}

export async function sendLoginCodeEmail(env: Env, code: string) {
  await env.EMAIL.send({
    from: { email: env.MAIL_FROM, name: "Off Roast" },
    to: env.OWNER_EMAIL,
    subject: `Off Roast sign-in code: ${code}`,
    text: [
      `Type this code in the Off Roast app to sign in: ${code}`,
      "",
      "It works once and expires in 10 minutes.",
      "",
      "If you didn't ask for this, you can ignore it.",
    ].join("\n"),
  });
}
