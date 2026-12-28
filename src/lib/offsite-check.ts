import { OWNER_ID } from "./auth/users";
import { call, signIn } from "./b2";

/**
 * Checks from outside the backup Worker that a recent, locked copy and removal list exist at Backblaze,
 * so a backup Worker that is broken, stopped or deleted still gets noticed.
 */
const DAY = 86_400_000;
const STATE_KEY = "offsite_watchdog";

export interface OffsiteCheckEnv {
  DB: D1Database;
  /** "1" turns the check on. Set it in workers/backup/cloudflare.config.ts too. */
  OFFSITE?: string;
  B2_BUCKET_ID?: string;
  B2_CHECK_KEY_ID?: string;
  B2_CHECK_KEY?: string;
}

export interface StoredFile {
  action: string;
  fileName: string;
  uploadTimestamp: number;
  fileRetention?: {
    isClientAuthorizedToRead: boolean;
    value: { mode: string | null; retainUntilTimestamp: number | null } | null;
  };
}

export async function readFiles(env: OffsiteCheckEnv, request: typeof fetch = fetch): Promise<StoredFile[]> {
  if (!env.B2_CHECK_KEY || !env.B2_CHECK_KEY_ID || !env.B2_BUCKET_ID)
    throw new Error("The Backblaze check key isn't set");
  const session = await signIn(
    { keyId: env.B2_CHECK_KEY_ID, key: env.B2_CHECK_KEY, bucketId: env.B2_BUCKET_ID },
    ["listFiles", "readFileRetentions"],
    request,
  );
  const files: StoredFile[] = [];
  let next: { startFileName?: string; startFileId?: string } = {};
  do {
    const page = await call<{ files: StoredFile[]; nextFileName: string | null; nextFileId: string | null }>(
      session,
      "b2_list_file_versions",
      { bucketId: env.B2_BUCKET_ID, maxFileCount: 1000, ...next },
      request,
    );
    files.push(...page.files);
    next = page.nextFileName ? { startFileName: page.nextFileName, startFileId: page.nextFileId ?? undefined } : {};
  } while (next.startFileName);
  return files;
}

const date = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Locked for 85 days, give or take one. Longer would break the 90 days the privacy page promises. */
function locked({ uploadTimestamp, fileRetention }: StoredFile) {
  const { mode, retainUntilTimestamp: until } = fileRetention?.value ?? {};
  return mode === "compliance" && !!until && Math.abs(until - uploadTimestamp - 85 * DAY) <= DAY;
}

export function findProblems(files: StoredFile[], now: number): string[] {
  const problems: string[] = [];
  const uploads = files.filter((file) => file.action === "upload");
  const newest = uploads
    .filter((file) => file.fileName.endsWith("/manifest.json.age"))
    .sort((a, b) => b.uploadTimestamp - a.uploadTimestamp)[0];
  if (!newest) {
    problems.push("Backblaze has no finished copy.");
  } else {
    if (now - newest.uploadTimestamp > 35 * DAY)
      problems.push(`The newest copy is from ${date(newest.uploadTimestamp)}. There should be one every month.`);
    const folder = newest.fileName.slice(0, newest.fileName.indexOf("/") + 1);
    const wrong = uploads.filter((file) => file.fileName.startsWith(folder) && !locked(file)).length;
    if (wrong)
      problems.push(
        `Files in the ${date(newest.uploadTimestamp)} copy that aren't locked for 85 days: ${wrong}. Check the bucket's Object Lock setting.`,
      );
  }
  const list = uploads
    .filter((file) => file.fileName.endsWith(".removals.json.age"))
    .sort((a, b) => b.uploadTimestamp - a.uploadTimestamp)[0];
  if (!list) {
    problems.push("Backblaze has no list of removed accounts.");
  } else {
    // Accounts are on it for 7 days before they're removed, so this leaves time to fix it.
    if (now - list.uploadTimestamp > 3 * DAY)
      problems.push(
        `The newest list of removed accounts is from ${date(list.uploadTimestamp)}. There should be one every night. Check the offroast-backup Worker's logs in Cloudflare.`,
      );
    if (!locked(list))
      problems.push(
        "The newest list of removed accounts isn't locked for 85 days. Check the bucket's Object Lock setting.",
      );
  }
  const old = uploads.filter((file) => now - file.uploadTimestamp > 89 * DAY).length;
  if (old)
    problems.push(
      `Files more than 89 days old: ${old}. The privacy page promises 90 at most. Check the bucket's Lifecycle Settings.`,
    );
  return problems;
}

type Notify = (to: string, subject: string, text: string) => Promise<unknown>;

interface OffsiteWatchdogState {
  failures: number;
  alertedAt: number;
}

const isNonNegativeFinite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

function parseState(saved: string | null): OffsiteWatchdogState {
  if (!saved) return { failures: 0, alertedAt: 0 };
  try {
    const parsed: unknown = JSON.parse(saved);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const { failures, alertedAt } = parsed as Record<string, unknown>;
      if (Number.isInteger(failures) && (failures as number) >= 0 && isNonNegativeFinite(alertedAt)) {
        return { failures: failures as number, alertedAt };
      }
    }
    console.error("Invalid offsite_watchdog state in settings, resetting to default");
  } catch (error) {
    console.error(
      "Corrupt offsite_watchdog state in settings, resetting to default",
      error instanceof Error ? error.message : String(error),
    );
  }
  return { failures: 0, alertedAt: 0 };
}

/** Emails the owner about a problem once, then weekly until it's fixed. */
export async function checkOffsite(
  env: OffsiteCheckEnv,
  notify: Notify,
  now = Date.now(),
  read = () => readFiles(env),
) {
  if (env.OFFSITE !== "1") return;
  const saved = await env.DB.prepare("SELECT value FROM settings WHERE user_id = 0 AND key = ?")
    .bind(STATE_KEY)
    .first<string>("value");
  const state = parseState(saved);

  let problems: string[];
  try {
    problems = findProblems(await read(), now);
    state.failures = 0;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    console.error("Off-site check failed", reason);
    state.failures++;
    // One bad night is usually Backblaze being briefly unavailable.
    problems =
      state.failures > 1
        ? [`The copies couldn't be checked ${state.failures} nights in a row. Last error: ${reason}`]
        : [];
  }

  if (problems.length === 0) {
    // A single failed check doesn't mean an earlier problem is fixed.
    if (state.failures === 0) state.alertedAt = 0;
  } else if (now - state.alertedAt > 6.5 * DAY) {
    const to = await env.DB.prepare("SELECT email FROM users WHERE id = ?").bind(OWNER_ID).first<string>("email");
    if (!to) throw new Error("The owner has no email address");
    await notify(
      to,
      "Off Roast's off-site backup needs attention",
      `${problems.join("\n\n")}\n\nOff Roast and its nightly backups in Cloudflare aren't affected. You'll get this email weekly until it's fixed.`,
    );
    state.alertedAt = now;
  }
  // Last, so a failed email is sent again the next night.
  await env.DB.prepare(
    "INSERT INTO settings (user_id, key, value) VALUES (0, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value",
  )
    .bind(STATE_KEY, JSON.stringify(state))
    .run();
  console.log("Off-site check", JSON.stringify(problems));
}
