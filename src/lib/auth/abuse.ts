import { errorFields, log } from "../log";
import { TURNSTILE_ACTION } from "../turnstile";
import type { RelyingParty } from "./config";
import { sha256 } from "./crypto";

type LimiterEnv = Pick<Env, "SIGN_IN_LIMITER" | "EMAIL_LIMITER" | "VERIFY_LIMITER">;

const networkKey = (request: Request) => sha256(networkOf(request.headers.get("cf-connecting-ip") ?? "unknown"));

/** One IPv6 customer usually holds a whole /64, so those addresses count as one. */
export function networkOf(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups =
    tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":");
}

export type SignInLimitKind = "email" | "passkey" | "verify";

/** Approximate and per location. The limits per address in email-link.ts are the exact ones. */
export async function withinSignInLimit(env: LimiterEnv, request: Request, kind: SignInLimitKind): Promise<boolean> {
  // Tighter for email (uses quota), looser for verify so mistyped codes aren't blocked.
  const limiter = kind === "email" ? env.EMAIL_LIMITER : kind === "verify" ? env.VERIFY_LIMITER : env.SIGN_IN_LIMITER;
  const { success } = await limiter.limit({ key: `${kind}:${await networkKey(request)}` });
  return success;
}

/** The same for every address. */
export const TOO_MANY_TRIES: Record<SignInLimitKind, string> = {
  passkey: "Too many tries. Wait a minute and try again.",
  email: "Too many tries from your network. Wait a minute and try again.",
  verify: "Too many tries. Wait a minute and try again.",
};

const TURNSTILE_SERVER_ERRORS = new Set([
  "missing-input-secret",
  "invalid-input-secret",
  "bad-request",
  "internal-error",
]);

/** Checks that a Turnstile token came from this site's sign-in form. Only local development can go without a secret. */
export async function passesTurnstile(
  secret: string | undefined,
  token: string | undefined,
  rp: Pick<RelyingParty, "origins" | "local">,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!secret) {
    if (!rp.local) log.error("turnstile.missing_secret", { reason: "TURNSTILE_SECRET_KEY is not set" });
    return rp.local;
  }
  if (!token) return false;
  try {
    const res = await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      log.error("turnstile_check_failed_http", { status: res.status });
      return false;
    }
    const {
      success,
      hostname,
      action,
      "error-codes": errorCodes,
    } = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      action?: string;
      "error-codes"?: string[];
    };
    if (success !== true) {
      const codes = Array.isArray(errorCodes) ? errorCodes : [];
      if (codes.some((code) => TURNSTILE_SERVER_ERRORS.has(code))) {
        log.error("turnstile_check_failed", { codes });
      } else {
        log.warn("turnstile_token_rejected", { codes });
      }
      return false;
    }
    const ours = action === TURNSTILE_ACTION && rp.origins.some((origin) => new URL(origin).hostname === hostname);
    if (!ours) log.warn("turnstile.token_refused", { reason: "wrong_site_or_form" });
    return ours;
  } catch (err) {
    log.error("turnstile.verify_failed", errorFields(err));
    return false;
  }
}
