import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { applyMigrations, resetBindings } from "../helpers/d1";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WORKER_DIR = path.join(REPO_ROOT, ".cloudflare/output/v1/workers/default");
const WORKER_CONFIG_FILE = path.join(WORKER_DIR, "worker.config.json");
const BUNDLE_DIR = path.join(WORKER_DIR, "bundle");
const ASSETS_DIR = path.join(WORKER_DIR, "assets");
const ENTRY_FILE = path.join(BUNDLE_DIR, "entry.mjs");

const PORT_RANGE_START = 24_000;
const PORT_BLOCK_SIZE = 100;
const MAX_PORT_ATTEMPTS = 25;

interface WorkerConfig {
  compatibilityDate: string;
  compatibilityFlags?: string[];
}

interface SentEmailSummary {
  messageId: string;
  from: string;
  to: string[];
  subject: string;
  sentAt: string;
}

export interface CapturedEmail extends SentEmailSummary {
  text: string;
  html: string;
}

function isAddressInUseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "EADDRINUSE") return true;
  if (/EADDRINUSE|address already in use/i.test(error.message)) return true;
  return error.cause ? isAddressInUseError(error.cause) : false;
}

async function fetchExplorerJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Miniflare local explorer request failed (${response.status}): ${await response.text()}`);
  }
  const payload = (await response.json()) as { success?: boolean; result?: T; errors?: Array<{ message?: string }> };
  if (!payload.success || payload.result === undefined) {
    const detail = payload.errors?.map((e) => e.message).join("; ") || "missing result";
    throw new Error(`Miniflare local explorer error: ${detail}`);
  }
  return payload.result;
}

async function listExplorerSentEmails(origin: string): Promise<SentEmailSummary[]> {
  return fetchExplorerJson<SentEmailSummary[]>(`${origin}/cdn-cgi/local/explorer/api/local/email/sending`);
}

async function getExplorerSentEmail(origin: string, messageId: string): Promise<CapturedEmail> {
  const detail = await fetchExplorerJson<Partial<CapturedEmail> & SentEmailSummary>(
    `${origin}/cdn-cgi/local/explorer/api/local/email/sending?email_id=${encodeURIComponent(messageId)}`,
  );
  return {
    messageId: detail.messageId,
    from: detail.from,
    to: detail.to,
    subject: detail.subject,
    sentAt: detail.sentAt,
    text: detail.text ?? "",
    html: detail.html ?? "",
  };
}

async function collectBundleModules(
  dir: string,
  rootDir = dir,
): Promise<Array<{ type: "ESModule"; path: string; contents: string }>> {
  const entries = await readdir(dir, { withFileTypes: true });
  const modules: Array<{ type: "ESModule"; path: string; contents: string }> = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      modules.push(...(await collectBundleModules(fullPath, rootDir)));
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      const relPath = path.relative(rootDir, fullPath).split(path.sep).join("/");
      modules.push({
        type: "ESModule",
        path: relPath,
        contents: await readFile(fullPath, "utf8"),
      });
    }
  }

  return modules;
}

export interface LocalWorker {
  url: string;
  db: D1Database;
  bucket: R2Bucket;
  getSentEmails: () => Promise<CapturedEmail[]>;
  waitForSentEmail: (predicate?: (email: CapturedEmail) => boolean, timeoutMs?: number) => Promise<CapturedEmail>;
  reset: () => Promise<void>;
  dispose: () => Promise<void>;
}

export async function startLocalWorker(workerIndex = 0): Promise<LocalWorker> {
  const workerConfig = JSON.parse(await readFile(WORKER_CONFIG_FILE, "utf8")) as WorkerConfig;
  const allModules = await collectBundleModules(BUNDLE_DIR);
  const entry = allModules.find((m) => m.path === "entry.mjs");
  if (!entry) throw new Error(`Missing built worker entrypoint at ${ENTRY_FILE}`);
  const modules = [entry, ...allModules.filter((m) => m.path !== "entry.mjs")];

  const basePort = PORT_RANGE_START + Math.max(0, workerIndex) * PORT_BLOCK_SIZE;
  let mf: Miniflare | null = null;
  let origin = "";
  let lastError: unknown;
  const localAuthEmails: CapturedEmail[] = [];
  let localAuthSeq = 0;

  const handleStructuredLogs = (entry: { timestamp: number; level: string; message: string }) => {
    const raw = entry.message.trim();
    if (!raw.startsWith("{")) return;
    let parsed: { event?: string; ts?: string; link?: string; code?: string };
    try {
      parsed = JSON.parse(raw) as { event?: string; ts?: string; link?: string; code?: string };
    } catch {
      return;
    }
    if (parsed.event !== "auth.local_signin_link" && parsed.event !== "auth.local_signin_code") return;
    localAuthSeq += 1;
    const isSignup = Boolean(parsed.link?.includes("/signup/email"));
    localAuthEmails.push({
      messageId: `local-auth-${localAuthSeq}`,
      from: "coffee@example.com",
      to: [],
      subject:
        parsed.event === "auth.local_signin_link"
          ? isSignup
            ? "Finish creating your Off Roast account"
            : "Sign in to Off Roast"
          : "Confirm it's you on Off Roast",
      sentAt: parsed.ts ?? new Date(entry.timestamp).toISOString(),
      text: [parsed.link, parsed.code].filter(Boolean).join("\n"),
      html: "",
    });
  };

  for (let attempt = 0; attempt < MAX_PORT_ATTEMPTS; attempt++) {
    const port = basePort + attempt;
    origin = `http://localhost:${port}`;
    const candidate = new Miniflare({
      ...convertV4MiniflareOptions({
        host: "localhost",
        port,
        compatibilityDate: workerConfig.compatibilityDate,
        compatibilityFlags: workerConfig.compatibilityFlags ?? ["nodejs_compat"],
        modules,
        d1Databases: ["DB"],
        r2Buckets: ["BACKUPS"],
        assets: {
          directory: ASSETS_DIR,
          binding: "ASSETS",
          routerConfig: { has_user_worker: true },
        },
        ratelimits: {
          SIGN_IN_LIMITER: { namespace_id: "1001", simple: { limit: 1000, period: 60 } },
          EMAIL_LIMITER: { namespace_id: "1002", simple: { limit: 1000, period: 60 } },
          VERIFY_LIMITER: { namespace_id: "1003", simple: { limit: 1000, period: 60 } },
        },
        email: {
          send_email: [{ name: "EMAIL", allowed_sender_addresses: ["coffee@example.com"] }],
        },
        bindings: {
          ORIGIN: origin,
          RP_ID: "localhost",
          MAIL_FROM: "coffee@example.com",
          TURNSTILE_SITE_KEY: "",
          MAINTENANCE: "0",
          OFFSITE: "0",
          B2_BUCKET_ID: "",
          B2_CHECK_KEY_ID: "",
        },
        handleStructuredLogs,
      }),
      unsafeLocalExplorer: true,
    });

    try {
      await candidate.ready;
      mf = candidate;
      break;
    } catch (error) {
      await candidate.dispose().catch(() => {});
      if (isAddressInUseError(error)) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }

  if (!mf) {
    throw new Error(
      `Could not bind Miniflare worker ${workerIndex} after ${MAX_PORT_ATTEMPTS} attempts starting at port ${basePort}`,
      { cause: lastError },
    );
  }

  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const bucket = (await mf.getR2Bucket("BACKUPS")) as unknown as R2Bucket;
  await applyMigrations(db);

  const seenEmailIds = new Set<string>();

  const getSentEmails = async (): Promise<CapturedEmail[]> => {
    const summaries = await listExplorerSentEmails(origin);
    const unseen = summaries.filter((item) => !seenEmailIds.has(item.messageId)).reverse();
    const bindingEmails = await Promise.all(unseen.map((item) => getExplorerSentEmail(origin, item.messageId)));
    return [...bindingEmails, ...localAuthEmails];
  };

  const waitForSentEmail = async (
    predicate?: (email: CapturedEmail) => boolean,
    timeoutMs = 10_000,
  ): Promise<CapturedEmail> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const emails = await getSentEmails();
      const match = predicate ? emails.find(predicate) : emails.at(-1);
      if (match) return match;
      if (Date.now() >= deadline) {
        throw new Error(`Timed out after ${timeoutMs}ms waiting for captured outbound email (saw ${emails.length}).`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  return {
    url: origin,
    db,
    bucket,
    getSentEmails,
    waitForSentEmail,
    reset: async () => {
      localAuthEmails.length = 0;
      const [summaries] = await Promise.all([listExplorerSentEmails(origin), resetBindings(db, bucket)]);
      for (const item of summaries) {
        seenEmailIds.add(item.messageId);
      }
    },
    dispose: () => mf.dispose(),
  };
}
