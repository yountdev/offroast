import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { DATABASE_ID } from "../cloudflare.config";

const run = promisify(execFile);
const workflow = await readFile(".github/workflows/deploy.yml", "utf8");
const mainConfig = await readFile("cloudflare.config.ts", "utf8");
const backupConfig = await readFile("workers/backup/cloudflare.config.ts", "utf8");

function extractConfigureScript(): string {
  const match = workflow.match(/- name: Configure production domain and email[\s\S]*?node -e '\n([\s\S]*?)\n {10}'/);
  if (!match) throw new Error("Could not find inline node script in Configure production domain and email step");
  return match[1];
}

function extractD1CheckScript(): string {
  const match = workflow.match(/- name: Check the D1 database[\s\S]*?node -e '\n([\s\S]*?)\n {10}'/);
  if (!match) throw new Error("Could not find inline node script in Check the D1 database step");
  return match[1];
}

async function writeConfigFixture(dir: string, overrides: { main?: string; backup?: string } = {}) {
  await writeFile(join(dir, "cloudflare.config.ts"), overrides.main ?? mainConfig);
  await mkdir(join(dir, "workers/backup"), { recursive: true });
  await writeFile(join(dir, "workers/backup/cloudflare.config.ts"), overrides.backup ?? backupConfig);
}

async function writeFixture(
  dir: string,
  overrides: {
    dbId?: string;
    backupDbId?: string;
    backupDatabaseIdVar?: string | null;
    backupIsPreview?: boolean;
    omitBackupBundle?: boolean;
  } = {},
) {
  const dbId = overrides.dbId ?? DATABASE_ID;
  await writeFile(join(dir, "database.json"), JSON.stringify({ uuid: dbId, name: "offroast" }));

  const mainRoot = join(dir, ".cloudflare/output/v1");
  await mkdir(join(mainRoot, "workers/default/bundle"), { recursive: true });
  await writeFile(
    join(mainRoot, "config.json"),
    JSON.stringify({ buildContext: { isPreview: false, mode: "production" } }),
  );
  await writeFile(
    join(mainRoot, "workers/default/worker.config.json"),
    JSON.stringify({
      name: "offroast",
      env: { DB: { type: "d1", name: "offroast", id: dbId } },
      manifest: { type: "partial", mainModule: "entry.mjs", modules: {} },
    }),
  );
  await writeFile(join(mainRoot, "workers/default/bundle/entry.mjs"), "export default {};\n");

  const backupRoot = join(dir, "workers/backup/.cloudflare/output/v1");
  await mkdir(join(backupRoot, "workers/default/bundle"), { recursive: true });
  await writeFile(
    join(backupRoot, "config.json"),
    JSON.stringify({ buildContext: { isPreview: overrides.backupIsPreview ?? false, mode: "production" } }),
  );
  await writeFile(
    join(backupRoot, "workers/default/worker.config.json"),
    JSON.stringify({
      name: "offroast-backup",
      env: {
        DATABASE_ID:
          overrides.backupDatabaseIdVar === null
            ? undefined
            : { type: "text", value: overrides.backupDatabaseIdVar ?? dbId },
        DB: { type: "d1", name: "offroast", id: overrides.backupDbId ?? dbId },
      },
      manifest: { type: "partial", mainModule: "index.js", modules: {} },
    }),
  );
  if (!overrides.omitBackupBundle) {
    await writeFile(join(backupRoot, "workers/default/bundle/index.js"), "export default {};\n");
  }
}

