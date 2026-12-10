import { randomToken, sha256 } from "./crypto";
import { HOUR, MINUTE, iso } from "./time";

const TOKEN_TTL = 15 * MINUTE;
const MAX_PER_HOUR = 5;

export async function issueLoginToken(db: D1Database, now = Date.now()): Promise<string | null> {
  const recent = await db
    .prepare("SELECT COUNT(*) AS n FROM login_tokens WHERE created_at > ?")
    .bind(iso(now - HOUR))
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_PER_HOUR) return null;

  const token = randomToken();
  await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE created_at < ?").bind(iso(now - 24 * HOUR)),
    db
      .prepare("INSERT INTO login_tokens (token_hash, created_at, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256(token), iso(now), iso(now + TOKEN_TTL)),
  ]);
  return token;
}

export async function consumeLoginToken(db: D1Database, token: string, now = Date.now()): Promise<boolean> {
  const result = await db
    .prepare("UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
    .bind(iso(now), await sha256(token), iso(now))
    .run();
  return result.meta.changes === 1;
}

export async function sendLoginEmail(env: Env, link: string) {
  await env.EMAIL.send({
    from: { email: env.MAIL_FROM, name: "Coffee" },
    to: env.OWNER_EMAIL,
    subject: "Sign in to Coffee",
    text: [
      "Open this link to sign in to Coffee. It works once and expires in 15 minutes.",
      "",
      link,
      "",
      "If you didn't ask for this, you can ignore it.",
    ].join("\n"),
  });
}
