import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { previewBuildProblems } from "../scripts/check-preview-build.mjs";
import { BUILD_OUTPUT, CLIENT_DIR, SERVER_DIR } from "../src/integrations/build-output.mjs";

const run = promisify(execFile);

interface WorkflowStep {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  with?: Record<string, string | number>;
  env?: Record<string, string>;
  run?: string;
}

const ci = parse(await readFile(".github/workflows/ci.yml", "utf8"));
const audit = parse(await readFile(".github/workflows/audit.yml", "utf8"));
const ios = parse(await readFile(".github/workflows/ios.yml", "utf8"));
const changesSteps: WorkflowStep[] = ci.jobs.changes.steps;
const verifySteps: WorkflowStep[] = ci.jobs.verify.steps;
const e2eSteps: WorkflowStep[] = ci.jobs.e2e.steps;
const checkStep: WorkflowStep = ci.jobs.check.steps[0];

function getInstallDepsStep(): WorkflowStep {
  const step = e2eSteps.find((s) => s.name === "Install Chromium system dependencies");
  if (!step?.run) throw new Error("Could not find Install Chromium system dependencies step in ci.yml");
  return step;
}

async function runInstallDepsStep(options: {
  chromeExists?: boolean;
  headlessShellExists?: boolean;
  nodeFails?: boolean;
  missingLibOn?: "chrome" | "headless_shell";
  lddFails?: boolean;
}) {
  const dir = await mkdtemp(join(tmpdir(), "ci-playwright-deps-"));
  try {
    const binDir = join(dir, "bin");
    const cacheDir = join(dir, "ms-playwright");
    const chromeDir = join(cacheDir, "chromium-1260", "chrome-linux64");
    const shellDir = join(cacheDir, "chromium_headless_shell-1260", "chrome-headless-shell-linux64");
    const chromeBin = join(chromeDir, "chrome");
    const shellBin = join(shellDir, "chrome-headless-shell");
    const npxLog = join(dir, "npx.log");

    await mkdir(binDir, { recursive: true });
    await mkdir(chromeDir, { recursive: true });
    await mkdir(shellDir, { recursive: true });

    if (options.chromeExists !== false) {
      await writeFile(chromeBin, "#!/bin/sh\nexit 0\n");
      await chmod(chromeBin, 0o755);
    }
    if (options.headlessShellExists !== false) {
      await writeFile(shellBin, "#!/bin/sh\nexit 0\n");
      await chmod(shellBin, 0o755);
    }

    const nodeStub = join(binDir, "node");
    await writeFile(nodeStub, options.nodeFails ? "#!/bin/sh\nexit 1\n" : `#!/bin/sh\nprintf '%s\\n' '${chromeBin}'\n`);
    await chmod(nodeStub, 0o755);

    const lddStub = join(binDir, "ldd");
    const lddScript = options.lddFails
      ? "#!/bin/sh\necho 'ldd: failed' >&2\nexit 1\n"
      : options.missingLibOn === "chrome"
        ? `#!/bin/sh\nif [ "$1" = '${chromeBin}' ]; then\n  echo '  libatk-1.0.so.0 => not found'\nelse\n  echo '  libc.so.6 => /lib/x86_64-linux-gnu/libc.so.6'\nfi\n`
        : options.missingLibOn === "headless_shell"
          ? `#!/bin/sh\nif [ "$1" = '${shellBin}' ]; then\n  echo '  libnss3.so => not found'\nelse\n  echo '  libc.so.6 => /lib/x86_64-linux-gnu/libc.so.6'\nfi\n`
          : "#!/bin/sh\necho '  libc.so.6 => /lib/x86_64-linux-gnu/libc.so.6'\n";
    await writeFile(lddStub, lddScript);
    await chmod(lddStub, 0o755);

    const npxStub = join(binDir, "npx");
    await writeFile(npxStub, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${npxLog}'\n`);
    await chmod(npxStub, 0o755);

    const step = getInstallDepsStep();
    const { stdout, stderr } = await run("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run ?? ""], {
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? "/usr/bin:/bin"}`,
      },
    });

    let npxCalls = "";
    try {
      npxCalls = (await readFile(npxLog, "utf8")).trim();
    } catch {
      npxCalls = "";
    }

    return { stdout, stderr, npxCalls };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("ci workflow e2e job", () => {
  it("guards playwright install-deps behind a Chromium shared-library check", () => {
    const cacheStep = e2eSteps.find((s) => s.id === "playwright-cache");
    expect(cacheStep?.with?.path).toBe("~/.cache/ms-playwright");

    const installBrowser = e2eSteps.find((s) => s.name === "Install Chromium binary");
    expect(installBrowser?.if).toBe("steps.playwright-cache.outputs.cache-hit != 'true'");
    expect(installBrowser?.run).toBe("npx playwright install chromium");

    const installDeps = getInstallDepsStep();
    expect(installDeps.run).toContain("chromium.executablePath()");
    expect(installDeps.run).toContain("ldd");
    expect(installDeps.run).toContain("not found");
    expect(installDeps.run).toContain("npx playwright install-deps chromium");

    const testStep = e2eSteps.find((s) => s.run === "npm run test:e2e");
    expect(testStep).toBeDefined();
  });

  it("skips playwright install-deps when all Chromium shared libraries are present", async () => {
    const { stdout, npxCalls } = await runInstallDepsStep({});
    expect(npxCalls).toBe("");
    expect(stdout).toContain("skipping playwright install-deps");
  });

  it.each([
    ["missing shared library on Chromium", { missingLibOn: "chrome" as const }],
    ["missing shared library on chromium_headless_shell", { missingLibOn: "headless_shell" as const }],
    ["missing Chromium executable", { chromeExists: false }],
    ["failed executablePath lookup", { nodeFails: true }],
    ["ldd failure", { lddFails: true }],
  ])("runs playwright install-deps on %s", async (_label, options) => {
    const { npxCalls } = await runInstallDepsStep(options);
    expect(npxCalls).toBe("playwright install-deps chromium");
  });
});

function getDetectChangesStep(): WorkflowStep {
  const step = changesSteps.find((s) => s.id === "detect");
  if (!step?.run) throw new Error("Could not find detect step in ci.yml changes job");
  return step;
}

async function runDetectChangesStep(options: {
  files?: string[];
  rename?: { from: string; to: string };
  eventName?: string;
  baseOverride?: string;
  emptyDiff?: boolean;
}) {
  const dir = await mkdtemp(join(tmpdir(), "ci-changes-"));
  try {
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };
    const git = (...args: string[]) => run("git", args, { cwd: dir, env: gitEnv });

    await git("init", "-b", "main");
    await writeFile(join(dir, "README.md"), "# offroast\n");
    if (options.rename) {
      await mkdir(dirname(join(dir, options.rename.from)), { recursive: true });
      await writeFile(join(dir, options.rename.from), "export const x = 1;\n");
    }
    await git("add", ".");
    await git("commit", "-m", "chore: initial");
    const baseSha = (await git("rev-parse", "HEAD")).stdout.trim();

    if (options.rename) {
      await mkdir(dirname(join(dir, options.rename.to)), { recursive: true });
      await git("mv", options.rename.from, options.rename.to);
      await git("commit", "-m", "docs: move file");
    } else if (!options.emptyDiff && options.files?.length) {
      for (const file of options.files) {
        const fullPath = join(dir, file);
        await mkdir(dirname(fullPath), { recursive: true });
        await writeFile(fullPath, `updated ${file}\n`);
      }
      await git("add", ".");
      await git("commit", "-m", "chore: change files");
    }
    const headSha = (await git("rev-parse", "HEAD")).stdout.trim();

    const outputFile = join(dir, "github-output.txt");
    await writeFile(outputFile, "");

    const step = getDetectChangesStep();
    await run("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run ?? ""], {
      cwd: dir,
      env: {
        ...process.env,
        GITHUB_OUTPUT: outputFile,
        EVENT_NAME: options.eventName ?? "pull_request",
        BASE: options.baseOverride !== undefined ? options.baseOverride : baseSha,
        HEAD: headSha,
      },
    });

    const output = (await readFile(outputFile, "utf8")).trim();
    const match = /^web=(true|false)$/m.exec(output);
    return match?.[1];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("ci workflow changes and check gating", () => {
  it("keeps ci.yml unfiltered at workflow level and gates web jobs on changes", () => {
    expect(ci.on.pull_request).toBeNull();
    expect(ci.on.push).toBeUndefined();
    expect(ci.on.workflow_call).toBeNull();

    const checkoutStep = changesSteps.find((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkoutStep?.with?.["fetch-depth"]).toBe(0);
    expect(ci.jobs.changes.outputs?.web).toBe("$" + "{{ steps.detect.outputs.web }}");

    const commitCheckInChanges = changesSteps.find((s) => s.run?.includes("scripts/check-commits.mjs"));
    expect(commitCheckInChanges).toBeDefined();
    expect(verifySteps.some((s) => s.run?.includes("scripts/check-commits.mjs"))).toBe(false);

    for (const jobName of ["verify", "test", "e2e"] as const) {
      const job = ci.jobs[jobName];
      expect(job.needs, `${jobName}.needs`).toContain("changes");
      expect(job.if, `${jobName}.if`).toBe("needs.changes.outputs.web == 'true'");
    }
    expect(ci.jobs.coverage).toBeUndefined();

    expect(ci.jobs.check).toBeDefined();
    expect(ci.jobs.check.if).toBe("always()");
    expect(ci.jobs.check.needs).toEqual(["changes", "verify", "swift-lint", "test", "e2e"]);
  });

  it.each([
    ["iOS-only diff", { files: ["ios/OffRoast/App.swift", "ios/OffRoastTests/BagTests.swift"] }],
    ["docs-only diff", { files: ["docs/architecture.md", "docs/nested/diagram.txt"] }],
    ["root markdown diff", { files: ["README.md", "AGENTS.md", "DESIGN.md"] }],
    ["combined iOS, docs, and root markdown diff", { files: ["ios/OffRoast/App.swift", "docs/guide.md", "README.md"] }],
  ])("outputs web=false for %s", async (_label, options) => {
    await expect(runDetectChangesStep(options)).resolves.toBe("false");
  });

  it.each([
    ["mixed iOS and web diff", { files: ["ios/OffRoast/App.swift", "src/pages/index.astro"] }],
    ["nested markdown outside docs/", { files: ["src/content/help.md"] }],
    ["workflow file diff", { files: [".github/workflows/ci.yml"] }],
    ["backup worker diff", { files: ["workers/backup/src/index.ts"] }],
    ["renamed web file moved into docs/", { rename: { from: "src/helper.ts", to: "docs/helper.md" } }],
    ["workflow_call on iOS-only diff", { files: ["ios/OffRoast/App.swift"], eventName: "workflow_call" }],
    ["missing base SHA", { files: ["ios/OffRoast/App.swift"], baseOverride: "" }],
    [
      "all-zeros base SHA",
      { files: ["ios/OffRoast/App.swift"], baseOverride: "0000000000000000000000000000000000000000" },
    ],
    [
      "unreachable base SHA",
      { files: ["ios/OffRoast/App.swift"], baseOverride: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" },
    ],
    ["empty diff", { emptyDiff: true }],
  ])("outputs web=true for %s", async (_label, options) => {
    await expect(runDetectChangesStep(options)).resolves.toBe("true");
  });

  it("enforces changes success and accepts skipped web jobs only when web=false", async () => {
    const runCheck = (env: Record<string, string>) =>
      run("bash", ["-e", "-c", checkStep.run ?? ""], {
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          ...env,
        },
      });

    const skippedWeb = {
      CHANGES_RESULT: "success",
      WEB_CHANGED: "false",
      VERIFY_RESULT: "skipped",
      SWIFT_LINT_RESULT: "success",
      TEST_RESULT: "skipped",
      E2E_RESULT: "skipped",
    };
    await expect(runCheck(skippedWeb)).resolves.toBeDefined();

    const succeededWeb = {
      CHANGES_RESULT: "success",
      WEB_CHANGED: "true",
      VERIFY_RESULT: "success",
      SWIFT_LINT_RESULT: "success",
      TEST_RESULT: "success",
      E2E_RESULT: "success",
    };
    await expect(runCheck(succeededWeb)).resolves.toBeDefined();

    for (const key of ["VERIFY_RESULT", "TEST_RESULT", "E2E_RESULT"] as const) {
      await expect(runCheck({ ...succeededWeb, [key]: "skipped" })).rejects.toThrow();
      await expect(runCheck({ ...succeededWeb, WEB_CHANGED: "", [key]: "skipped" })).rejects.toThrow();
      await expect(runCheck({ ...skippedWeb, [key]: "failure" })).rejects.toThrow();
      await expect(runCheck({ ...skippedWeb, [key]: "cancelled" })).rejects.toThrow();
    }

    for (const status of ["failure", "skipped", "cancelled"] as const) {
      await expect(runCheck({ ...skippedWeb, CHANGES_RESULT: status })).rejects.toThrow();
      await expect(runCheck({ ...skippedWeb, SWIFT_LINT_RESULT: status })).rejects.toThrow();
    }
  });
});

describe("audit workflow path filtering", () => {
  it("filters pull_request triggers to dependency manifests, lockfiles, and audit.yml", () => {
    expect(audit.on.pull_request?.paths).toEqual([
      "package.json",
      "package-lock.json",
      "workers/backup/package.json",
      "workers/backup/package-lock.json",
      ".github/workflows/audit.yml",
    ]);
    expect(Array.isArray(audit.on.schedule)).toBe(true);
    expect(audit.on.schedule.length).toBeGreaterThan(0);
    expect("workflow_dispatch" in audit.on).toBe(true);
  });
});

describe("ios workflow label gating", () => {
  it("gates pull_request runs on the ios/iOS label while keeping push to main and manual dispatch", () => {
    expect(ios.on.pull_request?.types).toEqual(["opened", "synchronize", "reopened", "labeled"]);
    expect(ios.on.pull_request?.paths).toBeUndefined();
    expect(ios.on.push).toEqual({
      branches: ["main"],
      paths: ["ios/**", ".github/workflows/ios.yml"],
    });
    expect("workflow_dispatch" in ios.on).toBe(true);

    // Concurrency must live on the job so skipped `labeled` runs don't cancel in-progress iOS CI.
    expect(ios.concurrency).toBeUndefined();
    expect(ios.jobs.test.concurrency).toEqual({
      group: "ios-ci-" + "$" + "{{ github.event.pull_request.number || github.ref }}",
      "cancel-in-progress": "$" + "{{ github.event_name == 'pull_request' }}",
    });

    const evaluateIf = (
      expr: string,
      ctx: { eventName: string; action?: string; labels?: string[]; label?: string },
    ): boolean => {
      const js = expr
        .replaceAll("contains(github.event.pull_request.labels.*.name, 'ios')", 'labels.includes("ios")')
        .replaceAll("contains(github.event.pull_request.labels.*.name, 'iOS')", 'labels.includes("iOS")')
        .replaceAll("github.event_name", "eventName")
        .replaceAll("github.event.action", "action")
        .replaceAll("github.event.label.name", "label");
      return Boolean(
        new Function("eventName", "action", "labels", "label", `return (${js});`)(
          ctx.eventName,
          ctx.action ?? "",
          ctx.labels ?? [],
          ctx.label ?? "",
        ),
      );
    };

    const testIf: string = ios.jobs.test.if ?? "";
    expect(testIf).toContain("'ios'");
    expect(testIf).toContain("'iOS'");

    const cases: Array<{
      eventName: string;
      action?: string;
      labels?: string[];
      label?: string;
      expected: boolean;
    }> = [
      { eventName: "push", expected: true },
      { eventName: "workflow_dispatch", expected: true },
      { eventName: "pull_request", action: "opened", labels: [], expected: false },
      { eventName: "pull_request", action: "opened", labels: ["preview"], expected: false },
      { eventName: "pull_request", action: "opened", labels: ["ios"], expected: true },
      { eventName: "pull_request", action: "opened", labels: ["iOS"], expected: true },
      { eventName: "pull_request", action: "synchronize", labels: [], expected: false },
      { eventName: "pull_request", action: "synchronize", labels: ["ios"], expected: true },
      { eventName: "pull_request", action: "synchronize", labels: ["iOS"], expected: true },
      { eventName: "pull_request", action: "reopened", labels: [], expected: false },
      { eventName: "pull_request", action: "reopened", labels: ["ios"], expected: true },
      { eventName: "pull_request", action: "reopened", labels: ["iOS"], expected: true },
      { eventName: "pull_request", action: "labeled", labels: ["ios"], label: "ios", expected: true },
      { eventName: "pull_request", action: "labeled", labels: ["iOS"], label: "iOS", expected: true },
      { eventName: "pull_request", action: "labeled", labels: ["preview"], label: "preview", expected: false },
      {
        eventName: "pull_request",
        action: "labeled",
        labels: ["ios", "no-changelog"],
        label: "no-changelog",
        expected: false,
      },
      {
        eventName: "pull_request",
        action: "labeled",
        labels: ["iOS", "preview"],
        label: "preview",
        expected: false,
      },
    ];

    for (const c of cases) {
      expect(evaluateIf(testIf, c), JSON.stringify(c)).toBe(c.expected);
    }
  });
});

describe("ci workflow verify job", () => {
  it("checks the live build and then builds and checks the preview bundle", () => {
    const runCommands = verifySteps.map((s) => s.run).filter((r): r is string => typeof r === "string");
    const liveBuildIndex = runCommands.indexOf("npm run build");
    const liveCheckIndex = runCommands.indexOf("node scripts/check-live-build.mjs");
    const previewBuildIndex = runCommands.findIndex((cmd) => /\bPREVIEW_PR=\S+.*\bnpm run build\b/.test(cmd));
    const previewCheckIndex = runCommands.indexOf("node scripts/check-preview-build.mjs");

    expect(liveBuildIndex).toBeGreaterThanOrEqual(0);
    expect(liveCheckIndex).toBeGreaterThan(liveBuildIndex);
    expect(previewBuildIndex).toBeGreaterThan(liveCheckIndex);
    expect(previewCheckIndex).toBeGreaterThan(previewBuildIndex);
  });
});

describe("check-preview-build script", () => {
  async function withFakePreviewOutput(
    setup: (dirs: { root: string; buildOutput: string; clientDir: string; serverDir: string }) => Promise<void>,
    testFn: (dirs: { root: string; buildOutput: string; clientDir: string; serverDir: string }) => Promise<void>,
  ) {
    const root = await mkdtemp(join(tmpdir(), "check-preview-build-"));
    const buildOutput = join(root, BUILD_OUTPUT);
    const clientDir = join(root, CLIENT_DIR);
    const serverDir = join(root, SERVER_DIR);
    try {
      await mkdir(join(serverDir, "_astro"), { recursive: true });
      await mkdir(clientDir, { recursive: true });
      await setup({ root, buildOutput, clientDir, serverDir });
      await testFn({ root, buildOutput, clientDir, serverDir });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  it("passes when declared wasm modules exist under bundle/ and _headers blocks indexing", async () => {
    await withFakePreviewOutput(
      async ({ buildOutput, clientDir, serverDir }) => {
        await writeFile(
          join(buildOutput, "worker.config.json"),
          JSON.stringify({ manifest: { modules: { "_astro/sql-wasm-browser.abc.wasm": { type: "wasm" } } } }),
        );
        await writeFile(join(serverDir, "_astro/sql-wasm-browser.abc.wasm"), new Uint8Array([0, 97, 115, 109]));
        await writeFile(join(clientDir, "_headers"), "\n/*\n  X-Robots-Tag: noindex, nofollow\n");
      },
      async ({ buildOutput, clientDir, serverDir }) => {
        expect(previewBuildProblems({ buildOutput, clientDir, serverDir })).toEqual([]);
      },
    );
  });

  it("fails when a module declared in worker.config.json is missing from bundle/", async () => {
    await withFakePreviewOutput(
      async ({ buildOutput, clientDir }) => {
        await writeFile(
          join(buildOutput, "worker.config.json"),
          JSON.stringify({ manifest: { modules: { "_astro/sql-wasm.missing.wasm": { type: "wasm" } } } }),
        );
        await writeFile(join(clientDir, "_headers"), "\n/*\n  X-Robots-Tag: noindex, nofollow\n");
      },
      async ({ root, buildOutput, clientDir, serverDir }) => {
        const problems = previewBuildProblems({ buildOutput, clientDir, serverDir });
        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain("_astro/sql-wasm.missing.wasm");

        const scriptPath = resolve("scripts/check-preview-build.mjs");
        await expect(run(process.execPath, [scriptPath], { cwd: root })).rejects.toThrow(
          /_astro\/sql-wasm\.missing\.wasm/,
        );
      },
    );
  });

  it("fails when worker.config.json declares no wasm module or _headers lacks noindex", async () => {
    await withFakePreviewOutput(
      async ({ buildOutput, clientDir }) => {
        await writeFile(join(buildOutput, "worker.config.json"), JSON.stringify({ manifest: { modules: {} } }));
        await writeFile(join(clientDir, "_headers"), "/_astro/*\n  Cache-Control: public, max-age=31536000\n");
      },
      async ({ buildOutput, clientDir, serverDir }) => {
        const problems = previewBuildProblems({ buildOutput, clientDir, serverDir });
        expect(problems).toHaveLength(2);
        expect(problems[0]).toContain("wasm");
        expect(problems[1]).toContain("X-Robots-Tag: noindex, nofollow");
      },
    );
  });
});
