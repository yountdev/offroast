/**
 * Operator push alerts and Live Activities via ActivitySmith.
 * Shared with the backup Worker, so keep it free of app imports.
 * Never include member emails, bag names, or other personal data in payloads or metadata.
 */
export interface NotifyEnv {
  ACTIVITYSMITH_API_KEY?: string;
  ORIGIN?: string;
}

export type AlertMetadata = Record<string, string | number | boolean>;

export interface AlertAction {
  title: string;
  type: "open_url" | "webhook";
  url?: string;
}

export interface OperatorAlert {
  title: string;
  body: string;
  subtitle?: string;
  sound?: string;
  badge?: number;
  redirection?: string;
  /** Defaults to Off Roast's coffee-bean touch icon when ORIGIN is HTTPS. Pass null to omit. */
  icon?: string | null;
  /** Ignored when `actions` is present (ActivitySmith v1 doesn't combine media and actions). */
  media?: string;
  actions?: AlertAction[];
  channels?: string[];
  metadata?: AlertMetadata;
}

export type LiveActivityContent =
  | {
      title: string;
      subtitle?: string;
      type: "segmented_progress";
      current_step: number;
      number_of_steps: number;
      color?: string;
    }
  | { title: string; subtitle?: string; type: "progress"; percentage: number; color?: string }
  | { title: string; subtitle?: string; type: "metrics"; metrics: { label: string; value: number; unit?: string }[] }
  | {
      title: string;
      subtitle?: string;
      type: "timer";
      duration_seconds?: number;
      counts_down?: boolean;
      color?: string;
    };

const API_BASE = "https://activitysmith.com/api";
const TIMEOUT_MS = 5_000;

function apiKey(env: NotifyEnv): string | null {
  const key = env.ACTIVITYSMITH_API_KEY?.trim();
  return key ? key : null;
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

async function callApi(
  key: string,
  path: string,
  method: "POST" | "PUT" | "DELETE",
  body: object | undefined,
  fetcher: typeof fetch,
): Promise<boolean> {
  try {
    const response = await fetcher(`${API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body ? { "Content-Type": "application/json; charset=utf-8" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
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

/** Sends a push alert to the operator if ACTIVITYSMITH_API_KEY is set. Never throws and never logs the key. */
export async function notifyOperator(
  env: NotifyEnv,
  alert: OperatorAlert,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const key = apiKey(env);
  if (!key) return false;
  const icon = alert.icon === null ? undefined : (alert.icon ?? defaultIcon(env.ORIGIN));
  const redirection = httpsUrl(alert.redirection);
  const hasActions = !!alert.actions?.length;
  const payload = {
    title: alert.title,
    message: alert.body,
    ...(alert.subtitle ? { subtitle: alert.subtitle } : {}),
    ...(icon ? { icon } : {}),
    ...(alert.sound ? { sound: alert.sound } : {}),
    ...(alert.badge !== undefined ? { badge: alert.badge } : {}),
    ...(redirection ? { redirection } : {}),
    ...(!hasActions && alert.media ? { media: alert.media } : {}),
    ...(hasActions ? { actions: alert.actions } : {}),
    ...(alert.channels?.length ? { target: { channels: alert.channels } } : {}),
    ...(alert.metadata && Object.keys(alert.metadata).length ? { metadata: alert.metadata } : {}),
  };
  return callApi(key, "/push-notification", "POST", payload, fetcher);
}

/** Starts or updates a Live Activity stream. Never throws. */
export async function updateLiveActivity(
  env: NotifyEnv,
  streamKey: string,
  contentState: LiveActivityContent,
  metadata?: AlertMetadata,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const key = apiKey(env);
  if (!key) return false;
  const payload = {
    content_state: contentState,
    ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
  };
  return callApi(key, `/live-activity/stream/${encodeURIComponent(streamKey)}`, "PUT", payload, fetcher);
}

/** Ends a Live Activity stream. Never throws. */
export async function endLiveActivity(
  env: NotifyEnv,
  streamKey: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const key = apiKey(env);
  if (!key) return false;
  return callApi(key, `/live-activity/stream/${encodeURIComponent(streamKey)}`, "DELETE", undefined, fetcher);
}

/** Sends a count-only alert with structured metadata when a new account is created. */
export async function notifyNewMember(
  env: NotifyEnv & { DB: D1Database },
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!apiKey(env)) return false;
  const [usersRow, modeRow] = await Promise.all([
    env.DB.prepare("SELECT count(*) AS n FROM users WHERE id > 0")
      .first<{ n: number }>()
      .catch(() => null),
    env.DB.prepare("SELECT value FROM settings WHERE user_id = 0 AND key = 'signup_mode'")
      .first<{ value: string }>()
      .catch(() => null),
  ]);
  const count = usersRow?.n;
  const signupMode = modeRow?.value ?? "closed";
  return notifyOperator(
    env,
    {
      title: "New Off Roast sign-up",
      body: count ? `Account #${count} joined Off Roast.` : "A new account was created.",
      sound: "pop",
      redirection: env.ORIGIN,
      metadata: {
        ...(count !== undefined ? { total_accounts: count } : {}),
        signup_mode: signupMode,
      },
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
  if (!apiKey(env)) return false;
  const settingKey = `operator_alert:${key}`;
  const cutoff = new Date(now - ALERT_COOLDOWN_MS).toISOString();
  const stamp = new Date(now).toISOString();
  let claimed = false;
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
    claimed = true;
  } catch (err) {
    console.error("Operator alert cooldown failed", err instanceof Error ? err.message : "error");
  }
  const sent = await notifyOperator(env, alert, fetcher);
  if (!sent && claimed) {
    try {
      await env.DB.prepare("DELETE FROM settings WHERE user_id = 0 AND key = ? AND value = ?")
        .bind(settingKey, stamp)
        .run();
    } catch (err) {
      console.error("Operator alert cooldown cleanup failed", err instanceof Error ? err.message : "error");
    }
  }
  return sent;
}
