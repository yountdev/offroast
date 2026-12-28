import { base64url } from "../auth/crypto";

export interface ApnsConfig {
  /** The .p8 key from Apple, PEM text. */
  key: string;
  keyId: string;
  teamId: string;
  /** The app's bundle id. */
  topic: string;
}

export type ApnsEnvironment = "sandbox" | "production";

export interface ApnsAlert {
  title: string;
  body: string;
  /** Extra keys for the app, next to `aps`. */
  data?: Record<string, unknown>;
  /** Notifications with the same id replace each other on the device. */
  collapseId?: string;
}

export type ApnsResult = { ok: true } | { ok: false; status: number; reason: string; unregistered: boolean };

const HOSTS: Record<ApnsEnvironment, string> = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
};
// Apple rejects tokens older than an hour and throttles ones refreshed more than every 20 minutes.
const JWT_LIFETIME_MS = 50 * 60_000;
const GONE_REASONS = new Set(["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"]);
const TOKEN_REFRESH_REASONS = new Set(["ExpiredProviderToken", "InvalidProviderToken"]);

export function apnsConfig(
  env: Partial<Record<"APNS_KEY" | "APNS_KEY_ID" | "APNS_TEAM_ID" | "APNS_TOPIC", string>>,
): ApnsConfig | null {
  const { APNS_KEY: key, APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_TOPIC: topic } = env;
  return key && keyId && teamId && topic ? { key, keyId, teamId, topic } : null;
}

const text = (s: string) => base64url(new TextEncoder().encode(s));

function pemToPkcs8(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
}

export const DEFAULT_APNS_TIMEOUT_MS = 5_000;

let cached: { keyId: string; jwt: string; issuedAt: number } | null = null;
let inFlight: { keyId: string; issuedAt: number; promise: Promise<string> } | null = null;

/** The provider token: an ES256 JWT. WebCrypto's ECDSA signature is already the raw r||s form JWS wants. */
export function providerToken(config: ApnsConfig, now = Date.now()): Promise<string> {
  if (cached && cached.keyId === config.keyId && now - cached.issuedAt < JWT_LIFETIME_MS)
    return Promise.resolve(cached.jwt);
  if (inFlight && inFlight.keyId === config.keyId && now - inFlight.issuedAt < JWT_LIFETIME_MS) return inFlight.promise;
  const entry: { keyId: string; issuedAt: number; promise: Promise<string> } = {
    keyId: config.keyId,
    issuedAt: now,
    promise: null as unknown as Promise<string>,
  };
  inFlight = entry;
  entry.promise = (async () => {
    try {
      const key = await crypto.subtle.importKey(
        "pkcs8",
        pemToPkcs8(config.key),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign"],
      );
      const unsigned = `${text(JSON.stringify({ alg: "ES256", kid: config.keyId }))}.${text(JSON.stringify({ iss: config.teamId, iat: Math.floor(now / 1000) }))}`;
      const signature = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        new TextEncoder().encode(unsigned),
      );
      const jwt = `${unsigned}.${base64url(new Uint8Array(signature))}`;
      if (inFlight === entry) cached = { keyId: config.keyId, jwt, issuedAt: now };
      return jwt;
    } finally {
      if (inFlight === entry) inFlight = null;
    }
  })();
  return entry.promise;
}

function invalidateProviderToken(keyId: string, jwt: string) {
  if (cached && cached.keyId === keyId && cached.jwt === jwt) {
    cached = null;
  }
}

export async function sendAlert(
  config: ApnsConfig,
  device: { token: string; environment: ApnsEnvironment },
  alert: ApnsAlert,
  fetcher: typeof fetch = fetch,
  timeoutMs = DEFAULT_APNS_TIMEOUT_MS,
): Promise<ApnsResult> {
  const url = `${HOSTS[device.environment]}/3/device/${device.token}`;
  const body = JSON.stringify({
    aps: { alert: { title: alert.title, body: alert.body }, sound: "default" },
    ...alert.data,
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await providerToken(config);
    const headers: Record<string, string> = {
      authorization: `bearer ${token}`,
      "apns-topic": config.topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
    };
    if (alert.collapseId) headers["apns-collapse-id"] = alert.collapseId;
    const res = await fetcher(url, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: true };
    }
    const reason = ((await res.json().catch(() => null)) as { reason?: string } | null)?.reason ?? `HTTP ${res.status}`;
    if (res.status === 403 && TOKEN_REFRESH_REASONS.has(reason)) {
      invalidateProviderToken(config.keyId, token);
      if (attempt === 0) continue;
    }
    return { ok: false, status: res.status, reason, unregistered: res.status === 410 || GONE_REASONS.has(reason) };
  }
  /* c8 ignore next */
  throw new Error("Unreachable");
}

/** @internal */
export function resetProviderTokenCache() {
  cached = null;
  inFlight = null;
}
