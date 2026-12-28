import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isConventional, TYPES } from "./version.mjs";

const arg = process.argv[2];
if (!arg) {
  console.error("Usage: node scripts/check-commits.mjs <base>..<head> | --file <commit-msg-file>");
  process.exit(2);
}

if (arg === "--file") {
  const filePath = process.argv[3];
  if (!filePath) {
    console.error("Usage: node scripts/check-commits.mjs --file <commit-msg-file>");
    process.exit(2);
  }
  const subject = readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("#"));

  if (!subject || (!subject.startsWith("Merge ") && !isConventional(subject))) {
    console.error("Commit message doesn't follow Conventional Commits (type(scope)!: subject):");
    if (subject) console.error(`  ${subject}`);
    console.error(`Allowed types: ${TYPES.join(", ")}`);
    process.exit(1);
  }
  process.exit(0);
}

const log = execFileSync("git", ["log", "--no-merges", "--format=%h %s", arg], { encoding: "utf8" }).trim();
const bad = log ? log.split("\n").filter((line) => !isConventional(line.slice(line.indexOf(" ") + 1))) : [];

if (bad.length) {
  console.error("These commits don't follow Conventional Commits (type(scope)!: subject):");
  for (const line of bad) console.error(`  ${line}`);
  console.error(`Allowed types: ${TYPES.join(", ")}`);
  process.exit(1);
}
console.log("All commits follow Conventional Commits.");
