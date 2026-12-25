import { readdir, readFile } from "node:fs/promises";
import { getPlatformProxy } from "wrangler";

const DATA_TABLES = ["deleted_notes", "deleted_bags", "usage_counters", "notifications_sent", "bag_tags", "freezes", "bag_notes", "bags", "orders", "subscriptions", "sellers", "tags", "roasters", "origins"];

export async function localD1() {
  const proxy = await getPlatformProxy<Env>({ configPath: "wrangler.jsonc", persist: false, remoteBindings: false });
  const db = proxy.env.DB;
  for (const file of (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = await readFile(`migrations/${file}`, "utf8");
    const statements = sql
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
      .filter(Boolean);
    await db.batch(statements.map((s) => db.prepare(s)));
  }

  return {
    db,
    bucket: proxy.env.BACKUPS,
    reset: () =>
      db.batch([
        ...DATA_TABLES.map((t) => db.prepare(`DELETE FROM ${t}`)),
        db.prepare("DELETE FROM settings WHERE key NOT IN ('weekly_grams', 'other_threshold')"),
        db.prepare("UPDATE settings SET value = CASE key WHEN 'weekly_grams' THEN '200' ELSE '2' END"),
        // Last, since the deletes above leave tombstones behind.
        db.prepare("DELETE FROM tombstones"),
      ]),
    dispose: proxy.dispose,
  };
}
