/**
 * Operator push alerts via Bark (hosted api.day.app or a self-hosted Bark Worker).
 * Shared with the backup Worker, so keep it free of app imports.
 * Never include member emails, bag names, or other personal data in payloads.
 */
import { errorFields, log } from "./log";

export interface NotifyEnv {
  /** Full Bark push endpoint including device key, e.g. https://api.day.app/<key>. */
  BARK_URL?: string;
  ORIGIN?: string;
}

export interface OperatorAlert {
  title: string;
  body: string;
  group?: string;
  level?: "active" | "timeSensitive" | "passive";
  url?: string;
  /** Defaults to Off Roast's coffee-bean touch icon when ORIGIN is HTTPS. Pass null to omit. */
  icon?: string | null;
}

const TIMEOUT_MS = 5_000;

interface BarkTarget {
  url: string;
  deviceKey?: string;
}

function parseBarkEndpoint(raw: string | undefined): BarkTarget | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      log.warn("notify.invalid_bark_url", { reason: "non_https_protocol" });
      return null;
    }
    const path = parsed.pathname.replace(/\/+$/, "");
    if (path.length <= 1) {
      log.warn("notify.invalid_bark_url", { reason: "missing_key_path" });
      return null;
    }
    // Move single-segment device keys into POST /push JSON so Cloudflare subrequest traces never log the key.
    const singleKey = /^\/([^/]+)$/.exec(path)?.[1];
    if (singleKey && singleKey !== "push") {
      return { url: `${parsed.origin}/push`, deviceKey: decodeURIComponent(singleKey) };
    }
    parsed.pathname = path;
    return { url: parsed.toString() };
  } catch {
    log.warn("notify.invalid_bark_url", { reason: "invalid_url" });
    return null;
  }
}

function httpsOrigin(origin: string | undefined): string | undefined {
  const first = origin?.split(",")[0]?.trim();
  if (!first) return undefined;
  try {
    const parsed = new URL(first);
    return parsed.protocol === "https:" ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

function httpsUrl(raw: string | undefined): string | undefined {
  const first = raw?.split(",")[0]?.trim();
  if (!first) return undefined;
  try {
    const parsed = new URL(first);
    return parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function defaultIcon(origin: string | undefined): string | undefined {
  const base = httpsOrigin(origin);
  return base ? `${base}/brand/touch-icon.png` : undefined;
}

/** Sends a push alert to the operator if BARK_URL is set. Never throws and never logs the endpoint URL or key. */
export async function notifyOperator(
  env: NotifyEnv,
  alert: OperatorAlert,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const target = parseBarkEndpoint(env.BARK_URL);
  if (!target) return false;
  const icon = alert.icon === null ? undefined : (httpsUrl(alert.icon) ?? defaultIcon(env.ORIGIN));
  const url = httpsUrl(alert.url);
  const secrets = target.deviceKey ? [target.url, target.deviceKey] : [target.url];
  try {
    const payload = {
      ...(target.deviceKey ? { device_key: target.deviceKey } : {}),
      title: alert.title,
      body: alert.body,
      group: alert.group ?? "offroast",
      level: alert.level ?? "active",
      ...(icon ? { icon } : {}),
      ...(url ? { url } : {}),
    };
    const response = await fetcher(target.url, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    if (!response.ok) {
      log.error("notify.request_failed", { status: response.status });
      return false;
    }
    return true;
  } catch (err) {
    log.error("notify.request_error", errorFields(err, secrets));
    return false;
  }
}

/** Sends a count-only alert when a new account is created. */
export async function notifyNewMember(
  env: NotifyEnv & { DB: D1Database },
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!parseBarkEndpoint(env.BARK_URL)) return false;
  let count: number | undefined;
  try {
    const row = await env.DB.prepare("SELECT count(*) AS n FROM users WHERE id > 0").first<{ n: number }>();
    count = row?.n;
  } catch (err) {
    log.error("notify.member_count_failed", errorFields(err));
  }
  return notifyOperator(
    env,
    {
      title: "New Off Roast sign-up",
      body: count ? `Account #${count} joined Off Roast.` : "A new account was created.",
      group: "signups",
      url: env.ORIGIN,
    },
    fetcher,
  );
}

/** Sends an alert when an account enters the 7-day deletion grace period. */
export function notifyDeletionScheduled(env: NotifyEnv, fetcher: typeof fetch = fetch): Promise<boolean> {
  return notifyOperator(
    env,
    {
      title: "Account deletion scheduled",
      body: "An account entered the 7-day deletion grace period.",
      group: "accounts",
      url: env.ORIGIN,
    },
    fetcher,
  );
}

/** Sends an alert when a member cancels a pending account deletion. */
export function notifyDeletionCancelled(env: NotifyEnv, fetcher: typeof fetch = fetch): Promise<boolean> {
  return notifyOperator(
    env,
    {
      title: "Account deletion cancelled",
      body: "A member chose to keep their account.",
      group: "accounts",
      url: env.ORIGIN,
    },
    fetcher,
  );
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
  const settingKey = `operator_alert:${key}`;
  const cutoff = new Date(now - ALERT_COOLDOWN_MS).toISOString();
  const stamp = new Date(now).toISOString();
  try {
    const row = await env.DB.prepare(
      `INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?)
         ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value
         WHERE settings.value < ?
         RETURNING key`,
    )
      .bind(settingKey, stamp, cutoff)
      .first<{ key: string }>();
    if (!row) return false;
  } catch (err) {
    log.error("operator_alert_cooldown_failed", errorFields(err));
    return false;
  }
  const sent = await notifyOperator(env, alert, fetcher);
  if (!sent) {
    try {
      await env.DB.prepare("DELETE FROM settings WHERE user_id = 0 AND key = ? AND value = ?")
        .bind(settingKey, stamp)
        .run();
    } catch (err) {
      log.error("operator_alert_cooldown_cleanup_failed", errorFields(err));
    }
  }
  return sent;
}
