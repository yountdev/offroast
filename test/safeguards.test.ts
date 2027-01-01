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

it("requires verification, every Vitest project, e2e and coverage before the check passes", async () => {
  const { jobs } = parse(await readFile(".github/workflows/ci.yml", "utf8"));
  const entries: Array<{ project: string; shard?: number; shard_total?: number }> = jobs.test.strategy.matrix.include;
  expect(Array.isArray(entries)).toBe(true);
  expect(jobs.test.strategy["fail-fast"]).toBe(false);
  expect(new Set(entries.map((entry) => entry.project))).toEqual(new Set(["server", "ui", "astro"]));
  const serverEntries = entries.filter((entry) => entry.project === "server");
  const shardTotal = serverEntries[0]?.shard_total;
  expect(Number.isInteger(shardTotal) && (shardTotal as number) > 1).toBe(true);
  expect(serverEntries.every((entry) => entry.shard_total === shardTotal)).toBe(true);
  expect(serverEntries.map((entry) => entry.shard).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(
    Array.from({ length: shardTotal as number }, (_, i) => i + 1),
  );
  for (const entry of entries.filter((e) => e.project !== "server")) {
    expect(entry.shard).toBeUndefined();
    expect(entry.shard_total).toBeUndefined();
  }
  expect(jobs.coverage).toBeUndefined();
  expect(jobs.check.needs).toEqual(["changes", "verify", "swift-lint", "test", "e2e"]);
  expect(jobs.check.if).toBe("always()");
  const gate = jobs.check.steps[0];
  expect(gate.env.WEB_CHANGED).toBe("$" + "{{ needs.changes.outputs.web }}");
  const env: Record<string, string> = { WEB_CHANGED: "true" };
  const resultEnvKey = (job: string) => `${job.replaceAll("-", "_").toUpperCase()}_RESULT`;
  for (const job of jobs.check.needs) {
    const key = resultEnvKey(job);
    expect(gate.env[key]).toBe("${{ needs." + job + ".result }}");
    env[key] = "success";
  }
  const check = (values: Record<string, string>) => run("bash", ["-e", "-c", gate.run], { env: values });
  await expect(check(env)).resolves.toBeDefined();
  for (const job of jobs.check.needs) {
    const key = resultEnvKey(job);
    for (const status of ["failure", "skipped", "cancelled"]) {
      await expect(check({ ...env, [key]: status })).rejects.toThrow();
    }
  }

  const checkSteps: Array<{
    id?: string;
    if?: string;
    uses?: string;
    with?: Record<string, unknown>;
    run?: string;
  }> = jobs.check.steps;
  const setupNode = checkSteps.find((step) => step.uses?.startsWith("actions/setup-node@"));
  expect(setupNode?.with?.["node-version-file"]).toBe(".nvmrc");
  expect(setupNode?.with?.cache).toBeUndefined();

  const cacheStep = checkSteps.find((step) => step.id === "node-modules-cache");
  expect(cacheStep?.uses).toMatch(/^actions\/cache@[0-9a-f]{40}$/);
  expect(cacheStep?.with?.path).toBe("node_modules");
  expect(cacheStep?.with?.key).toContain("runner.os");
  expect(cacheStep?.with?.key).toContain("runner.arch");
  expect(cacheStep?.with?.key).toContain(".nvmrc");
  expect(cacheStep?.with?.key).toContain("package-lock.json");

  const installStep = checkSteps.find((step) => step.run === "npm ci");
  expect(installStep?.if).toBe(
    "needs.changes.outputs.web == 'true' && steps.node-modules-cache.outputs.cache-hit != 'true'",
  );

  const downloadStep = checkSteps.find((step) => step.uses?.startsWith("actions/download-artifact@"));
  expect(downloadStep?.if).toBe("needs.changes.outputs.web == 'true'");
  expect(downloadStep?.with?.pattern).toBe("coverage-blob-*");
  expect(downloadStep?.with?.path).toBe(".vitest-reports");
  expect(downloadStep?.with?.["merge-multiple"]).toBe(true);

  const mergeStep = checkSteps.find((step) => step.run === "npx vitest run --merge-reports=.vitest-reports --coverage");
  expect(mergeStep?.if).toBe("needs.changes.outputs.web == 'true'");

  const summaryStep = checkSteps.find((step) => step.run === "node scripts/coverage-summary.mjs");
  expect(summaryStep?.if).toBe(
    "always() && needs.changes.outputs.web == 'true' && hashFiles('coverage/coverage-summary.json') != ''",
  );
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

it("checks feat, feat!, and scoped feat PR titles in the changelog workflow", async () => {
  const { jobs } = parse(await readFile(".github/workflows/changelog.yml", "utf8"));
  const step = jobs.changelog.steps[0];
  const dir = await mkdtemp(join(tmpdir(), "changelog-"));
  try {
    await writeFile(join(dir, "gh"), '#!/bin/sh\nprintf "%s\\n" "$CHANGED_FILES"\n', { mode: 0o755 });
    const check = (title: string, labels = "", changedFiles = "") =>
      run("bash", ["-e", "-c", step.run], {
        env: {
          PATH: `${dir}:${process.env.PATH ?? ""}`,
          TITLE: title,
          LABELS: labels,
          PR: "1",
          REPO: "yountdev/offroast",
          CHANGED_FILES: changedFiles,
        },
      });

    for (const title of [
      "feat: add timer",
      "feat!: remove legacy import",
      "feat(scope): add filter",
      "feat(scope)!: drop field",
    ]) {
      await expect(check(title)).rejects.toMatchObject({
        code: 1,
        stdout: expect.stringContaining("::error::No changelog entry."),
      });
    }

    await expect(check("feat!: remove legacy import", "no-changelog")).resolves.toMatchObject({
      stdout: expect.stringContaining("Labeled no-changelog, skipping."),
    });
    await expect(check("feat!: remove legacy import", "", "src/data/changelog.ts")).resolves.toMatchObject({
      stdout: expect.stringContaining("Changelog updated."),
    });

    for (const title of [
      "fix: handle empty notes",
      "fix!: change error format",
      "chore: update deps",
      "feature: not conventional",
    ]) {
      await expect(check(title)).resolves.toMatchObject({
        stdout: expect.stringContaining("Not a feat PR, skipping."),
      });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
