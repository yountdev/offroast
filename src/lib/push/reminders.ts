import { bagTitle, type BagTitleFields } from "../../shared/bag-title";
import { iso } from "../auth/time";
import { loadCollection, type Bag } from "../db/bags";
import { DEFAULT_APNS_TIMEOUT_MS, sendAlert, type ApnsAlert, type ApnsConfig, type ApnsEnvironment } from "./apns";
import { todayIn } from "../../shared/dates";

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

const label = (bag: ReminderBag, coffeeNameEnabled = true) => {
  const title = bagTitle(bag, coffeeNameEnabled);
  const roaster = typeof bag.roaster === "string" ? bag.roaster.trim() : bag.roaster?.name.trim() ?? "";
  return roaster && title !== roaster ? `${roaster} ${title}` : title;
};

/** Picks each bag's reminder for today, skipping any it already got. Rest settings that are off give no status, so nothing. */
export function planReminders(bags: readonly ReminderBag[], alreadySent: ReadonlySet<string>, coffeeNameEnabled = true): Reminder[] {
  const out: Reminder[] = [];
  for (const bag of bags) {
    const rest = bag.rest;
    if (!rest || (bag.state !== "sealed" && bag.state !== "open")) continue;
    const days = bag.days_rested ?? 0;
    let reminder: Omit<Reminder, "bag_id"> | null = null;
    if (rest.alert === "fading") {
      reminder = { kind: "fading", title: `Past peak window: ${label(bag, coffeeNameEnabled)}`, body: `Day ${days}. The estimated window ended at day ${rest.window.peak_end}.` };
    } else if (rest.alert === "freeze") {
      reminder = { kind: "freeze", title: `In peak window: ${label(bag, coffeeNameEnabled)}`, body: `Estimated to run until about day ${rest.window.peak_end}.` };
    } else if (rest.stage === "ready" && bag.state === "sealed") {
      reminder = { kind: "ready", title: `Ready: ${label(bag, coffeeNameEnabled)}`, body: `Rested ${days} days. The estimated peak window starts around day ${rest.window.peak_start}.` };
    }
    if (reminder && !alreadySent.has(`${bag.id}:${reminder.kind}`)) out.push({ bag_id: bag.id, ...reminder });
  }
  return out;
}

export function alertsFor(reminders: readonly Reminder[]): ApnsAlert[] {
  return plannedAlerts(reminders).map((p) => p.alert);
}

/** Each alert with the reminders it carries, so only delivered ones are recorded. */
function plannedAlerts(reminders: readonly Reminder[]): { alert: ApnsAlert; covers: readonly Reminder[] }[] {
  if (reminders.length > SUMMARY_AFTER) {
    const alert = { title: `Rest updates for ${reminders.length} bags`, body: reminders.map((r) => r.title).join("\n"), collapseId: "rest-summary" };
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
const localHour = (timeZone: string, now: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));

export interface SendRestRemindersOptions {
  /** Max users processed concurrently. Defaults to 4. */
  userConcurrency?: number;
  /** Max concurrent outbound APNs requests across the run. Defaults to 5 (under Cloudflare's 6-connection limit). */
  apnsConcurrency?: number;
  /** Per-request APNs timeout in ms. Defaults to DEFAULT_APNS_TIMEOUT_MS. */
  timeoutMs?: number;
}

const DEFAULT_USER_CONCURRENCY = 4;
const DEFAULT_APNS_CONCURRENCY = 5;
const DELETE_CHUNK_SIZE = 50;
const BATCH_CHUNK_SIZE = 100;

async function runWithConcurrency<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) return;
  const cap = Math.max(1, Math.min(limit, items.length));
  let index = 0;
  await Promise.all(
    Array.from({ length: cap }, async () => {
      while (index < items.length) {
        const current = items[index++];
        await worker(current);
      }
    }),
  );
}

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

interface SentRecord {
  userId: number;
  bagId: number;
  kind: ReminderKind;
  today: string;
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

