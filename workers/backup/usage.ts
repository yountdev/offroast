import { errorFields, log } from "../../src/lib/log";
import { fetchOk } from "../../src/lib/fetch-timeout";

const GB = 1e9;
const USAGE_TIMEOUT_MS = 15_000;

/** What Workers Paid and the R2 free tier include each month. */
const INCLUDED = {
  "D1 rows read": 25e9,
  "D1 rows written": 50e6,
  "D1 storage": 5 * GB,
  "R2 storage": 10 * GB,
  "R2 writes and lists": 1e6,
  "R2 reads": 10e6,
  "Emails sent": 3000,
  "Worker requests": 10e6,
  "Worker CPU milliseconds": 30e6,
} as const;

type Metric = keyof typeof INCLUDED;
export type Usage = Record<Metric, number>;

const OVER_AT = 1;
/** A level clears only once usage is well below it, so it can't flap. */
const CLEAR_MARGIN = 0.05;
/** Workers warn much earlier, well before the spending limit matters. */
const LEVELS = { plan: [0.75, OVER_AT], workers: [0.25, 0.5] } as const;
const levelsFor = (metric: Metric) => (metric.startsWith("Worker ") ? LEVELS.workers : LEVELS.plan);

const FREE_R2 = new Set(["DeleteObject", "DeleteObjects", "DeleteBucket", "AbortMultipartUpload"]);
const R2_READS = new Set([
  "HeadBucket",
  "HeadObject",
  "GetObject",
  "UsageSummary",
  "GetBucketEncryption",
  "GetBucketLocation",
  "GetBucketCors",
  "GetBucketLifecycleConfiguration",
]);

const DAY_MS = 86_400_000;
const day = (now: number, ago: number) => new Date(now - ago * DAY_MS).toISOString().slice(0, 10);

// The analytics API undercounts recent use over long ranges, so add up weeks.
// 31 days covers any billing month, whichever day it starts on.
const WEEKS = [
  [30, 24],
  [23, 17],
  [16, 10],
  [9, 3],
  [2, 0],
] as const;

function usageQuery(now: number) {
  const weeks = WEEKS.map(([from, to], i) => {
    const range = `date_geq: "${day(now, from)}", date_leq: "${day(now, to)}"`;
    return `
      d1_${i}: d1AnalyticsAdaptiveGroups(limit: 1, filter: { ${range} }) { sum { rowsRead rowsWritten } }
      r2_${i}: r2OperationsAdaptiveGroups(limit: 1000, filter: { ${range} }) { sum { requests } dimensions { actionType } }
      workers_${i}: workersInvocationsAdaptive(limit: 1, filter: { ${range} }) { sum { requests cpuTimeUs } }
      email_${i}: emailSendingAdaptiveGroups(limit: 1, filter: { ${range}, isLastEvent: 1, isVerifiedRecipient: 0 }) { count }`;
  });
  const recent = `date_geq: "${day(now, 2)}"`;
  return `query ($account: String!) { viewer { accounts(filter: { accountTag: $account }) {${weeks.join("")}
      d1Storage: d1StorageAdaptiveGroups(limit: 1000, filter: { ${recent} }) { max { databaseSizeBytes } dimensions { databaseId } }
      r2Storage: r2StorageAdaptiveGroups(limit: 1000, filter: { ${recent} }) { max { payloadSize metadataSize } dimensions { bucketName } }
  } } }`;
}

interface Group {
  count?: number;
  sum?: { rowsRead?: number; rowsWritten?: number; requests?: number; cpuTimeUs?: number };
  max?: { databaseSizeBytes?: number; payloadSize?: number; metadataSize?: number };
  dimensions?: { actionType?: string };
}

export async function readUsage(
  config: { accountId: string; token: string },
  now = Date.now(),
  request: typeof fetch = fetch,
): Promise<Usage> {
  const res = await fetchOk(
    "https://api.cloudflare.com/client/v4/graphql",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
      body: JSON.stringify({ query: usageQuery(now), variables: { account: config.accountId } }),
      timeoutMs: USAGE_TIMEOUT_MS,
      request,
    },
    (status) => `The analytics API returned HTTP ${status}`,
  );
  const body = (await res.json()) as {
    data?: { viewer?: { accounts?: Record<string, Group[]>[] } } | null;
    errors?: { message: string }[] | null;
  };
  if (body.errors?.length) throw new Error(`The analytics API failed: ${body.errors[0]!.message}`);
  const account = body.data?.viewer?.accounts?.[0];
  // The app queries D1 every hour, so an empty answer means the data is missing.
  if (!account?.d1Storage?.length || !account.r2Storage?.length) throw new Error("The analytics API returned no usage");

  const weekly = (name: string) =>
    WEEKS.flatMap((_, i) => {
      const groups = account[`${name}_${i}`];
      if (!groups) throw new Error(`The analytics API left out ${name}`);
      return groups;
    });
  const total = (groups: Group[], value: (group: Group) => number | undefined) =>
    groups.reduce((sum, group) => sum + (value(group) ?? 0), 0);

  const d1 = weekly("d1");
  const workers = weekly("workers");
  const r2 = weekly("r2").filter((g) => !FREE_R2.has(g.dimensions?.actionType ?? ""));
  const isRead = (g: Group) => R2_READS.has(g.dimensions?.actionType ?? "");
  return {
    "D1 rows read": total(d1, (g) => g.sum?.rowsRead),
    "D1 rows written": total(d1, (g) => g.sum?.rowsWritten),
    "D1 storage": total(account.d1Storage, (g) => g.max?.databaseSizeBytes),
    "R2 storage": total(account.r2Storage, (g) => (g.max?.payloadSize ?? 0) + (g.max?.metadataSize ?? 0)),
    // Unknown operations count as writes, which have the smaller allowance.
    "R2 writes and lists": total(
      r2.filter((g) => !isRead(g)),
      (g) => g.sum?.requests,
    ),
    "R2 reads": total(r2.filter(isRead), (g) => g.sum?.requests),
    "Emails sent": total(weekly("email"), (g) => g.count),
    "Worker requests": total(workers, (g) => g.sum?.requests),
    "Worker CPU milliseconds": total(workers, (g) => g.sum?.cpuTimeUs) / 1000,
  };
}

