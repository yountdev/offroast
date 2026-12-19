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

/** @param {{ subject: string; body: string }[]} commits oldest first */
export function versionFrom(commits) {
  let [major, minor, patch] = BASE;
  for (const { subject, body } of commits) {
    const match = SUBJECT.exec(subject);
    if (!match || !TYPES.includes(match[1])) continue;
    if (match[2] || BREAKING_FOOTER.test(body)) [major, minor, patch] = [major + 1, 0, 0];
    else if (match[1] === "feat") [minor, patch] = [minor + 1, 0];
    else if (match[1] === "fix") patch += 1;
  }
  return `${major}.${minor}.${patch}`;
}

const FEATURE = /^feat(?:\([\w./-]+\))?!?: (\S.*)$/;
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

/**
 * Changes grouped by day, newest first. Each day spans the versions it shipped, and
 * lists its features before its fixes.
 * @param {{ subject: string; body: string; date?: string }[]} commits oldest first
 */
export function changelogFrom(commits) {
  let [major, minor, patch] = BASE;
  /** @type {Map<string, { date: string; from: string; to: string; latest: string; items: { kind: "feat" | "fix"; text: string }[] }>} */
  const days = new Map();
  for (const { subject, body, date = "" } of commits) {
    const match = SUBJECT.exec(subject);
    if (!match || !TYPES.includes(match[1])) continue;
    if (match[2] || BREAKING_FOOTER.test(body)) [major, minor, patch] = [major + 1, 0, 0];
    else if (match[1] === "feat") [minor, patch] = [minor + 1, 0];
    else if (match[1] === "fix") patch += 1;
    const feature = FEATURE.exec(subject);
    const fix = FIX.exec(subject);
    if (!feature && !fix) continue;
    const key = date.slice(0, 10);
    const release = `${major}.${minor}`;
    let day = days.get(key);
    if (!day) {
      day = { date: key, from: release, to: release, latest: `${release}.${patch}`, items: [] };
      days.set(key, day);
    }
    day.to = release;
    day.latest = `${release}.${patch}`;
    day.items.push(feature ? { kind: "feat", text: tidy(feature[1]) } : { kind: "fix", text: tidy(/** @type {RegExpExecArray} */ (fix)[1]) });
  }
  return [...days.values()]
    .map((day) => ({ ...day, items: [...day.items.filter((i) => i.kind === "feat"), ...day.items.filter((i) => i.kind === "fix")] }))
    .reverse();
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

export function buildInfo() {
  let version = "0.0.0";
  let commit = "unknown";
  let feature = "";
  let changelog = [];
  try {
    if (git("rev-parse", "--is-shallow-repository") === "true") {
      throw new Error("Shallow clone: fetch full history to compute the version");
    }
    const log = git("log", "--reverse", "--topo-order", "--no-merges", "--format=%s%x1f%b%x1f%aI%x1e");
    const commits = log
      .split("\x1e")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [subject, body = "", date = ""] = entry.split("\x1f");
        return { subject, body, date };
      });
    version = versionFrom(commits);
    feature = latestFeature(commits);
    changelog = changelogFrom(commits);
    commit = git("rev-parse", "--short=7", "HEAD");
  } catch (error) {
    if (process.env.CI === "true") throw error;
  }
  if (process.env.CI !== "true") version += "-dev";
  return { version, commit, feature, changelog, builtAt: new Date().toISOString() };
}
