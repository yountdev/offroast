import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { formatCoverageSummary } from "../scripts/coverage-summary.mjs";

const run = promisify(execFile);

const SAMPLE_SUMMARY = {
  total: {
    lines: { total: 1000, covered: 873, skipped: 0, pct: 87.3 },
    statements: { total: 1200, covered: 996, skipped: 0, pct: 83 },
    functions: { total: 200, covered: 171, skipped: 0, pct: 85.5 },
    branches: { total: 500, covered: 375, skipped: 0, pct: 75 },
  },
  "/app/src/a.ts": {
    lines: { total: 10, covered: 10, skipped: 0, pct: 100 },
    statements: { total: 10, covered: 10, skipped: 0, pct: 100 },
    functions: { total: 2, covered: 2, skipped: 0, pct: 100 },
    branches: { total: 2, covered: 2, skipped: 0, pct: 100 },
  },
  "/app/src/b.ts": {
    lines: { total: 10, covered: 0, skipped: 0, pct: 0 },
    statements: { total: 10, covered: 0, skipped: 0, pct: 0 },
    functions: { total: 2, covered: 0, skipped: 0, pct: 0 },
    branches: { total: 2, covered: 0, skipped: 0, pct: 0 },
  },
};

describe("coverage-summary script", () => {
  it("formats a concise markdown coverage table with file counts", () => {
    const markdown = formatCoverageSummary(SAMPLE_SUMMARY);
    expect(markdown).toContain("## Test Coverage");
    expect(markdown).toContain("| Lines | 87.30% | 873 / 1000 |");
    expect(markdown).toContain("| Statements | 83.00% | 996 / 1200 |");
    expect(markdown).toContain("| Functions | 85.50% | 171 / 200 |");
    expect(markdown).toContain("| Branches | 75.00% | 375 / 500 |");
    expect(markdown).toContain("Measured across 2 files (1 at 0% line coverage).");
  });

  it("writes the formatted summary to GITHUB_STEP_SUMMARY when invoked as CLI", async () => {
    const dir = await mkdtemp(join(tmpdir(), "coverage-summary-"));
    try {
      const summaryJson = join(dir, "coverage-summary.json");
      const stepSummary = join(dir, "step-summary.md");
      await writeFile(summaryJson, JSON.stringify(SAMPLE_SUMMARY));
      await writeFile(stepSummary, "");

      const { stdout } = await run(process.execPath, ["scripts/coverage-summary.mjs", summaryJson], {
        env: { ...process.env, GITHUB_STEP_SUMMARY: stepSummary },
      });

      const written = await readFile(stepSummary, "utf8");
      expect(stdout).toContain("| Lines | 87.30% | 873 / 1000 |");
      expect(written).toContain("## Test Coverage");
      expect(written).toContain("| Branches | 75.00% | 375 / 500 |");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("pins all GitHub Actions in ci.yml to full commit SHAs and merges coverage inside check", async () => {
    const ci = await readFile(".github/workflows/ci.yml", "utf8");
    const usesMatches = [...ci.matchAll(/uses:\s+([^\s#]+)/g)].map((m) => m[1]);
    expect(usesMatches.length).toBeGreaterThanOrEqual(4);
    for (const ref of usesMatches) {
      expect(ref).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    }
    expect(ci).toContain("permissions:\n  contents: read");
    expect(ci).toContain("needs: [changes, verify, swift-lint, test, e2e]");
    const { jobs } = parse(ci);
    expect(jobs.coverage).toBeUndefined();
    const checkSteps: Array<{ run?: string }> = jobs.check.steps;
    expect(checkSteps.some((step) => step.run === "npx vitest run --merge-reports=.vitest-reports --coverage")).toBe(
      true,
    );
    expect(checkSteps.some((step) => step.run === "node scripts/coverage-summary.mjs")).toBe(true);
  });
});
