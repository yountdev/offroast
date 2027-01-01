import { readdir, readFile } from "node:fs/promises";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

/** All non-baseline tables cleared in FK-safe child-before-parent order. */
const RESET_DELETE_TABLES = [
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
  "devices",
  "sessions",
  "login_tokens",
  "passkeys",
  "auth_challenges",
  "security_events",
  "invites",
] as const;

/** Tables handled specially during reset (baseline rows or cleared last). */
const BASELINE_TABLES = ["users", "settings", "tombstones"] as const;

const COVERED_TABLES = new Set<string>([...RESET_DELETE_TABLES, ...BASELINE_TABLES]);
const BUCKET_WRITE_METHODS = new Set<PropertyKey>(["put", "createMultipartUpload"]);

export interface LocalD1 {
  db: D1Database;
  bucket: R2Bucket;
  reset: () => Promise<void>;
  dispose: () => Promise<void>;
}

interface InternalInstance {
  db: D1Database;
  bucket: R2Bucket;
  reset: () => Promise<void>;
  destroy: () => Promise<void>;
}

interface SharedWorkerState {
  instance: Promise<InternalInstance>;
  destroy: () => Promise<void>;
}

const SHARED_STATE_KEY = Symbol.for("offroast.sharedD1");

let migrationStatementsPromise: Promise<string[]> | undefined;
let schemaVerified = false;

/** The app's D1 and R2 bindings in workerd, in memory unless `persistPath` is provided. */
export function localBindings(options?: { persistPath?: string }) {
  const base = convertV4MiniflareOptions({
    modules: true,
    script: "export default {}",
    d1Databases: ["DB"],
    r2Buckets: ["BACKUPS"],
  });
  return new Miniflare(options?.persistPath ? { ...base, resourcePersistencePath: options.persistPath } : base);
}

function getMigrationStatements(): Promise<string[]> {
  if (!migrationStatementsPromise) {
    migrationStatementsPromise = (async () => {
      const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
      const contents = await Promise.all(files.map((file) => readFile(`migrations/${file}`, "utf8")));
      return contents.flatMap((sql) =>
        sql
          .split(/;\s*(?:\n|$)/)
          .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
          .filter(Boolean),
      );
    })().catch((err) => {
      migrationStatementsPromise = undefined;
      throw err;
    });
  }
  return migrationStatementsPromise;
}

export async function applyMigrations(db: D1Database) {
  const statements = await getMigrationStatements();
  await db.batch(statements.map((s) => db.prepare(s)));
}

/** Fails fast if a migration adds a user table not covered by `d1.reset()`. */
export async function assertResetCoversSchema(db: D1Database) {
  const { results } = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    )
    .all<{ name: string }>();
  const uncovered = results.map((r) => r.name).filter((name) => !COVERED_TABLES.has(name));
  if (uncovered.length > 0) {
    throw new Error(
      `d1.reset() is missing schema table(s): ${uncovered.join(", ")}. Add them to RESET_DELETE_TABLES in test/helpers/d1.ts.`,
    );
  }
}

