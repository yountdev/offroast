import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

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
