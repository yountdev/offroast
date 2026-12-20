import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/data/changelog.ts", import.meta.url), "utf8");
const match = /date:\s*"(\d{4}-\d{2}-\d{2})"/.exec(source);
const since = match ? match[1] : null;

const args = ["log", "--no-merges", "--format=%ad %s", "--date=short"];
if (since) args.push(`--since=${since}T00:00:00Z`);

const out = execFileSync("git", args, { encoding: "utf8" }).trim();
const lines = out
  .split("\n")
  .filter((line) => /^\d{4}-\d{2}-\d{2} (?:feat|fix|perf)(?:\([\w./-]+\))?!?: /.test(line));

if (!lines.length) {
  console.log(since ? `No feat/fix/perf commits since ${since}.` : "No feat/fix/perf commits found.");
  process.exit(0);
}

console.log(since ? `Commits since ${since} (${lines.length}):\n` : `Commits (${lines.length}):\n`);
for (const line of lines) console.log(`- ${line}`);
