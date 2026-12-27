import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile);

it("pins every action to a full commit hash", async () => {
  const folder = ".github/workflows";
  const files = (await readdir(folder)).filter((f) => /\.ya?ml$/.test(f));
  const uses = (await Promise.all(files.map((f) => readFile(join(folder, f), "utf8")))).flatMap((text) => text.match(/\buses: (?!\.\/).*/g) ?? []);
  expect(uses.length).toBeGreaterThan(0);
  for (const line of uses) expect(line).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
});

interface WorkflowJob {
  name: string;
  hasRunsOn: boolean;
  hasUses: boolean;
  timeoutMinutes: string | undefined;
}

function parseWorkflowJobs(text: string): WorkflowJob[] {
  const lines = text.split(/\r?\n/);
  const jobsStart = lines.findIndex((line) => /^jobs:\s*(?:#.*)?$/.test(line));
  if (jobsStart === -1) return [];

  const jobs: WorkflowJob[] = [];
  let jobIndent: number | null = null;
  let propIndent: number | null = null;
  let current: WorkflowJob | null = null;

  for (let i = jobsStart + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    const indent = line.length - line.trimStart().length;
    if (indent === 0) break;

    if (jobIndent === null) jobIndent = indent;
    if (indent === jobIndent) {
      const match = /^\s*([\w-]+):\s*(?:#.*)?$/.exec(line);
      if (match) {
        current = { name: match[1], hasRunsOn: false, hasUses: false, timeoutMinutes: undefined };
        jobs.push(current);
        propIndent = null;
      }
      continue;
    }

    if (!current || indent < jobIndent) continue;
    if (propIndent === null) propIndent = indent;
    if (indent !== propIndent) continue;

    const trimmed = line.trim();
    if (/^runs-on:/.test(trimmed)) current.hasRunsOn = true;
    else if (/^uses:/.test(trimmed)) current.hasUses = true;
    else {
      const timeoutMatch = /^timeout-minutes:\s*(.+)$/.exec(trimmed);
      if (timeoutMatch) {
        current.timeoutMinutes = timeoutMatch[1].replace(/\s+#.*$/, "").trim();
      }
    }
  }

  return jobs;
}

it("sets a positive integer timeout-minutes on every runner job", async () => {
  const folder = ".github/workflows";
  const files = (await readdir(folder)).filter((f) => /\.ya?ml$/.test(f));
  const runnerJobs: Array<{ id: string; timeoutMinutes: string | undefined }> = [];

  for (const file of files) {
    const jobs = parseWorkflowJobs(await readFile(join(folder, file), "utf8"));
    for (const job of jobs) {
      if (!job.hasRunsOn) continue;
      runnerJobs.push({ id: `${file}:${job.name}`, timeoutMinutes: job.timeoutMinutes });
    }
  }

  expect(runnerJobs.length).toBeGreaterThan(0);
  for (const { id, timeoutMinutes } of runnerJobs) {
    expect(timeoutMinutes, `${id} must set a positive integer timeout-minutes`).toMatch(/^[1-9]\d*$/);
  }
});

it("ignores reusable workflow caller jobs when checking workflow timeouts", () => {
  const jobs = parseWorkflowJobs(`
jobs:
  caller:
    uses: ./.github/workflows/ci.yml
  runner:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
        timeout-minutes: 5
`);
  expect(jobs).toEqual([
    { name: "caller", hasRunsOn: false, hasUses: true, timeoutMinutes: undefined },
    { name: "runner", hasRunsOn: true, hasUses: false, timeoutMinutes: undefined },
  ]);
});

it.each([
  ["reorder-dump.mjs", "PRAGMA defer_foreign_keys=TRUE;\n"],
  ["backup-to-sql.mjs", JSON.stringify({ format: "offroast", version: 1 })],
])("%s says to delete the export, outside the SQL", async (script, input) => {
  const dir = await mkdtemp(join(tmpdir(), "restore-"));
  try {
    const file = join(dir, "input");
    await writeFile(file, input);
    const { stdout, stderr } = await run(process.execPath, [`scripts/restore/${script}`, file]);
    expect(stderr).toContain("~/offroast-exports");
    expect(stderr).toContain(file);
    expect(stdout).not.toContain("Reminder");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
