import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BUILD_OUTPUT, CLIENT_DIR, SERVER_DIR } from "../src/integrations/build-output.mjs";

/**
 * Validates that a preview build emitted its declared Worker WASM module(s)
 * under SERVER_DIR and kept unlisted noindex/nofollow headers in CLIENT_DIR/_headers.
 */
export function previewBuildProblems({
  buildOutput = BUILD_OUTPUT,
  clientDir = CLIENT_DIR,
  serverDir = SERVER_DIR,
} = {}) {
  /** @type {string[]} */
  const problems = [];

  const configPath = join(buildOutput, "worker.config.json");
  if (!existsSync(configPath)) {
    problems.push(`Missing Worker config at ${configPath}`);
  } else {
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    const modules = config.manifest?.modules ?? {};
    const entries = Object.entries(modules);
    const hasWasm = entries.some(([, meta]) => meta?.type === "wasm");
    if (!hasWasm) {
      problems.push(`${configPath} manifest.modules does not declare any wasm module`);
    }
    for (const [file] of entries) {
      const target = join(serverDir, file);
      if (!existsSync(target)) {
        problems.push(`Worker manifest module "${file}" is missing from ${serverDir} (${target})`);
      }
    }
  }

  const headersPath = join(clientDir, "_headers");
  if (!existsSync(headersPath)) {
    problems.push(`Missing headers file at ${headersPath}`);
  } else {
    const headers = readFileSync(headersPath, "utf8");
    if (
      !/^\/\*[^\S\n]*\n(?:[^\S\n]+.*\n)*?[^\S\n]+X-Robots-Tag:\s*noindex,\s*nofollow[^\S\n]*$/im.test(`${headers}\n`)
    ) {
      problems.push(`${headersPath} is missing "X-Robots-Tag: noindex, nofollow" under /*`);
    }
  }

  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = previewBuildProblems();
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log("The preview build includes its declared Worker WASM module(s) and unlisted preview headers.");
}
