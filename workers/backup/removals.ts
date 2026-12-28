import type { WorkflowStep } from "cloudflare:workers";
import { PURGED_DAYS, PURGED_PREFIX, purgedKey } from "../../src/lib/auth/purged";
import { log } from "../../src/lib/log";
import { listed, upload, type OffsiteEnv } from "./offsite";

const DAY = 86_400_000;
/** Short, because the monthly copy waits for it. The next night tries again. */
const RETRIES = { retries: { limit: 3, delay: "30 seconds", backoff: "constant" }, timeout: "1 minute" } as const;
const UPLOAD_TIMEOUT_MS = 25_000;

/** Read by scripts/restore/removals.mjs. Ids are hashes, as on the purge list. */
export interface RemovalList {
  version: 1;
  made: string;
  /** How many accounts were created each day. Too few for a day means the database was damaged, even if new sign-ups hide it in the total. */
  accounts: Record<string, number>;
  removed: { id: string; date: string }[];
  waiting: { id: string; due: string }[];
}

export async function listRemovals(env: Pick<OffsiteEnv, "DB" | "PHOTOS">, now: number): Promise<RemovalList> {
  // Counted first, so an account removed or added since then never makes the count look too low.
  const days = await env.DB.prepare(
    "SELECT substr(created_at, 1, 10) AS day, count(*) AS n FROM users WHERE id > 0 GROUP BY day ORDER BY day",
  ).all<{ day: string; n: number }>();
  const accounts = Object.fromEntries(days.results.map(({ day, n }) => [day, n]));
  // Then waiting accounts. One removed in between is then on both parts, never on neither.
  const { results } = await env.DB.prepare(
    "SELECT webauthn_user_id, deleting_at FROM users WHERE id > 0 AND deleting_at IS NOT NULL ORDER BY deleting_at",
  ).all<{ webauthn_user_id: ArrayBuffer; deleting_at: string }>();
  const waiting = await Promise.all(
    results.map(async (user) => ({
      id: (await purgedKey(user.webauthn_user_id)).slice(PURGED_PREFIX.length),
      due: user.deleting_at,
    })),
  );
  const removed: RemovalList["removed"] = [];
  let skipped = 0;
  for await (const { key, uploaded } of listed(env.PHOTOS, PURGED_PREFIX)) {
    const id = key.slice(PURGED_PREFIX.length);
    // A stray file, such as .DS_Store, would make the restore refuse the whole list.
    if (!/^[0-9a-f]{64}$/.test(id)) skipped++;
    // The app forgets these at the same age, but later in the night.
    else if (uploaded.getTime() >= now - PURGED_DAYS * DAY)
      removed.push({ id, date: uploaded.toISOString().slice(0, 10) });
  }
  if (skipped) log.error("backup.removals_invalid_keys", { skipped });
  return { version: 1, made: new Date(now).toISOString(), accounts, removed, waiting };
}

/** Saves who has been removed to Backblaze every night, since the monthly copy only knows about earlier ones. */
export async function saveRemovals(env: OffsiteEnv, step: Pick<WorkflowStep, "do">, request: typeof fetch = fetch) {
  if (env.OFFSITE !== "1") return "off";
  if (!env.B2_UPLOAD_KEY) throw new Error("B2_UPLOAD_KEY isn't set");
  // Returns counts only, because Cloudflare keeps what a step returns.
  return step.do("Save the removal list off-site", RETRIES, async () => {
    const list = await listRemovals(env, Date.now());
    await upload(
      env,
      `removals/${list.made.slice(0, 10)}.removals.json.age`,
      new TextEncoder().encode(JSON.stringify(list, null, 2)),
      request,
      UPLOAD_TIMEOUT_MS,
    );
    return `${list.removed.length} removed, ${list.waiting.length} waiting`;
  });
}
