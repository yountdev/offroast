import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test } from "vitest";
import { getPlatformProxy } from "wrangler";
import { splitStatements } from "../scripts/restore/reorder-dump.mjs";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { listNotes } from "../src/lib/db/notes";
import { deleteBag, listDeletedBags, restoreBag } from "../src/lib/db/trash";
import { bagCreate } from "../src/shared/schemas";

const run = promisify(execFile);
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "dump-notes-"));
  const config = { name: "dump-notes", compatibility_date: "2026-01-01", d1_databases: [{ binding: "DB", database_name: "dump", database_id: "dump", migrations_dir: resolve("migrations") }] };
  for (const at of ["old", "new"]) {
    await mkdir(join(dir, at));
    await writeFile(join(dir, at, "wrangler.json"), JSON.stringify(config));
  }
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Each folder has its own local database, since `d1 export` can't be pointed at another one. */
const wrangler = (at: string, ...args: string[]) =>
  run("npx", ["wrangler", "d1", ...args, "--local", "--config", join(dir, at, "wrangler.json")], { env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" }, maxBuffer: 1e8 });
async function withDb<T>(at: string, work: (db: D1Database) => Promise<T>) {
  const proxy = await getPlatformProxy<Env>({ configPath: join(dir, at, "wrangler.json"), persist: { path: join(dir, at, ".wrangler/state/v3") }, remoteBindings: false });
  try {
    return await work(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}

// The steps in docs/restore.md, on local D1, which has the same limit on a statement's length.
test("a dump with a deleted bag full of long notes loads into a new database", async () => {
  await wrangler("old", "migrations", "apply", "DB");
  const body = (i: number) => `${i} it's\n`.padEnd(5000, "豆");
  await withDb("old", async (db) => {
    const { today: _, ...bag } = bagCreate.parse({ name: "Full" });
    const { id } = await createBag(db, OWNER_ID, bag, "2026-12-10");
    for (let i = 0; i < 100; i += 20)
      await db.batch(Array.from({ length: 20 }, (_, n) => db.prepare("INSERT INTO bag_notes (user_id, bag_id, body) VALUES (?, ?, ?)").bind(OWNER_ID, id, body(i + n))));
    await deleteBag(db, OWNER_ID, id);
  });

  const [dump, restore] = [join(dir, "dump.sql"), join(dir, "restore.sql")];
  await wrangler("old", "export", "DB", "--output", dump);
  const { stdout } = await run("node", ["scripts/restore/reorder-dump.mjs", dump], { maxBuffer: 1e8 });
  await writeFile(restore, stdout);
  expect(Math.max(...splitStatements(await readFile(restore, "utf8")).map((s: string) => Buffer.byteLength(s)))).toBeLessThan(100_000);
  await wrangler("new", "execute", "DB", "--file", restore);

  await withDb("new", async (db) => {
    const [deleted] = await listDeletedBags(db, OWNER_ID);
    await restoreBag(db, OWNER_ID, deleted.id);
    const { id } = (await db.prepare("SELECT id FROM bags WHERE name = 'Full'").first<{ id: number }>())!;
    expect((await listNotes(db, OWNER_ID, id)).map((n) => n.body)).toEqual(Array.from({ length: 100 }, (_, i) => body(99 - i)));
  });
}, 60_000);
