import { describe, expect, it } from "vitest";
import { bump, isConventional, versionFrom } from "../scripts/version.mjs";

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
  it.each(["feat: add", "fix(bag): fix", "feat(api)!: drop", "chore(deps-dev): bump", "revert: undo"])(
    "accepts %s",
    (s) => {
      expect(isConventional(s)).toBe(true);
    },
  );

  it.each(["Add thing", "feat:missing space", "feat(): empty scope", "feature: add", "Fix: caps", "feat: "])(
    "rejects %s",
    (s) => {
      expect(isConventional(s)).toBe(false);
    },
  );
});

describe("bump", () => {
  it("treats perf like fix and leaves other types alone", () => {
    expect(bump([1, 2, 3], c("perf: faster"))).toEqual([1, 2, 4]);
    for (const type of ["docs", "style", "refactor", "test", "build", "ci", "chore", "revert"]) {
      expect(bump([1, 2, 3], c(`${type}: x`))).toEqual([1, 2, 3]);
    }
  });
});
