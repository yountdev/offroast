import { describe, expect, it } from "vitest";
import { changelogFrom, isConventional, latestFeature, versionFrom } from "../scripts/version.mjs";

const c = (subject: string, body = "") => ({ subject, body });

describe("versionFrom", () => {
  it("starts at 1.0.0", () => {
    expect(versionFrom([])).toBe("1.0.0");
  });

  it("bumps patch for fixes and minor for features, resetting lower parts", () => {
    expect(versionFrom([c("fix: a"), c("fix(ui): b")])).toBe("1.0.2");
    expect(versionFrom([c("fix: a"), c("feat: b"), c("fix: c")])).toBe("1.1.1");
  });

  it("bumps major for ! or a BREAKING CHANGE footer", () => {
    expect(versionFrom([c("feat: a"), c("fix: b"), c("feat(api)!: c")])).toBe("2.0.0");
    expect(versionFrom([c("feat: a"), c("refactor: b", "Details\n\nBREAKING CHANGE: drops v1")])).toBe("2.0.0");
  });

  it("ignores other types and unconventional subjects", () => {
    expect(versionFrom([c("docs: a"), c("chore(deps): b"), c("Merge pull request #1"), c("feature: c")])).toBe("1.0.0");
  });
});

describe("isConventional", () => {
  it.each(["feat: add", "fix(bag): fix", "feat(api)!: drop", "chore(deps-dev): bump", "revert: undo"])("accepts %s", (s) => {
    expect(isConventional(s)).toBe(true);
  });

  it.each(["Add thing", "feat:missing space", "feat(): empty scope", "feature: add", "Fix: caps", "feat: "])("rejects %s", (s) => {
    expect(isConventional(s)).toBe(false);
  });
});

describe("latestFeature", () => {
  it("returns the newest feat subject without its prefix", () => {
    expect(latestFeature([c("feat: older one"), c("fix: x"), c("feat(ui): rest windows on the board"), c("chore: y")])).toBe("Rest windows on the board");
  });
  it("drops the squash-merge PR suffix", () => {
    expect(latestFeature([c("feat(queue): redesign Up next (#49)")])).toBe("Redesign Up next");
  });
  it("is empty when there is no feat", () => {
    expect(latestFeature([c("fix: a")])).toBe("");
  });
});

describe("changelogFrom", () => {
  it("groups features and fixes by minor release, newest first", () => {
    const log = changelogFrom([
      { ...c("feat: first thing"), date: "2026-01-01T10:00:00Z" },
      { ...c("fix(ui): a bug (#3)"), date: "2026-01-02T10:00:00Z" },
      c("chore: nothing"),
      { ...c("feat(api): second thing"), date: "2026-01-05T10:00:00Z" },
      c("perf: faster"),
    ]);
    expect(log).toEqual([
      { version: "1.2", latest: "1.2.0", date: "2026-01-05", features: ["Second thing"], fixes: ["Faster"] },
      { version: "1.1", latest: "1.1.1", date: "2026-01-01", features: ["First thing"], fixes: ["A bug"] },
    ]);
  });
  it("is empty without releasable commits", () => {
    expect(changelogFrom([c("docs: a")])).toEqual([]);
  });
});
