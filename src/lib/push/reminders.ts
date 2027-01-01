import { bagFullTitle, type BagTitleFields } from "../../shared/bag-title";
import { sha256 } from "../auth/crypto";
import { iso } from "../auth/time";
import { runWithConcurrency } from "../concurrency";
import { loadCollection, type Bag } from "../db/bags";
import { LIMITS } from "../limits";
import { errorFields, log } from "../log";
import { DEFAULT_APNS_TIMEOUT_MS, sendAlert, type ApnsAlert, type ApnsConfig, type ApnsEnvironment } from "./apns";
import { localHourIn, todayIn } from "../../shared/dates";

export type ReminderKind = "ready" | "freeze" | "fading";

export interface Reminder {
  bag_id: number;
  kind: ReminderKind;
  title: string;
  body: string;
}

/** More reminders than this on one day go out as a single summary. */
export const SUMMARY_AFTER = 3;

type ReminderBag = Pick<Bag, "id" | "state" | "rest" | "days_rested"> & BagTitleFields;

const label = (bag: ReminderBag, coffeeNameEnabled = true) => bagFullTitle(bag, coffeeNameEnabled);

/** Picks each bag's reminder for today, skipping any it already got. Rest settings that are off give no status, so nothing. */
export function planReminders(
  bags: readonly ReminderBag[],
  alreadySent: ReadonlySet<string>,
  coffeeNameEnabled = true,
): Reminder[] {
  const out: Reminder[] = [];
  for (const bag of bags) {
    const rest = bag.rest;
    if (!rest || (bag.state !== "sealed" && bag.state !== "open")) continue;
    const days = bag.days_rested ?? 0;
    let reminder: Omit<Reminder, "bag_id"> | null = null;
    if (rest.alert === "fading") {
      reminder = {
        kind: "fading",
        title: `Past peak window: ${label(bag, coffeeNameEnabled)}`,
        body: `Day ${days}. The estimated window ended at day ${rest.window.peak_end}.`,
      };
    } else if (rest.alert === "freeze") {
      reminder = {
        kind: "freeze",
        title: `In peak window: ${label(bag, coffeeNameEnabled)}`,
        body: `Estimated to run until about day ${rest.window.peak_end}.`,
      };
    } else if (rest.stage === "ready" && bag.state === "sealed") {
      reminder = {
        kind: "ready",
        title: `Ready: ${label(bag, coffeeNameEnabled)}`,
        body: `Rested ${days} days. The estimated peak window starts around day ${rest.window.peak_start}.`,
      };
    }
    if (reminder && !alreadySent.has(`${bag.id}:${reminder.kind}`)) out.push({ bag_id: bag.id, ...reminder });
  }
  return out;
}

/** Each alert with the reminders it carries, so only delivered ones are recorded. */
export function plannedAlerts(reminders: readonly Reminder[]): { alert: ApnsAlert; covers: readonly Reminder[] }[] {
  if (reminders.length > SUMMARY_AFTER) {
    const alert = {
      title: `Rest updates for ${reminders.length} bags`,
      body: reminders.map((r) => r.title).join("\n"),
      collapseId: "rest-summary",
    };
    return [{ alert, covers: reminders }];
  }
  return reminders.map((r) => ({
    alert: { title: r.title, body: r.body, data: { bag_id: r.bag_id, kind: r.kind }, collapseId: `rest-${r.bag_id}` },
    covers: [r],
  }));
}

interface DeviceRow {
  user_id: number;
  time_zone: string;
  token: string;
  environment: ApnsEnvironment;
}

const REMIND_AT = 9;

function safeLocalHour(timeZone: string, now: number): number | null {
  if (typeof timeZone !== "string" || !timeZone) return null;
  try {
    return localHourIn(timeZone, now);
  } catch (err: unknown) {
    if (err instanceof RangeError) return null;
    throw err;
  }
}