describe("deploy workflow", () => {
  it("runs on push to main and by hand, ignores non-web paths, and owns main checks", async () => {
    const triggers = workflow.match(/^on:\n([\s\S]*?)^\S/m)?.[1] ?? "";
    expect(triggers.match(/^ {2}\w+(?=:)/gm)).toEqual(["  push", "  workflow_dispatch"]);
    expect(triggers).toContain("    branches: [main]\n");
    expect(triggers).not.toContain("**/*.md");
    const deploy = workflow.slice(workflow.indexOf("\n  deploy:\n"));
    for (const line of ["needs: ci", "if: github.ref == 'refs/heads/main'", "environment: production"])
      expect(deploy.split("\n")).toContain(`    ${line}`);
    const ci = await readFile(".github/workflows/ci.yml", "utf8");
    expect(ci).not.toContain("  push:\n    branches: [main]\n");
  });

  it("pre-builds and verifies both workers before D1 checks, migrations, and deploys", () => {
    const orderedMarkers = [
      "name: Configure production domain and email",
      "run: npm run build",
      "node scripts/check-live-build.mjs",
      "run: npm run build --prefix workers/backup",
      "name: Check the D1 database",
      "name: Upload bundle checksums",
      "path: deploy-checksums.txt",
      "name: Check that one version of each Worker is live",
      "name: Upload both Workers",
      "npx cf workers versions create --prebuilt",
      "cd workers/backup && npx cf workers versions create --prebuilt",
      "name: Record a D1 restore point",
      "name: Fill in the owner's address",
      'npx cf d1 migrations apply "$D1_DATABASE_ID" --dir migrations',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions syntax
      "run: npx cf deploy --prebuilt ${{ inputs.force && '--force' || '' }}",
      "working-directory: workers/backup",
      "run: node scripts/check-live-site.mjs",
    ];

    let previousIndex = -1;
    for (const marker of orderedMarkers) {
      const index = workflow.indexOf(marker, previousIndex + 1);
      expect(index, `expected "${marker}" after index ${previousIndex}`).toBeGreaterThan(previousIndex);
      previousIndex = index;
    }

    const prebuiltDeploys =
      workflow.match(/npx cf deploy --prebuilt \$\{\{ inputs\.force && '--force' \|\| '' \}\}/g) ?? [];
    expect(prebuiltDeploys).toHaveLength(2);
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).not.toContain("continue-on-error: true");
    expect(workflow).toContain("permissions:\n  contents: read\n");
    expect(workflow).toMatch(
      /- name: Upload bundle checksums\n {8}uses: actions\/upload-artifact@[0-9a-f]{40} # v\d+\.\d+\.\d+\n {8}with:\n[\s\S]*? {10}path: deploy-checksums\.txt\n[\s\S]*? {10}retention-days: [1-9]\d*\n/,
    );
  });

  it("stops on conflicts before migrations unless forced", () => {
    const step = (name: string) => workflow.split(/^ {6}(?=- |# )/m).find((s) => s.startsWith(`- name: ${name}\n`));
    const unlessForced = "\n        if: ${" + "{ !inputs.force }}\n";
    expect(step("Check that one version of each Worker is live")).toContain(unlessForced);
    const upload = step("Upload both Workers");
    expect(upload).toContain(unlessForced);
    expect(upload?.split("        run: |\n")[1]).toBe(
      "          npx cf workers versions create --prebuilt\n          cd workers/backup && npx cf workers versions create --prebuilt\n",
    );
  });

  it("gives Cloudflare tokens only to the steps that call Cloudflare", async () => {
    for (const name of ["deploy", "preview", "preview-cleanup"]) {
      const source = await readFile(`.github/workflows/${name}.yml`, "utf8");
      const [setup, ...steps] = source.split(/^ {6}- /m);
      expect(setup).not.toContain("secrets.");
      const withToken = steps.filter((step) => step.includes("CLOUDFLARE_API_TOKEN: "));
      expect(withToken).toEqual(steps.filter((step) => /npx cf (?!build)/.test(step)));
      expect(withToken).not.toEqual([]);
    }
  });

  it("includes both lockfiles in npm cache-dependency-path for every job installing workers/backup", async () => {
    interface WorkflowStep {
      if?: string;
      uses?: string;
      run?: string;
      with?: {
        cache?: string;
        "cache-dependency-path"?: string;
      };
    }
    interface WorkflowJob {
      steps?: WorkflowStep[];
    }

    const expectedLockfiles = ["package-lock.json", "workers/backup/package-lock.json"];
    const parseLockfiles = (step: WorkflowStep | undefined) =>
      (step?.with?.["cache-dependency-path"] ?? "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);

    const matchedJobs: string[] = [];

    for (const file of [".github/workflows/ci.yml", ".github/workflows/deploy.yml"]) {
      const { jobs } = parse(await readFile(file, "utf8")) as { jobs: Record<string, WorkflowJob> };
      for (const [jobName, job] of Object.entries(jobs)) {
        const steps = job.steps ?? [];
        const backupInstall = steps.find((step) => step.run?.includes("npm ci --prefix workers/backup"));
        if (!backupInstall) continue;

        matchedJobs.push(`${file}:${jobName}`);
        const setupSteps = steps.filter((step) => step.uses?.startsWith("actions/setup-node@"));
        const matchingSetup = setupSteps.find((step) => step.if === backupInstall.if);
        expect(matchingSetup, `${file}:${jobName} should configure setup-node for workers/backup`).toBeDefined();
        expect(matchingSetup?.with?.cache).toBe("npm");
        expect(parseLockfiles(matchingSetup)).toEqual(expectedLockfiles);

        if (jobName === "test") {
          expect(backupInstall.if).toBe("matrix.project == 'server'");
          const nonServerSetup = setupSteps.find((step) => step.if === "matrix.project != 'server'");
          expect(nonServerSetup, "non-server test matrix entries should have their own setup-node step").toBeDefined();
          expect(nonServerSetup?.with?.cache).toBe("npm");
          expect(nonServerSetup?.with?.["cache-dependency-path"]).toBeUndefined();
          expect(setupSteps).toHaveLength(2);
        }
      }
    }

    expect(matchedJobs).toEqual([
      ".github/workflows/ci.yml:verify",
      ".github/workflows/ci.yml:test",
      ".github/workflows/deploy.yml:deploy",
    ]);
  });

  it("substitutes production domain and email placeholders in both worker configs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "deploy-config-"));
    try {
      await writeConfigFixture(dir);

      await run(process.execPath, ["-e", extractConfigureScript()], {
        cwd: dir,
        env: {
          ...process.env,
          APP_DOMAIN: "roast.example.org",
          OWNER_EMAIL: "owner@roast.example.org",
          MAIL_FROM: "hello@roast.example.org",
        },
      });

      const updatedMain = await readFile(join(dir, "cloudflare.config.ts"), "utf8");
      expect(updatedMain).toContain('ORIGIN: text("https://roast.example.org")');
      expect(updatedMain).toContain('RP_ID: text("roast.example.org")');
      expect(updatedMain).toContain('MAIL_FROM: text("hello@roast.example.org")');
      expect(updatedMain).toContain('allowedSenderAddresses: ["hello@roast.example.org"]');
      expect(updatedMain).toContain('"roast.example.org"');
      expect(updatedMain).toContain('hostname: "beta.roast.example.org"');
      expect(updatedMain).not.toMatch(/example\.com/i);

      const updatedBackup = await readFile(join(dir, "workers/backup/cloudflare.config.ts"), "utf8");
      expect(updatedBackup).toContain('OWNER_EMAIL: text("owner@roast.example.org")');
      expect(updatedBackup).toContain('MAIL_FROM: text("hello@roast.example.org")');
      expect(updatedBackup).toContain('ORIGIN: text("https://roast.example.org")');
      expect(updatedBackup).toContain('destinationAddress: "owner@roast.example.org"');
      expect(updatedBackup).not.toMatch(/example\.com/i);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("preserves $ replacement patterns literally in email secrets", async () => {
    const dir = await mkdtemp(join(tmpdir(), "deploy-config-dollar-"));
    try {
      await writeConfigFixture(dir);

      await run(process.execPath, ["-e", extractConfigureScript()], {
        cwd: dir,
        env: {
          ...process.env,
          APP_DOMAIN: "roast.example.org",
          OWNER_EMAIL: "owner+$&$$@roast.example.org",
          MAIL_FROM: "mail+$&$$@roast.example.org",
        },
      });

      const updatedMain = await readFile(join(dir, "cloudflare.config.ts"), "utf8");
      expect(updatedMain).toContain('MAIL_FROM: text("mail+$&$$@roast.example.org")');
      expect(updatedMain).toContain('allowedSenderAddresses: ["mail+$&$$@roast.example.org"]');

      const updatedBackup = await readFile(join(dir, "workers/backup/cloudflare.config.ts"), "utf8");
      expect(updatedBackup).toContain('OWNER_EMAIL: text("owner+$&$$@roast.example.org")');
      expect(updatedBackup).toContain('destinationAddress: "owner+$&$$@roast.example.org"');
      expect(updatedBackup).toContain('MAIL_FROM: text("mail+$&$$@roast.example.org")');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each(["APP_DOMAIN", "OWNER_EMAIL", "MAIL_FROM"] as const)(
    "fails configuration when %s secret is missing",
    async (missingSecret) => {
      const dir = await mkdtemp(join(tmpdir(), "deploy-config-missing-secret-"));
      try {
        await writeConfigFixture(dir);
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          APP_DOMAIN: "roast.example.org",
          OWNER_EMAIL: "owner@roast.example.org",
          MAIL_FROM: "hello@roast.example.org",
          [missingSecret]: "",
        };

        await expect(run(process.execPath, ["-e", extractConfigureScript()], { cwd: dir, env })).rejects.toThrow(
          `Missing secret: ${missingSecret}`,
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it.each([
    [
      "main config missing coffee.example.com",
      { main: mainConfig.replaceAll("coffee.example.com", "roast.example.org") },
      "cloudflare.config.ts",
      "cloudflare.config.ts is missing placeholder: coffee.example.com",
    ],
    [
      "main config missing coffee@example.com",
      { main: mainConfig.replaceAll("coffee@example.com", "hello@roast.example.org") },
      "cloudflare.config.ts",
      "cloudflare.config.ts is missing placeholder: coffee@example.com",
    ],
    [
      "backup config missing coffee.example.com",
      { backup: backupConfig.replaceAll("coffee.example.com", "roast.example.org") },
      "workers/backup/cloudflare.config.ts",
      "workers/backup/cloudflare.config.ts is missing placeholder: coffee.example.com",
    ],
    [
      "backup config missing owner@example.com",
      { backup: backupConfig.replaceAll("owner@example.com", "owner@roast.example.org") },
      "workers/backup/cloudflare.config.ts",
      "workers/backup/cloudflare.config.ts is missing placeholder: owner@example.com",
    ],
    [
      "backup config missing coffee@example.com",
      { backup: backupConfig.replaceAll("coffee@example.com", "hello@roast.example.org") },
      "workers/backup/cloudflare.config.ts",
      "workers/backup/cloudflare.config.ts is missing placeholder: coffee@example.com",
    ],
  ])("fails configuration on %s", async (_label, overrides, targetFile, expectedError) => {
    const dir = await mkdtemp(join(tmpdir(), "deploy-config-missing-placeholder-"));
    try {
      await writeConfigFixture(dir, overrides);
      const before = await readFile(join(dir, targetFile), "utf8");

      await expect(
        run(process.execPath, ["-e", extractConfigureScript()], {
          cwd: dir,
          env: {
            ...process.env,
            APP_DOMAIN: "roast.example.org",
            OWNER_EMAIL: "owner@roast.example.org",
            MAIL_FROM: "hello@roast.example.org",
          },
        }),
      ).rejects.toThrow(expectedError);

      expect(await readFile(join(dir, targetFile), "utf8")).toBe(before);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each([
    [
      "extra example.com in main config",
      { main: `${mainConfig}\n// fallback: extra.example.com\n` },
      {},
      "cloudflare.config.ts still contains example.com",
    ],
    [
      "extra uppercase EXAMPLE.COM in backup config",
      { backup: `${backupConfig}\n// fallback: EXTRA.EXAMPLE.COM\n` },
      {},
      "workers/backup/cloudflare.config.ts still contains example.com",
    ],
    [
      "example.com value in APP_DOMAIN secret",
      {},
      { APP_DOMAIN: "prod.example.com" },
      "cloudflare.config.ts still contains example.com",
    ],
  ])("fails configuration on %s", async (_label, overrides, envOverrides, expectedError) => {
    const dir = await mkdtemp(join(tmpdir(), "deploy-config-residue-"));
    try {
      await writeConfigFixture(dir, overrides);

      await expect(
        run(process.execPath, ["-e", extractConfigureScript()], {
          cwd: dir,
          env: {
            ...process.env,
            APP_DOMAIN: "roast.example.org",
            OWNER_EMAIL: "owner@roast.example.org",
            MAIL_FROM: "hello@roast.example.org",
            ...envOverrides,
          },
        }),
      ).rejects.toThrow(expectedError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("verifies both prebuilt workers and writes both results to GITHUB_STEP_SUMMARY", async () => {
    const dir = await mkdtemp(join(tmpdir(), "deploy-verify-"));
    try {
      await writeFixture(dir);
      const summaryPath = join(dir, "summary.md");
      await writeFile(summaryPath, "");

      await run(process.execPath, ["-e", extractD1CheckScript()], {
        cwd: dir,
        env: { ...process.env, D1_DATABASE_ID: DATABASE_ID, GITHUB_STEP_SUMMARY: summaryPath },
      });

      const mainBundlePath = ".cloudflare/output/v1/workers/default/bundle/entry.mjs";
      const backupBundlePath = "workers/backup/.cloudflare/output/v1/workers/default/bundle/index.js";
      const mainSha256 = createHash("sha256")
        .update(await readFile(join(dir, mainBundlePath)))
        .digest("hex");
      const backupSha256 = createHash("sha256")
        .update(await readFile(join(dir, backupBundlePath)))
        .digest("hex");
      expect(mainSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(backupSha256).toMatch(/^[0-9a-f]{64}$/);

      const summary = await readFile(summaryPath, "utf8");
      expect(summary).toContain(
        `Verified prebuilt Worker: offroast -> D1 offroast (\`${DATABASE_ID}\`) — \`${mainBundlePath}\` SHA-256 \`${mainSha256}\``,
      );
      expect(summary).toContain(
        `Verified prebuilt Worker: offroast-backup -> D1 offroast (\`${DATABASE_ID}\`) — \`${backupBundlePath}\` SHA-256 \`${backupSha256}\``,
      );
      expect(summary).toContain(`Verified D1 database: offroast (\`${DATABASE_ID}\`)`);

      const checksums = await readFile(join(dir, "deploy-checksums.txt"), "utf8");
      expect(checksums).toBe(`${mainSha256}  ${mainBundlePath}\n${backupSha256}  ${backupBundlePath}\n`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each([
    [
      "mismatched backup DB binding",
      { backupDbId: "00000000-0000-0000-0000-000000000000" },
      "offroast-backup binds DB to",
    ],
    [
      "mismatched backup DATABASE_ID",
      { backupDatabaseIdVar: "00000000-0000-0000-0000-000000000000" },
      "offroast-backup sets DATABASE_ID to",
    ],
    ["missing backup DATABASE_ID", { backupDatabaseIdVar: null }, "offroast-backup sets DATABASE_ID to undefined"],
    ["missing backup prebuilt bundle", { omitBackupBundle: true }, "offroast-backup missing prebuilt bundle"],
    ["preview backup build", { backupIsPreview: true }, "offroast-backup expected a production build"],
  ])("fails verification on %s", async (_label, overrides, expectedError) => {
    const dir = await mkdtemp(join(tmpdir(), "deploy-verify-fail-"));
    try {
      await writeFixture(dir, overrides);
      const summaryPath = join(dir, "summary.md");
      await writeFile(summaryPath, "");

      await expect(
        run(process.execPath, ["-e", extractD1CheckScript()], {
          cwd: dir,
          env: { ...process.env, D1_DATABASE_ID: DATABASE_ID, GITHUB_STEP_SUMMARY: summaryPath },
        }),
      ).rejects.toThrow(expectedError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
