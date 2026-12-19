import { execFileSync } from "node:child_process";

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

const FEATURE = /^feat(?:\([\w./-]+\))?!?: (\S.*)$/;
const ANY = /^\w+(?:\([\w./-]+\))?!?: (\S.*)$/;
const FIX = /^(?:fix|perf)(?:\([\w./-]+\))?!?: (\S.*)$/;
const tidy = (text) => {
  const title = text.replace(/\s+\(#\d+\)$/, "");
  return title.charAt(0).toUpperCase() + title.slice(1);
};

/** @param {{ subject: string }[]} commits oldest first */
export function latestFeature(commits) {
  for (const { subject } of [...commits].reverse()) {
    const match = FEATURE.exec(subject);
    if (match) return tidy(match[1]);
  }
  return "";
}

/** @param {[number, number]} a @param {[number, number]} b */
const earlier = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

/**
 * Changes grouped by UTC day, newest day first. Each day spans the releases (major.minor) it
 * shipped, and lists its features before its fixes.
 * @param {{ subject: string; body: string; date?: string }[]} commits oldest first
 */
export function changelogFrom(commits) {
  /** @type {[number, number, number]} */
  let version = [...BASE];
  /** @type {Map<string, { date: string; from: [number, number]; to: [number, number]; items: { kind: "feat" | "fix"; text: string; breaking: boolean }[] }>} */
  const days = new Map();
  for (const commit of commits) {
    version = bump(version, commit);
    const feature = FEATURE.exec(commit.subject);
    const fix = FIX.exec(commit.subject);
    const breaking = Boolean(SUBJECT.exec(commit.subject)?.[2]) || BREAKING_FOOTER.test(commit.body);
    const match = feature ?? fix ?? (breaking && isConventional(commit.subject) ? ANY.exec(commit.subject) : null);
    if (!match) continue;
    const key = (commit.date ?? "").slice(0, 10);
    /** @type {[number, number]} */
    const release = [version[0], version[1]];
    let day = days.get(key);
    if (!day) {
      day = { date: key, from: release, to: release, items: [] };
      days.set(key, day);
    }
    if (earlier(release, day.from)) day.from = release;
    if (earlier(day.to, release)) day.to = release;
    day.items.push({ kind: feature ? "feat" : "fix", text: tidy(match[1]), breaking });
  }
  return [...days.values()]
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .map((day) => ({ ...day, items: [...day.items.filter((i) => i.kind === "feat"), ...day.items.filter((i) => i.kind === "fix")] }));
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

export function buildInfo() {
  let version = "0.0.0";
  let commit = "unknown";
  let build = "0";
  let feature = "";
  let changelog = [];
  try {
    if (git("rev-parse", "--is-shallow-repository") === "true") {
      throw new Error("Shallow clone: fetch full history to compute the version");
    }
    const log = git("log", "--reverse", "--topo-order", "--no-merges", "--format=%s%x1f%b%x1f%ct%x1e");
    const commits = log
      .split("\x1e")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [subject, body = "", seconds = "0"] = entry.split("\x1f");
        return { subject, body, date: new Date(Number(seconds) * 1000).toISOString() };
      });
    version = versionFrom(commits);
    feature = latestFeature(commits);
    changelog = changelogFrom(commits);
    commit = git("rev-parse", "--short=7", "HEAD");
    build = git("rev-list", "--count", "HEAD");
  } catch (error) {
    if (process.env.CI === "true") throw error;
  }
  if (process.env.CI !== "true") version += "-dev";
  return { version, commit, build, feature, changelog, builtAt: new Date().toISOString() };
}
