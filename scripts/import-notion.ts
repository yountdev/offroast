// Usage: node scripts/import-notion.ts --local | --remote | --sql-only
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { todayIn } from "../src/shared/dates.ts";
import { buildSeed, IMPORTED_ROWS, type NotionExport } from "./notion-seed.ts";

const EXPORT = "scripts/data/notion-export.json";
const SEED = "scripts/data/seed.sql";

const target = process.argv[2];
if (!["--local", "--remote", "--sql-only"].includes(target ?? "")) {
  console.error("Usage: node scripts/import-notion.ts --local | --remote | --sql-only");
  process.exit(1);
}

const data = JSON.parse(readFileSync(EXPORT, "utf8")) as NotionExport;
const { sql, pages, notes } = buildSeed(data, todayIn());
writeFileSync(SEED, sql);

const count = (key: (p: (typeof pages)[number]) => string | null) =>
  Object.fromEntries(Map.groupBy(pages, (p) => key(p) ?? "(none)").entries().map(([k, v]) => [k, v.length]));
console.log(`Wrote ${SEED}: ${pages.length} bags`);
console.log("By state:", count((p) => p.state));
for (const note of notes) console.log(`Note: ${note}`);
if (target === "--sql-only") process.exit(0);

const wrangler = (...args: string[]) =>
  execFileSync("npx", ["wrangler", "d1", "execute", "coffee-tracker", target!, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

const existing = JSON.parse(wrangler("--json", "--command", `SELECT ${IMPORTED_ROWS} AS n`))[0].results[0].n;
if (existing > 0) {
  console.error(`The database already has ${existing} bags or options, so the import won't run.`);
  process.exit(1);
}
wrangler("--yes", "--file", SEED);
console.log(JSON.parse(wrangler("--json", "--command", "SELECT count(*) AS n FROM bags"))[0].results[0]);
