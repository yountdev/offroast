import { readdir, readFile } from "node:fs/promises";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

const DATA_TABLES = [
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

/** The app's D1 and R2 bindings in workerd, in memory. */
export function localBindings() {
  return new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default {}",
      d1Databases: ["DB"],
      r2Buckets: ["BACKUPS"],
    }),
  );
}

export async function applyMigrations(db: D1Database) {
  for (const file of (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = await readFile(`migrations/${file}`, "utf8");
    const statements = sql
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
      .filter(Boolean);
    await db.batch(statements.map((s) => db.prepare(s)));
  }
}

export async function localD1() {
  const mf = localBindings();
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await applyMigrations(db);

  return {
    db,
    bucket: (await mf.getR2Bucket("BACKUPS")) as unknown as R2Bucket,
    reset: () =>
      db.batch([
        ...DATA_TABLES.map((t) => db.prepare(`DELETE FROM ${t}`)),
        db.prepare("DELETE FROM settings WHERE key NOT IN ('weekly_grams', 'other_threshold')"),
        db.prepare("UPDATE settings SET value = CASE key WHEN 'weekly_grams' THEN '200' ELSE '2' END"),
        // Last, since the deletes above leave tombstones behind.
        db.prepare("DELETE FROM tombstones"),
      ]),
    dispose: () => mf.dispose(),
  };
}