type Level = 0 | 1 | 2;
interface State {
  levels: Partial<Record<Metric, Level>>;
  failures: number;
}

const STATE_KEY = "usage_watchdog";

const DEFAULT_STATE = (): State => ({ levels: {}, failures: 0 });

function parseState(value: string | null): State {
  if (!value) return DEFAULT_STATE();
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      log.error("invalid_usage_watchdog_state");
      return DEFAULT_STATE();
    }
    const { levels, failures } = parsed as Record<string, unknown>;
    if (
      !Number.isInteger(failures) ||
      (failures as number) < 0 ||
      typeof levels !== "object" ||
      levels === null ||
      Array.isArray(levels)
    ) {
      log.error("invalid_usage_watchdog_state");
      return DEFAULT_STATE();
    }
    const validLevels: State["levels"] = {};
    for (const [key, level] of Object.entries(levels as Record<string, unknown>)) {
      if (!(key in INCLUDED)) continue;
      if (level !== 0 && level !== 1 && level !== 2) {
        log.error("invalid_usage_watchdog_state");
        return DEFAULT_STATE();
      }
      validLevels[key as Metric] = level;
    }
    return { levels: validLevels, failures: failures as number };
  } catch (error) {
    log.error("corrupt_usage_watchdog_state", errorFields(error));
    return DEFAULT_STATE();
  }
}

async function loadState(db: D1Database): Promise<State> {
  const value = await db
    .prepare("SELECT value FROM settings WHERE user_id = 0 AND key = ?")
    .bind(STATE_KEY)
    .first<string>("value");
  return parseState(value);
}

const setting = (db: D1Database, key: string, value: string) =>
  db
    .prepare(
      "INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
    )
    .bind(key, value)
    .run();

const nextLevel = (share: number, previous: Level, [warn, high]: readonly [number, number]): Level => {
  const clear = warn - CLEAR_MARGIN;
  if (share >= high) return 2;
  if (share >= clear && previous === 2) return 2;
  if (share >= warn) return 1;
  return share >= clear && previous === 1 ? 1 : 0;
};

type Notify = (subject: string, text: string) => Promise<unknown>;

/** Emails the owner when usage crosses each metric's two levels. */
export async function watchUsage(db: D1Database, read: () => Promise<Usage>, notify: Notify) {
  const state = await loadState(db);
  let usage: Usage;
  try {
    usage = await read();
  } catch (error) {
    const failures = state.failures + 1;
    // Three hours in, then once a day.
    if (failures % 24 === 3) {
      await notify(
        "Off Roast can't check its usage",
        `The usage check has failed ${failures} times in a row, so you would not hear about it if Off Roast went over its Cloudflare plan.\n\nLast error: ${error instanceof Error ? error.message : "unknown error"}\n\nCheck the offroast-backup Worker's logs in Cloudflare.`,
      );
    }
    // Last, so a failed email is sent again an hour later.
    await setting(db, STATE_KEY, JSON.stringify({ ...state, failures }));
    throw error;
  }

  const levels: State["levels"] = {};
  let over = false;
  const lines: string[] = [];
  for (const metric of Object.keys(INCLUDED) as Metric[]) {
    const share = usage[metric] / INCLUDED[metric];
    const previous = state.levels[metric] ?? 0;
    const level = nextLevel(share, previous, levelsFor(metric));
    if (level) levels[metric] = level;
    if (level > previous) {
      over ||= share >= OVER_AT;
      lines.push(`- ${metric}: ${Math.floor(share * 100)}% of the monthly amount included`);
    }
  }

  if (lines.length) {
    await notify(
      over ? "Off Roast went over its Cloudflare plan" : "Off Roast is using a lot of its Cloudflare plan",
      `Off Roast is still working normally. ${over ? "Cloudflare may charge for the extra use." : "Use over the included amount costs extra."}\n\n${lines.join("\n")}\n\nThis counts the last 31 days, so it can differ from your bill. To stop changes for now, see "Pausing changes" in the README.`,
    );
  }
  // Last, so a failed email is sent again an hour later.
  await setting(db, STATE_KEY, JSON.stringify({ levels, failures: 0 } satisfies State));
  return usage;
}
