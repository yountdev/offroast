import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test } from "vitest";
import { backupConfig } from "./helpers/config";

// The backup worker builds on its own, so it gets none of the constants astro.config.mjs defines.
const run = promisify(execFile);
let dir: string;
let code: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "backup-worker-"));
  await run("npx", ["cf", "build"], { cwd: "workers/backup", env: { ...process.env, CF_SEND_TELEMETRY: "false" } });
  code = await readFile("workers/backup/.cloudflare/output/v1/workers/default/bundle/index.js", "utf8");
  await writeFile(join(dir, "index.js"), code);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

test("the bundled backup worker doesn't read import.meta, which only Astro fills in", () => {
  expect(code).not.toMatch(/\bimport\.meta\b/);
});

test("the bundled backup worker uses no build constants", async () => {
  const constants = [...(await readFile("src/env.d.ts", "utf8")).matchAll(/declare const (__\w+__)/g)].map(
    ([, name]) => name,
  );
  expect(constants).toContain("__DEMO_PREVIEW__");
  expect(constants.filter((name) => code.includes(name))).toEqual([]);
});

test("the bundled backup worker starts", async () => {
  const date = backupConfig().compatibilityDate;
  // Loads the bundle in Cloudflare's own runtime, which is the step a dry run skips.
  await writeFile(join(dir, "start.js"), 'export default { async test() { await import("index.js"); } };');
  await writeFile(
    join(dir, "config.capnp"),
    `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "backup", worker = (
  modules = [(name = "start.js", esModule = embed "start.js"), (name = "index.js", esModule = embed "index.js")],
  compatibilityDate = "${date}",
))]);`,
  );
  const workerd = createRequire(createRequire(import.meta.url).resolve("miniflare"))("workerd").default as string;
  await run(workerd, ["test", join(dir, "config.capnp")]);
}, 60_000);
