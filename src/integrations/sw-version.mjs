import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLIENT_DIR } from "./build-output.mjs";

export const BUILD_VERSION_MARKER = 'const BUILD_VERSION = "dev";';

/**
 * Computes a deterministic service worker build version token from build metadata and offline.html contents.
 * @param {{ commit: string; build: string }} info
 * @param {string} offlineHtml
 */
export function computeSwVersion(info, offlineHtml) {
  const offlineHash = createHash("sha256").update(offlineHtml).digest("hex").slice(0, 8);
  return `${info.commit}-${info.build}-${offlineHash}`;
}

/**
 * Replaces the BUILD_VERSION marker in sw.js source with the given version token.
 * @param {string} swSource
 * @param {string} version
 */
export function stampSwSource(swSource, version) {
  if (!swSource.includes(BUILD_VERSION_MARKER)) {
    throw new Error(`Missing service worker build version marker (${BUILD_VERSION_MARKER}) in sw.js`);
  }
  return swSource.replace(BUILD_VERSION_MARKER, `const BUILD_VERSION = ${JSON.stringify(version)};`);
}

/**
 * Stamps the built sw.js in clientDir with a version derived from info and offline.html.
 * @param {string} clientDir
 * @param {{ commit: string; build: string }} info
 */
export async function stampSwFile(clientDir, info) {
  const swPath = join(clientDir, "sw.js");
  const offlinePath = join(clientDir, "offline.html");
  const [swSource, offlineHtml] = await Promise.all([readFile(swPath, "utf8"), readFile(offlinePath, "utf8")]);
  const version = computeSwVersion(info, offlineHtml);
  const stamped = stampSwSource(swSource, version);
  await writeFile(swPath, stamped, "utf8");
  return version;
}

/**
 * Astro integration that stamps a deterministic BUILD_VERSION into the built sw.js.
 * @param {{ commit: string; build: string }} info
 */
export function swVersion(info) {
  let clientDir = CLIENT_DIR;
  return {
    name: "offroast:sw-version",
    hooks: {
      /** @param {{ config: { root: URL } }} options */
      "astro:config:done": ({ config }) => {
        clientDir = fileURLToPath(new URL(`${CLIENT_DIR}/`, config.root));
      },
      /** @param {{ logger: { info: (message: string) => void } }} options */
      "astro:build:done": async ({ logger }) => {
        const version = await stampSwFile(clientDir, info);
        logger.info(`Stamped sw.js with BUILD_VERSION="${version}".`);
      },
    },
  };
}
