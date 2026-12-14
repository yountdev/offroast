import { execFileSync } from "node:child_process";
import { isConventional, TYPES } from "./version.mjs";

const range = process.argv[2];
if (!range) {
  console.error("Usage: node scripts/check-commits.mjs <base>..<head>");
  process.exit(2);
}

const log = execFileSync("git", ["log", "--no-merges", "--format=%h %s", range], { encoding: "utf8" }).trim();
const bad = log ? log.split("\n").filter((line) => !isConventional(line.slice(line.indexOf(" ") + 1))) : [];

if (bad.length) {
  console.error("These commits don't follow Conventional Commits (type(scope)!: subject):");
  for (const line of bad) console.error(`  ${line}`);
  console.error(`Allowed types: ${TYPES.join(", ")}`);
  process.exit(1);
}
console.log("All commits follow Conventional Commits.");