  const { results } = await db
    .prepare("SELECT s.user_id, u.time_zone, d.token, d.environment FROM devices d JOIN sessions s ON s.id_hash = d.session_hash JOIN users u ON u.id = s.user_id WHERE s.expires_at > ?")
    .bind(iso(now))
    .all<DeviceRow>();
  const devices = results.filter((d) => localHour(d.time_zone, now) === REMIND_AT);
  const totals = { devices: devices.length, reminders: 0, delivered: 0 };
  const users = [...Map.groupBy(devices, (d) => d.user_id)];
  const limitApns = createLimiter(apnsConcurrency);
  const allGone = new Set<string>();
  const allSent: SentRecord[] = [];

  await runWithConcurrency(users, userConcurrency, async ([userId, own]) => {
    // One user's failure shouldn't cost the others their reminders.
    const today = todayIn(own[0].time_zone, new Date(now));
    const outcome = await remindUser(db, userId, own, config, today, fetcher, { apnsConcurrency, limitApns, timeoutMs }).catch((err: unknown) => {
      console.error("Rest reminders failed for a user", err instanceof Error ? err.message : err);
      return null;
    });
    if (!outcome) return;
    totals.reminders += outcome.reminders;
    totals.delivered += outcome.delivered;
    for (const token of outcome.gone) allGone.add(token);
    for (const r of outcome.sent) allSent.push({ userId, bagId: r.bag_id, kind: r.kind, today });
  });

  const writes: D1PreparedStatement[] = [];
  const goneTokens = [...allGone];
  for (let i = 0; i < goneTokens.length; i += DELETE_CHUNK_SIZE) {
    const chunk = goneTokens.slice(i, i + DELETE_CHUNK_SIZE);
    writes.push(db.prepare(`DELETE FROM devices WHERE token IN (${chunk.map(() => "?").join(", ")})`).bind(...chunk));
  }
  for (const r of allSent) {
    writes.push(
      db.prepare("INSERT OR IGNORE INTO notifications_sent (user_id, bag_id, kind, sent_on) SELECT user_id, id, ?, ? FROM bags WHERE user_id = ? AND id = ?").bind(r.kind, r.today, r.userId, r.bagId),
    );
  }
  for (let i = 0; i < writes.length; i += BATCH_CHUNK_SIZE) {
    await db.batch(writes.slice(i, i + BATCH_CHUNK_SIZE));
  }
  return totals;
}

async function remindUser(
  db: D1Database,
  userId: number,
  devices: DeviceRow[],
  config: ApnsConfig,
  today: string,
  fetcher: typeof fetch,
  delivery: { apnsConcurrency: number; limitApns: <T>(fn: () => Promise<T>) => Promise<T>; timeoutMs: number },
) {
  const [{ bags, settings }, sentRows] = await Promise.all([
    loadCollection(db, userId, today, "active"),
    db.prepare("SELECT bag_id, kind FROM notifications_sent WHERE user_id = ?").bind(userId).all<{ bag_id: number; kind: ReminderKind }>(),
  ]);
  const reminders = planReminders(bags, new Set(sentRows.results.map((r) => `${r.bag_id}:${r.kind}`)), settings.coffee_name_enabled);
  if (!reminders.length) return { reminders: 0, delivered: 0, sent: [] as Reminder[], gone: [] as string[] };

  let delivered = 0;
  const sent = new Set<Reminder>();
  const gone: string[] = [];
  const planned = plannedAlerts(reminders);
  await runWithConcurrency(devices, delivery.apnsConcurrency, async (device) => {
    for (const { alert, covers } of planned) {
      const res = await delivery.limitApns(() => sendAlert(config, device, alert, fetcher, delivery.timeoutMs)).catch((err: unknown) => {
        console.error("APNs send failed", err instanceof Error ? err.message : err);
        return null;
      });
      if (res?.ok) {
        delivered++;
        for (const r of covers) sent.add(r);
      } else if (res && res.unregistered) {
        gone.push(device.token);
        break;
      } else if (res) console.error("APNs rejected a reminder", res.status, res.reason);
    }
  });

  return { reminders: reminders.length, delivered, sent: [...sent], gone };
}