export interface SendRestRemindersOptions {
  /** Max users processed concurrently. Defaults to 4. */
  userConcurrency?: number;
  /** Max concurrent outbound APNs requests across the run. Defaults to 5 (under Cloudflare's 6-connection limit). */
  apnsConcurrency?: number;
  /** Per-request APNs timeout in ms. Defaults to DEFAULT_APNS_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Max attempts for persisting post-delivery D1 writes. Defaults to 3. */
  persistAttempts?: number;
  /** Base backoff delay in ms between D1 write retry attempts. Defaults to 100. */
  persistRetryDelayMs?: number;
  /** Defensive cap on devices targeted per user. Defaults to LIMITS.devicesPerUser. */
  maxDevicesPerUser?: number;
}

const DEFAULT_USER_CONCURRENCY = 4;
const DEFAULT_APNS_CONCURRENCY = 5;
const DEFAULT_PERSIST_ATTEMPTS = 3;
const DEFAULT_PERSIST_RETRY_DELAY_MS = 100;
const DELETE_CHUNK_SIZE = 50;

function createLimiter(limit: number) {
  const cap = Math.max(1, limit);
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= cap) {
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

async function batchWithRetry(
  db: D1Database,
  writes: D1PreparedStatement[],
  attempts: number,
  retryDelayMs: number,
): Promise<boolean> {
  const maxAttempts = Math.max(1, attempts);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await db.batch(writes);
      return true;
    } catch (err: unknown) {
      if (attempt === maxAttempts) {
        log.error("failed_to_persist_rest_reminder_writes", errorFields(err));
        return false;
      }
      if (retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
      }
    }
  }
  return false;
}

/** Runs hourly and sends rest reminders wherever it's now 9 AM. A reminder counts as sent once any device takes its alert. */
export async function sendRestReminders(
  db: D1Database,
  config: ApnsConfig,
  now = Date.now(),
  fetcher: typeof fetch = fetch,
  options: SendRestRemindersOptions = {},
) {
  const userConcurrency = options.userConcurrency ?? DEFAULT_USER_CONCURRENCY;
  const apnsConcurrency = options.apnsConcurrency ?? DEFAULT_APNS_CONCURRENCY;
  const timeoutMs = options.timeoutMs ?? DEFAULT_APNS_TIMEOUT_MS;
  const persistAttempts = options.persistAttempts ?? DEFAULT_PERSIST_ATTEMPTS;
  const persistRetryDelayMs = options.persistRetryDelayMs ?? DEFAULT_PERSIST_RETRY_DELAY_MS;
  const maxDevicesPerUser = Math.max(1, options.maxDevicesPerUser ?? LIMITS.devicesPerUser);

  const { results } = await db
    .prepare(
      "SELECT s.user_id, u.time_zone, d.token, d.environment FROM devices d JOIN sessions s ON s.id_hash = d.session_hash JOIN users u ON u.id = s.user_id WHERE s.expires_at > ? ORDER BY d.last_seen_at DESC, d.token DESC",
    )
    .bind(iso(now))
    .all<DeviceRow>();
  const devices: DeviceRow[] = [];
  let invalidTimeZones = 0;
  for (const d of results) {
    const hour = safeLocalHour(d.time_zone, now);
    if (hour === null) {
      invalidTimeZones++;
      log.error("invalid_time_zone_for_rest_reminders", { timeZone: d.time_zone });
      continue;
    }
    if (hour === REMIND_AT) devices.push(d);
  }
  const users = [...Map.groupBy(devices, (d) => d.user_id)].map(
    ([userId, own]) => [userId, own.slice(0, maxDevicesPerUser)] as const,
  );
  const totals = {
    devices: users.reduce((sum, [, own]) => sum + own.length, 0),
    reminders: 0,
    delivered: 0,
    invalidTimeZones,
    failedUsers: 0,
    failedDeliveries: 0,
    unregisteredDevices: 0,
    persistFailures: 0,
  };
  const limitApns = createLimiter(apnsConcurrency);

  await runWithConcurrency(users, userConcurrency, async ([userId, own]) => {
    // One user's failure shouldn't cost the others their reminders.
    const userHash = (await sha256(String(userId))).slice(0, 12);
    let outcome: Awaited<ReturnType<typeof remindUser>>;
    try {
      const today = todayIn(own[0].time_zone, new Date(now));
      outcome = await remindUser(db, userId, userHash, own, config, today, fetcher, {
        apnsConcurrency,
        limitApns,
        timeoutMs,
        persistAttempts,
        persistRetryDelayMs,
      });
    } catch (err: unknown) {
      totals.failedUsers++;
      log.error("reminders.user_failed", { userHash, ...errorFields(err) });
      return;
    }
    totals.reminders += outcome.reminders;
    totals.delivered += outcome.delivered;
    totals.failedDeliveries += outcome.failedDeliveries;
    totals.unregisteredDevices += outcome.unregisteredDevices;
    totals.persistFailures += outcome.persistFailures;
  });

  return totals;
}

