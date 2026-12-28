import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { parse } from "yaml";

const run = promisify(execFile);

it("pins every action to a full commit hash", async () => {
  const folder = ".github/workflows";
  const files = (await readdir(folder)).filter((f) => /\.ya?ml$/.test(f));
  const uses = (await Promise.all(files.map((f) => readFile(join(folder, f), "utf8")))).flatMap(
    (text) => text.match(/\buses: (?!\.\/).*/g) ?? [],
  );
  expect(uses.length).toBeGreaterThan(0);
  for (const line of uses) expect(line).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
});

it("requires verification, every Vitest project, and coverage before the check passes", async () => {
  const { jobs } = parse(await readFile(".github/workflows/ci.yml", "utf8"));
  expect(jobs.test.strategy.matrix.project).toEqual(["server", "ui", "astro"]);
  expect(jobs.coverage.needs).toEqual(["test"]);
  expect(jobs.check.needs).toEqual(["verify", "test", "coverage"]);
  expect(jobs.check.if).toBe("always()");
  const gate = jobs.check.steps[0];
  for (const verify of ["success", "failure", "skipped", "cancelled"]) {
    for (const test of ["success", "failure", "skipped", "cancelled"]) {
      for (const coverage of ["success", "failure", "skipped", "cancelled"]) {
        const result = run("bash", ["-e", "-c", gate.run], {
          env: { VERIFY_RESULT: verify, TEST_RESULT: test, COVERAGE_RESULT: coverage },
        });
        if (verify === "success" && test === "success" && coverage === "success") {
          await expect(result).resolves.toBeDefined();
        } else {
          await expect(result).rejects.toThrow();
        }
      }
    }
  }
});

it("audits every npm directory tracked by Dependabot", async () => {
  const { updates } = parse(await readFile(".github/dependabot.yml", "utf8"));
  const { jobs } = parse(await readFile(".github/workflows/audit.yml", "utf8"));
  const commands = jobs.audit.steps.map((step: { run?: string }) => step.run);
  for (const update of updates) {
    if (update["package-ecosystem"] !== "npm") continue;
    for (const dir of update.directories ?? [update.directory]) {
      const prefix = dir === "/" ? "" : ` --prefix ${dir.slice(1)}`;
      expect(commands).toContain(`npm audit${prefix} --audit-level=high`);
    }
  }
});

it("limits the runtime of every job that uses a runner", async () => {
  const folder = ".github/workflows";
  for (const file of await readdir(folder)) {
    if (!/\.ya?ml$/.test(file)) continue;
    const { jobs } = parse(await readFile(join(folder, file), "utf8"));
    for (const name of Object.keys(jobs)) {
      const job = jobs[name];
      if (!job["runs-on"]) continue;
      const timeout = job["timeout-minutes"];
      expect(Number.isInteger(timeout) && timeout > 0, `${file} / ${name}`).toBe(true);
    }
  }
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
