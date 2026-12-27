/**
 * Operator push alerts via Bark (hosted api.day.app or a self-hosted Bark Worker).
 * Shared with the backup Worker, so keep it free of app imports.
 * Never include member emails, bag names, or other personal data in payloads.
 */
export interface NotifyEnv {
  /** Full Bark push endpoint including device key, e.g. https://api.day.app/<key>. */
  BARK_URL?: string;
}

export interface OperatorAlert {
  title: string;
  body: string;
  group?: string;
  level?: "active" | "timeSensitive" | "passive";
  url?: string;
}

const TIMEOUT_MS = 5_000;

interface BarkTarget {
  url: string;
  deviceKey?: string;
}

function parseBarkEndpoint(raw: string | undefined): BarkTarget | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return null;
    const path = parsed.pathname.replace(/\/+$/, "");
    if (path.length <= 1) return null;
    // Move single-segment device keys into POST /push JSON so Cloudflare subrequest traces never log the key.
    const singleKey = /^\/([^/]+)$/.exec(path)?.[1];
    if (singleKey && singleKey !== "push") {
      return { url: `${parsed.origin}/push`, deviceKey: decodeURIComponent(singleKey) };
    }
    parsed.pathname = path;
    return { url: parsed.toString() };
  } catch {
    return null;
  }
}

/** Sends a push alert to the operator if BARK_URL is set. Never throws and never logs the endpoint URL. */
export async function notifyOperator(
  env: NotifyEnv,
  alert: OperatorAlert,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const target = parseBarkEndpoint(env.BARK_URL);
  if (!target) return false;
  try {
    const payload = {
      ...(target.deviceKey ? { device_key: target.deviceKey } : {}),
      title: alert.title,
      body: alert.body,
      group: alert.group ?? "offroast",
      level: alert.level ?? "active",
      ...(alert.url ? { url: alert.url } : {}),
    };
    const response = await fetcher(target.url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    if (!response.ok) {
      console.error("Operator alert failed", response.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Operator alert failed", err instanceof Error ? err.name : "error");
    return false;
  }
}

/** Sends a count-only alert when a new account is created. */
export async function notifyNewMember(
  env: NotifyEnv & { DB: D1Database },
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!parseBarkEndpoint(env.BARK_URL)) return false;
  const row = await env.DB.prepare("SELECT count(*) AS n FROM users WHERE id > 0")
    .first<{ n: number }>()
    .catch(() => null);
  const body = row ? `Total accounts: ${row.n}` : "A new account was created.";
  return notifyOperator(env, { title: "New Off Roast sign-up", body, group: "signups" }, fetcher);
}

const ALERT_COOLDOWN_MS = 6 * 3_600_000;

/**
 * Deduplicates recurring operational alerts (like quota pauses) so a burst of requests
 * only pages the operator once per cooldown window.
 */
export async function notifyOperatorOnce(
  env: NotifyEnv & { DB: D1Database },
  key: string,
  alert: OperatorAlert,
  now = Date.now(),
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!parseBarkEndpoint(env.BARK_URL)) return false;
  const settingKey = `bark_alert:${key}`;
  const cutoff = new Date(now - ALERT_COOLDOWN_MS).toISOString();
  const stamp = new Date(now).toISOString();
  const row = await env.DB
    .prepare(
      `INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?)
       ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value
       WHERE settings.value < ?
       RETURNING key`,
    )
    .bind(settingKey, stamp, cutoff)
    .first<{ key: string }>()
    .catch(() => null);
  if (!row) return false;
  return notifyOperator(env, alert, fetcher);
}