function createDirtyTrackedBucket(bucket: R2Bucket, onWrite: () => void): R2Bucket {
  const overrides = new Map<PropertyKey, PropertyDescriptor>();
  return new Proxy(bucket, {
    get(target, prop) {
      const override = overrides.get(prop);
      if (override) {
        return override.get ? override.get.call(target) : override.value;
      }
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (BUCKET_WRITE_METHODS.has(prop)) {
        return (...args: unknown[]) => {
          onWrite();
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return value.bind(target);
    },
    defineProperty(_target, prop, descriptor) {
      overrides.set(prop, descriptor);
      return true;
    },
    deleteProperty(_target, prop) {
      overrides.delete(prop);
      return true;
    },
    getOwnPropertyDescriptor(target, prop) {
      return overrides.get(prop) ?? Reflect.getOwnPropertyDescriptor(target, prop);
    },
  });
}

async function clearBucket(bucket: R2Bucket) {
  let cursor: string | undefined;
  for (;;) {
    const page = await bucket.list(cursor ? { cursor } : undefined);
    if (page.objects.length > 0) {
      await bucket.delete(page.objects.map((o) => o.key));
    }
    if (!page.truncated) break;
    cursor = page.cursor;
  }
}

export async function resetBindings(db: D1Database, bucket: R2Bucket, options?: { clearR2?: boolean }) {
  const shouldClearR2 = options?.clearR2 ?? true;
  const tasks: Promise<unknown>[] = [
    db.batch([
      ...RESET_DELETE_TABLES.map((t) => db.prepare(`DELETE FROM ${t}`)),
      db.prepare("DELETE FROM settings"),
      db.prepare("DELETE FROM tombstones"),
      db.prepare("DELETE FROM users"),
      db.prepare(`INSERT INTO users (id, email, webauthn_user_id, time_zone, created_at, verified_at) VALUES
        (0, 'system', zeroblob(32), 'America/New_York', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        (1, 'owner@example.com', CAST('owner' AS BLOB), 'America/New_York', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`),
      db.prepare(
        "INSERT INTO settings (user_id, key, value) VALUES (1, 'weekly_grams', '200'), (1, 'other_threshold', '2')",
      ),
      // Last, ensuring tombstones are always empty after reset.
      db.prepare("DELETE FROM tombstones"),
    ]),
  ];
  if (shouldClearR2) {
    tasks.push(clearBucket(bucket));
  }
  await Promise.all(tasks);
}

async function createInstance(): Promise<InternalInstance> {
  const mf = localBindings();

  let destroyed = false;
  const destroy = async () => {
    if (destroyed) return;
    destroyed = true;
    await mf.dispose();
  };

  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    const rawBucket = (await mf.getR2Bucket("BACKUPS")) as unknown as R2Bucket;
    let r2Dirty = false;
    const bucket = createDirtyTrackedBucket(rawBucket, () => {
      r2Dirty = true;
    });

    await applyMigrations(db);
    if (!schemaVerified) {
      await assertResetCoversSchema(db);
      schemaVerified = true;
    }

    return {
      db,
      bucket,
      reset: async () => {
        const clearR2 = r2Dirty;
        if (clearR2) r2Dirty = false;
        try {
          await resetBindings(db, bucket, { clearR2 });
        } catch (err) {
          if (clearR2) r2Dirty = true;
          throw err;
        }
      },
      destroy,
    };
  } catch (err) {
    await destroy();
    throw err;
  }
}

function getOrCreateSharedState(): SharedWorkerState {
  const host = process as unknown as Record<symbol, SharedWorkerState | undefined>;
  const existing = host[SHARED_STATE_KEY];
  if (existing) return existing;

  const instancePromise = createInstance();
  let cleanupPromise: Promise<void> | undefined;

  const destroy = () => {
    if (!cleanupPromise) {
      cleanupPromise = instancePromise
        .then((inst) => inst.destroy())
        .catch(() => {})
        .finally(() => {
          if (host[SHARED_STATE_KEY] === state) {
            delete host[SHARED_STATE_KEY];
          }
        });
    }
    return cleanupPromise;
  };

  const state: SharedWorkerState = { instance: instancePromise, destroy };
  host[SHARED_STATE_KEY] = state;

  // Ensure the shared workerd instance is disposed cleanly when the Vitest worker exits.
  const onTeardown = () => {
    void destroy();
  };
  process.once("beforeExit", onTeardown);
  process.once("SIGTERM", onTeardown);
  process.once("SIGINT", onTeardown);
  process.on("message", (msg: unknown) => {
    if (msg && typeof msg === "object" && (msg as { type?: string }).type === "stop") {
      void destroy();
    }
  });

  return state;
}

export async function localD1(options?: { isolated?: boolean }): Promise<LocalD1> {
  if (options?.isolated) {
    const inst = await createInstance();
    return {
      db: inst.db,
      bucket: inst.bucket,
      reset: inst.reset,
      dispose: inst.destroy,
    };
  }

  const state = getOrCreateSharedState();
  const inst = await state.instance;
  await inst.reset();
  return {
    db: inst.db,
    bucket: inst.bucket,
    reset: inst.reset,
    // Shared per-worker instance is disposed on worker teardown.
    dispose: async () => {},
  };
}
