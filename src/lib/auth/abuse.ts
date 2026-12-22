import { sha256 } from "./crypto";

type LimiterEnv = Pick<Env, "SIGN_IN_LIMITER">;

const networkKey = (request: Request) => sha256(networkOf(request.headers.get("cf-connecting-ip") ?? "unknown"));

/** One IPv6 customer usually holds a whole /64, so those addresses count as one. */
export function networkOf(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

/** Approximate and per location. The limits per address in email-link.ts are the exact ones. */
export async function withinSignInLimit(env: LimiterEnv, request: Request, kind: "email" | "passkey"): Promise<boolean> {
  const { success } = await env.SIGN_IN_LIMITER.limit({ key: `${kind}:${await networkKey(request)}` });
  return success;
}

/** Tighter, since a sign-up email can go to anyone. */
export async function withinSignupLimit(env: Pick<Env, "SIGN_UP_LIMITER">, request: Request): Promise<boolean> {
  return (await env.SIGN_UP_LIMITER.limit({ key: await networkKey(request) })).success;
}

/** Checks a Turnstile token. Skipped where no secret is set, such as local development. */
export async function passesTurnstile(secret: string | undefined, token: string | undefined, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!secret) return true;
  if (!token) return false;
  try {
    const res = await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
    });
    return ((await res.json()) as { success?: boolean }).success === true;
  } catch (err) {
    console.error("Turnstile check failed", err instanceof Error ? err.message : err);
    return false;
  }
}