async function remindUser(
  db: D1Database,
  userId: number,
  userHash: string,
  devices: DeviceRow[],
  config: ApnsConfig,
  today: string,
  fetcher: typeof fetch,
  delivery: {
    apnsConcurrency: number;
    limitApns: <T>(fn: () => Promise<T>) => Promise<T>;
    timeoutMs: number;
    persistAttempts: number;
    persistRetryDelayMs: number;
  },
) {
  const [{ bags, settings }, sentRows] = await Promise.all([
    loadCollection(db, userId, today, "active"),
    db
      .prepare("SELECT bag_id, kind FROM notifications_sent WHERE user_id = ?")
      .bind(userId)
      .all<{ bag_id: number; kind: ReminderKind }>(),
  ]);
  const reminders = planReminders(
    bags,
    new Set(sentRows.results.map((r) => `${r.bag_id}:${r.kind}`)),
    settings.coffee_name_enabled,
  );
  if (!reminders.length) {
    return { reminders: 0, delivered: 0, failedDeliveries: 0, unregisteredDevices: 0, persistFailures: 0 };
  }

  let delivered = 0;
  let failedDeliveries = 0;
  const sent = new Set<Reminder>();
  const gone: string[] = [];
  const planned = plannedAlerts(reminders);
  await runWithConcurrency(devices, delivery.apnsConcurrency, async (device) => {
    for (const { alert, covers } of planned) {
      const res = await delivery
        .limitApns(() => sendAlert(config, device, alert, fetcher, delivery.timeoutMs))
        .catch((err: unknown) => {
          log.error("reminders.apns_send_failed", {
            userHash,
            environment: device.environment,
            ...errorFields(err),
          });
          return null;
        });
      if (res?.ok) {
        delivered++;
        for (const r of covers) sent.add(r);
      } else if (res?.unregistered) {
        gone.push(device.token);
        break;
      } else {
        failedDeliveries++;
        if (!res) continue;
        log.error("reminders.apns_rejected", {
          userHash,
          environment: device.environment,
          status: res.status,
          reason: res.reason,
        });
      }
    }
  });

  // Saved per user, so one user's failed write doesn't cost the others their records.
  const writes = [...sent].map((r) =>
    db
      .prepare(
        "INSERT OR IGNORE INTO notifications_sent (user_id, bag_id, kind, sent_on) SELECT user_id, id, ?, ? FROM bags WHERE user_id = ? AND id = ?",
      )
      .bind(r.kind, today, userId, r.bag_id),
  );
  if (gone.length) {
    const deleteStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < gone.length; i += DELETE_CHUNK_SIZE) {
      const chunk = gone.slice(i, i + DELETE_CHUNK_SIZE);
      deleteStmts.push(
        db.prepare(`DELETE FROM devices WHERE token IN (${chunk.map(() => "?").join(", ")})`).bind(...chunk),
      );
    }
    writes.unshift(...deleteStmts);
  }
  let persistFailures = 0;
  if (writes.length) {
    const persisted = await batchWithRetry(db, writes, delivery.persistAttempts, delivery.persistRetryDelayMs);
    if (!persisted) {
      persistFailures++;
      log.error("unpersisted_rest_reminder_writes", {
        userHash,
        reminders: [...sent].map((r) => `${r.bag_id}:${r.kind}`),
        unregisteredDevices: gone.length,
      });
    }
  }
  return {
    reminders: reminders.length,
    delivered,
    failedDeliveries,
    unregisteredDevices: gone.length,
    persistFailures,
  };
}
