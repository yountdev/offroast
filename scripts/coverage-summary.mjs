import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const METRICS = [
  { key: "lines", label: "Lines" },
  { key: "statements", label: "Statements" },
  { key: "functions", label: "Functions" },
  { key: "branches", label: "Branches" },
];

/**
 * Formats a Vitest json-summary report into a concise Markdown summary table.
 * @param {Record<string, Record<string, { total: number; covered: number; pct: number }>>} summary
 * @param {Partial<Record<"lines" | "statements" | "functions" | "branches", number>>} [thresholds]
 */
export function formatCoverageSummary(summary, thresholds = {}) {
  const total = summary?.total;
  if (!total) {
    throw new Error("Coverage summary is missing a 'total' entry.");
  }

  const hasThresholds = Object.keys(thresholds).length > 0;
  const header = hasThresholds
    ? "| Metric | Coverage | Covered / Total | Threshold | Status |\n| --- | ---: | ---: | ---: | --- |"
    : "| Metric | Coverage | Covered / Total |\n| --- | ---: | ---: |";

  const rows = METRICS.map(({ key, label }) => {
    const entry = total[key];
    if (!entry) {
      throw new Error(`Coverage summary is missing total.${key}.`);
    }
    const pct = `${Number(entry.pct).toFixed(2)}%`;
    const counts = `${entry.covered} / ${entry.total}`;
    if (!hasThresholds) {
      return `| ${label} | ${pct} | ${counts} |`;
    }
    const threshold = thresholds[key];
    const thresholdText = threshold == null ? "—" : `${threshold}%`;
    const status = threshold == null ? "—" : entry.pct >= threshold ? "Pass" : "Fail";
    return `| ${label} | ${pct} | ${counts} | ${thresholdText} | ${status} |`;
  });

  const fileEntries = Object.entries(summary).filter(([key]) => key !== "total");
  const uncoveredFiles = fileEntries.filter(([, metrics]) => (metrics.lines?.pct ?? 0) === 0).length;

  const lines = ["## Test Coverage", "", header, ...rows];
  if (fileEntries.length > 0) {
    lines.push("", `Measured across ${fileEntries.length} files (${uncoveredFiles} at 0% line coverage).`);
  }
  return `${lines.join("\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const summaryPath = resolve(process.argv[2] ?? "coverage/coverage-summary.json");
  const summary = JSON.parse(readFileSync(summaryPath, "utf8"));
  const markdown = formatCoverageSummary(summary);
  process.stdout.write(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${markdown}`);
  }
}
