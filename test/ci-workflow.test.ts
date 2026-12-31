import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
  with?: Record<string, string>;
  run?: string;
}

const ci = parse(await readFile(".github/workflows/ci.yml", "utf8"));
const verifySteps: WorkflowStep[] = ci.jobs.verify.steps;
const e2eSteps: WorkflowStep[] = ci.jobs.e2e.steps;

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
