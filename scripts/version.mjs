import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

const BASE = [1, 0, 0];
export const TYPES = ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"];
const SUBJECT = /^(\w+)(?:\([\w./-]+\))?(!)?: \S/;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE:/m;

/** @param {string} subject */
export function isConventional(subject) {
  const match = SUBJECT.exec(subject);
  return Boolean(match && TYPES.includes(match[1]));
}

/**
 * Releasable commits move the version: breaking bumps major, feat minor, fix and perf patch.
 * Everything else leaves it alone.
 * @param {[number, number, number]} version
 * @param {{ subject: string; body: string }} commit
 * @returns {[number, number, number]}
 */
export function bump([major, minor, patch], { subject, body }) {
  const match = SUBJECT.exec(subject);
  if (!match || !TYPES.includes(match[1])) return [major, minor, patch];
  if (match[2] || BREAKING_FOOTER.test(body)) return [major + 1, 0, 0];
  if (match[1] === "feat") return [major, minor + 1, 0];
  if (match[1] === "fix" || match[1] === "perf") return [major, minor, patch + 1];
  return [major, minor, patch];
}

/** @param {{ subject: string; body: string }[]} commits oldest first */
export function versionFrom(commits) {
  return commits.reduce(bump, /** @type {[number, number, number]} */ ([...BASE])).join(".");
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/** Name of the newest migration, such as "0017_subscription_name". */
export function latestMigration() {
  const files = readdirSync(new URL("../migrations/", import.meta.url)).filter((f) => f.endsWith(".sql"));
  return files
    .sort()
    .at(-1)
    .replace(/\.sql$/, "");
}

export function buildInfo() {
  let version = "0.0.0";
  let commit = "unknown";
  let build = "0";
  try {
    if (git("rev-parse", "--is-shallow-repository") === "true") {
      throw new Error("Shallow clone: fetch full history to compute the version");
    }
    const log = git("log", "--reverse", "--topo-order", "--no-merges", "--format=%s%x1f%b%x1e");
    const commits = log
      .split("\x1e")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [subject, body = ""] = entry.split("\x1f");
        return { subject, body };
      });
    version = versionFrom(commits);
    commit = git("rev-parse", "--short=7", "HEAD");
    build = git("rev-list", "--count", "HEAD");
  } catch (error) {
    if (process.env.CI === "true") throw error;
  }
  if (process.env.CI !== "true") version += "-dev";
  return { version, commit, build, builtAt: new Date().toISOString() };
}
