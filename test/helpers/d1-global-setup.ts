import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyMigrations, assertResetCoversSchema, D1_TEMPLATE_DIR_ENV, D1_WORKERS_DIR_ENV, localBindings } from "./d1";

/**
 * Runs all SQL migrations once per Vitest `server` project run and persists the
 * resulting Miniflare storage directory as a read-only template that worker
 * processes copy instead of replaying migrations on every test file.
 */
export default async function setup() {
  const rootDir = await mkdtemp(join(tmpdir(), "offroast-d1-"));
  const templateDir = join(rootDir, "template");
  const workersDir = join(rootDir, "workers");
  await Promise.all([mkdir(templateDir, { recursive: true }), mkdir(workersDir, { recursive: true })]);

  const mf = localBindings({ persistPath: templateDir });
  try {
    const db = (await mf.getD1Database("DB")) as unknown as D1Database;
    await applyMigrations(db);
    await assertResetCoversSchema(db);
  } finally {
    await mf.dispose();
  }

  process.env[D1_TEMPLATE_DIR_ENV] = templateDir;
  process.env[D1_WORKERS_DIR_ENV] = workersDir;

  return async () => {
    delete process.env[D1_TEMPLATE_DIR_ENV];
    delete process.env[D1_WORKERS_DIR_ENV];
    await rm(rootDir, { recursive: true, force: true });
  };
}
