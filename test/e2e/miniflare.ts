import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { applyMigrations } from "../helpers/d1";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WORKER_DIR = path.join(REPO_ROOT, ".cloudflare/output/v1/workers/default");
const BUNDLE_DIR = path.join(WORKER_DIR, "bundle");
const ASSETS_DIR = path.join(WORKER_DIR, "assets");
const ENTRY_FILE = path.join(BUNDLE_DIR, "entry.mjs");

const MUTABLE_TABLES = [
  "devices",
  "sessions",
  "passkeys",
  "auth_challenges",
  "login_tokens",
  "security_events",
  "invites",
  "deleted_notes",
  "deleted_bags",
  "usage_counters",
  "notifications_sent",
  "bag_tags",
  "freezes",
  "bag_notes",
  "bags",
  "orders",
  "subscriptions",
  "sellers",
  "tags",
  "roasters",
  "origins",
];

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate a free TCP port.")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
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

function ensureWorkerBuilt() {
  if (existsSync(ENTRY_FILE)) return;
  execFileSync("npm", ["run", "build"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1", CF_SEND_TELEMETRY: "false" },
  });
}

export interface LocalWorker {
  url: string;
  db: D1Database;
  bucket: R2Bucket;
  reset: () => Promise<void>;
  dispose: () => Promise<void>;
}

export async function startLocalWorker(): Promise<LocalWorker> {
  ensureWorkerBuilt();

  const port = await getFreePort();
  const origin = `http://localhost:${port}`;
  const allModules = await collectBundleModules(BUNDLE_DIR);
  const entry = allModules.find((m) => m.path === "entry.mjs");
  if (!entry) throw new Error(`Missing built worker entrypoint at ${ENTRY_FILE}`);
  const modules = [entry, ...allModules.filter((m) => m.path !== "entry.mjs")];

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "localhost",
      port,
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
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
    }),
  );

  await mf.ready;
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const bucket = (await mf.getR2Bucket("BACKUPS")) as unknown as R2Bucket;
  await applyMigrations(db);

  async function reset() {
    await db.batch([
      ...MUTABLE_TABLES.map((t) => db.prepare(`DELETE FROM ${t}`)),
      db.prepare("DELETE FROM users WHERE id NOT IN (0, 1)"),
      db.prepare(
        "UPDATE users SET email = 'owner@example.com', time_zone = 'America/Los_Angeles', deleting_at = NULL, last_seen_at = NULL WHERE id = 1",
      ),
      db.prepare("DELETE FROM settings WHERE key NOT IN ('weekly_grams', 'other_threshold')"),
      db.prepare("UPDATE settings SET value = CASE key WHEN 'weekly_grams' THEN '200' ELSE '2' END"),
      // Last, since the deletes above leave tombstones behind.
      db.prepare("DELETE FROM tombstones"),
    ]);

    let cursor: string | undefined;
    for (;;) {
      const listed = await bucket.list({ cursor });
      if (listed.objects.length > 0) {
        await bucket.delete(listed.objects.map((obj) => obj.key));
      }
      if (!listed.truncated) break;
      cursor = listed.cursor;
    }
  }

  return {
    url: origin,
    db,
    bucket,
    reset,
    dispose: () => mf.dispose(),
  };
}
