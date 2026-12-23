import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, test } from "vitest";

// Wrangler bundles this worker by itself, so it gets none of the constants astro.config.mjs defines.
const run = promisify(execFile);
let dir: string;
let code: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "backup-worker-"));
  await run("npx", ["wrangler", "deploy", "--dry-run", "--config", "workers/backup/wrangler.jsonc", "--outdir", dir], {
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  code = await readFile(join(dir, "index.js"), "utf8");
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

test("the bundled backup worker doesn't read import.meta, which only Astro fills in", () => {
  expect(code).not.toMatch(/\bimport\.meta\b/);
});

test("the bundled backup worker uses no build constants", async () => {
  const constants = [...(await readFile("src/env.d.ts", "utf8")).matchAll(/declare const (__\w+__)/g)].map(([, name]) => name);
  expect(constants).toContain("__DEMO_PREVIEW__");
  expect(constants.filter((name) => code.includes(name))).toEqual([]);
});

test("the bundled backup worker starts", async () => {
  const { compatibility_date: date } = JSON.parse((await readFile("workers/backup/wrangler.jsonc", "utf8")).replace(/^\s*\/\/.*$/gm, ""));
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
  const workerd = createRequire(createRequire(import.meta.url).resolve("wrangler"))("workerd").default as string;
  await run(workerd, ["test", join(dir, "config.capnp")]);
}, 60_000);
