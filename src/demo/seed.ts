import type { Database } from "sql.js";
import seed from "./seed.sql?raw";
import pricing from "./pricing.sql?raw";
import { addDays, daysBetween } from "../shared/dates";
import { OWNER_ID } from "../lib/auth/users";
import { SEED_DAY } from "./snapshot";

// Parents first, so the ownership triggers can check each row.
const OWNED = ["roasters", "origins", "sellers", "tags", "subscriptions", "orders", "bags", "freezes", "bag_tags", "settings"];

const migrations = import.meta.glob("../../migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;

export function populate(sql: Database, today: string) {
  for (const key of Object.keys(migrations).sort()) sql.run(migrations[key]);
  const shift = daysBetween(SEED_DAY, today);
  const shifted = (text: string) => text.replace(/'([0-9]{4}-[0-9]{2}-[0-9]{2})\b/g, (_, date) => "'" + addDays(date, shift));
  sql.run(shifted(seed));
  sql.run(shifted(pricing));
  for (const table of OWNED) sql.run(`UPDATE ${table} SET user_id = ${OWNER_ID} WHERE user_id IS NULL`);
  sql.run("CREATE TABLE photos (key TEXT PRIMARY KEY, data BLOB, mime TEXT)");
}
