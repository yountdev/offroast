import type { Database } from "sql.js";
import seed from "./seed.sql?raw";
import pricing from "./pricing.sql?raw";
import { addDays, daysBetween } from "../shared/dates";
import { OWNER_ID } from "../lib/auth/users";
import { SEED_DAY } from "./snapshot";

const owned = (text: string) => text.replace(/^(INSERT INTO \w+ \()(.*?\) VALUES \()/gm, `$1user_id, $2${OWNER_ID}, `);

const migrations = import.meta.glob("../../migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export function populate(sql: Database, today: string) {
  for (const key of Object.keys(migrations).sort()) sql.run(migrations[key]);
  const shift = daysBetween(SEED_DAY, today);
  const shifted = (text: string) =>
    text.replace(/'([0-9]{4}-[0-9]{2}-[0-9]{2})(?!\d)/g, (_, date) => "'" + addDays(date, shift));
  sql.run(shifted(owned(seed)));
  sql.run(shifted(owned(pricing)));
  sql.run("CREATE TABLE sample_bags AS SELECT id, created_at FROM bags");
  sql.run("CREATE TABLE photos (key TEXT PRIMARY KEY, data BLOB, mime TEXT)");
}
