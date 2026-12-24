import type { WorkflowStep } from "cloudflare:workers";
import { PURGED_DAYS, PURGED_PREFIX, purgedKey } from "../../src/lib/auth/purged";
import { listed, upload, type OffsiteEnv } from "./offsite";

const DAY = 86_400_000;
/** Short, because the dump waits for it. The next night tries again. */
const RETRIES = { retries: { limit: 3, delay: "30 seconds", backoff: "constant" }, timeout: "1 minute" } as const;

/** Read by scripts/restore/removals.mjs. Ids are hashes, as on the purge list. */
export interface RemovalList {
  version: 1;
  made: string;
  removed: { id: string; date: string }[];
  waiting: { id: string; due: string }[];
}

export async function listRemovals(env: Pick<OffsiteEnv, "DB" | "PHOTOS">, now: number): Promise<RemovalList> {
  // Waiting accounts first. One removed in between is then on both parts, never on neither.
  const { results } = await env.DB.prepare("SELECT webauthn_user_id, deleting_at FROM users WHERE id > 0 AND deleting_at IS NOT NULL ORDER BY deleting_at")
    .all<{ webauthn_user_id: ArrayBuffer; deleting_at: string }>();
  const waiting = await Promise.all(
    results.map(async (user) => ({ id: (await purgedKey(user.webauthn_user_id)).slice(PURGED_PREFIX.length), due: user.deleting_at })),
  );
  const removed: RemovalList["removed"] = [];
  for await (const { key, uploaded } of listed(env.PHOTOS, PURGED_PREFIX)) {
    // The app forgets these at the same age, but later in the night.
    if (uploaded.getTime() >= now - PURGED_DAYS * DAY) removed.push({ id: key.slice(PURGED_PREFIX.length), date: uploaded.toISOString().slice(0, 10) });
  }
  return { version: 1, made: new Date(now).toISOString(), removed, waiting };
}

/** Saves who has been removed to Backblaze every night, since the monthly copy only knows about earlier ones. */
export async function saveRemovals(env: OffsiteEnv, step: Pick<WorkflowStep, "do">, request: typeof fetch = fetch) {
  if (env.OFFSITE !== "1") return "off";
  if (!env.B2_UPLOAD_KEY) throw new Error("B2_UPLOAD_KEY isn't set");
  // Returns counts only, because Cloudflare keeps what a step returns.
  return step.do("Save the removal list off-site", RETRIES, async () => {
    const list = await listRemovals(env, Date.now());
    await upload(env, `removals/${list.made.slice(0, 10)}.removals.json.age`, new TextEncoder().encode(JSON.stringify(list, null, 2)), request);
    return `${list.removed.length} removed, ${list.waiting.length} waiting`;
  });
}
