// Turns a nightly backup (or an /api/export file) into SQL for an empty, migrated database.
// Usage: node scripts/restore/backup-to-sql.mjs offroast-YYYY-MM-DD.json > restore.sql
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readFamily } from "../../src/shared/enums.ts";
import { remindToDelete } from "./reminder.mjs";

const TABLES = [
  ["roasters", ["id", "name", "rest_min_days"]],
  ["origins", ["id", "name"]],
  ["tags", ["id", "kind", "name", "family"]],
  ["sellers", ["id", "name"]],
  [
    "subscriptions",
    ["id", "seller_id", "name", "bags_per_box", "price_cents", "shipping_cents", "tax_cents", "active", "ended"],
  ],
  [
    "orders",
    [
      "id",
      "seller_id",
      "subscription_id",
      "ordered_on",
      "items_cents",
      "shipping_cents",
      "tax_cents",
      "discount_cents",
      "total_cents",
      "note",
    ],
  ],
  [
    "bags",
    [
      "id",
      "name",
      "state",
      "caffeine",
      "decaf_method",
      "low_caf_reason",
      "product_url",
      "image_key",
      "roaster_id",
      "origin_id",
      "region",
      "producer",
      "farm",
      "amount_g",
      "roast_date",
      "roast_level",
      "agtron",
      "rest_days",
      "opened_on",
      "emptied_on",
      "order_id",
      "item_cents",
      "created_at",
      "updated_at",
    ],
  ],
  ["bag_tags", ["bag_id", "tag_id", "position"]],
  ["freezes", ["id", "bag_id", "started_on", "ended_on", "state_before", "mode"]],
  ["bag_notes", ["id", "bag_id", "body", "created_at"]],
];

// A JSON backup holds one collection, the owner's.
const OWNER_ID = 1;

const literal = (v) =>
  v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`;

const SUPPORTED_FORMATS = new Set(["offroast", "coffee-tracker"]);

export function backupToSql(file) {
  if (!SUPPORTED_FORMATS.has(file?.format) || file.version !== 1) throw new Error("Not an Off Roast backup (format 1)");
  if (file.partial) throw new Error("This is a partial export. Restore from a full backup or a full export.");
  const lines = [];
  for (const [table, columns] of TABLES) {
    for (const row of file[table] ?? []) {
      const value = (c) => {
        // Tea and Orchard fruit went away.
        if (table === "tags" && c === "family" && ["blue", "orange"].includes(row[c]))
          return readFamily(row[c], row.name);
        if (table === "bags" && c === "caffeine") return row[c] ?? "regular";
        if (table === "freezes" && c === "mode") return row[c] ?? "bag";
        if (table === "subscriptions" && c === "ended") return row[c] ?? 0;
        return row[c];
      };
      lines.push(
        `INSERT INTO ${table} (user_id, ${columns.join(", ")}) VALUES (${OWNER_ID}, ${columns.map((c) => literal(value(c))).join(", ")});`,
      );
    }
  }
  for (const [key, value] of Object.entries(file.settings ?? {})) {
    lines.push(
      `INSERT INTO settings (user_id, key, value) VALUES (${OWNER_ID}, ${literal(key)}, ${literal(typeof value === "boolean" ? (value ? "1" : "0") : String(value))}) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value;`,
    );
  }
  if (file.rest) {
    for (const [key, value] of [
      ["rest_windows", file.rest.windows],
      ["rest_decaf", file.rest.decaf],
      ["rest_enabled", file.rest.enabled === false ? 0 : 1],
    ]) {
      lines.push(
        `INSERT INTO settings (user_id, key, value) VALUES (${OWNER_ID}, ${literal(key)}, ${literal(JSON.stringify(value))}) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value;`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("Give the backup file's path");
  process.stdout.write(backupToSql(JSON.parse(readFileSync(process.argv[2], "utf8"))));
  remindToDelete(process.argv[2]);
}
