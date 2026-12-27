import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test } from "vitest";
import { splitStatements } from "../scripts/restore/reorder-dump.mjs";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { listNotes } from "../src/lib/db/notes";
import { deleteBag, listDeletedBags, restoreBag } from "../src/lib/db/trash";
import { bagCreate } from "../src/shared/schemas";
import { applyMigrations, localBindings } from "./helpers/d1";

const run = promisify(execFile);
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "dump-notes-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function withDb<T>(work: (db: D1Database) => Promise<T>) {
  const mf = localBindings();
  try {
    return await work((await mf.getD1Database("DB")) as unknown as D1Database);
  } finally {
    await mf.dispose();
  }
}

// The steps in docs/restore.md, on local D1, which has the same limit on a statement's length.
test("a dump with a deleted bag full of long notes loads into a new database", async () => {
  const body = (i: number) => `${i} it's\n`.padEnd(5000, "豆");
  const [dump, restore] = [join(dir, "dump.sql"), join(dir, "restore.sql")];
  await withDb(async (db) => {
    await applyMigrations(db);
    const { today: _, ...bag } = bagCreate.parse({ name: "Full" });
    const { id } = await createBag(db, OWNER_ID, bag, "2026-12-10");
    for (let i = 0; i < 100; i += 20)
      await db.batch(
        Array.from({ length: 20 }, (_, n) =>
          db.prepare("INSERT INTO bag_notes (user_id, bag_id, body) VALUES (?, ?, ?)").bind(OWNER_ID, id, body(i + n)),
        ),
      );
    await deleteBag(db, OWNER_ID, id);
    // What a D1 export writes.
    const [rows] = await db.prepare("PRAGMA miniflare_d1_export(?,?,?);").bind(0, 0).raw<string[]>();
    await writeFile(dump, rows!.join("\n"));
  });

  const { stdout } = await run("node", ["scripts/restore/reorder-dump.mjs", dump], { maxBuffer: 1e8 });
  await writeFile(restore, stdout);
  expect(
    Math.max(...splitStatements(await readFile(restore, "utf8")).map((s: string) => Buffer.byteLength(s))),
  ).toBeLessThan(100_000);

  await withDb(async (db) => {
    const statements = splitStatements(await readFile(restore, "utf8"));
    await db.batch(statements.map((s: string) => db.prepare(s)));
    const [deleted] = await listDeletedBags(db, OWNER_ID);
    await restoreBag(db, OWNER_ID, deleted.id);
    const { id } = (await db.prepare("SELECT id FROM bags WHERE name = 'Full'").first<{ id: number }>())!;
    expect((await listNotes(db, OWNER_ID, id)).map((n) => n.body)).toEqual(
      Array.from({ length: 100 }, (_, i) => body(99 - i)),
    );
  });
}, 60_000);
