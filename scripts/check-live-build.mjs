import { readdirSync, readFileSync } from "node:fs";
import { CLIENT_DIR, SERVER_DIR } from "../src/integrations/build-output.mjs";

/** Fails if a normal build could hide the live site from search, has preview code, or bundles marked/render.ts on the client. */
const PREVIEW_CODE = [
  "This is a preview, so nothing",
  "preview_member",
  "preview.invalid",
  "Sample browser",
  "ABCD2345",
];
const HELP_SERVER_ONLY = ["marked():", "Default windows, in days rested", "<!--embed:"];
const problems = [];

const headers = readFileSync(`${CLIENT_DIR}/_headers`, "utf8");
if (/^\/\*[^\S\n]*\n(?:[^\S\n]+.*\n)*?[^\S\n]+X-Robots-Tag:/im.test(`${headers}\n`))
  problems.push(`${CLIENT_DIR}/_headers hides every page from search`);

for (const file of readdirSync(SERVER_DIR, { recursive: true, encoding: "utf8" })) {
  if (!/\.m?js$/.test(file)) continue;
  const code = readFileSync(`${SERVER_DIR}/${file}`, "utf8");
  for (const text of PREVIEW_CODE) if (code.includes(text)) problems.push(`${SERVER_DIR}/${file} contains "${text}"`);
}

const clientChunks = readdirSync(`${CLIENT_DIR}/_astro`).filter((file) => file.endsWith(".js"));
for (const file of clientChunks) {
  if (/^(?:HelpPage|render)\.[^.]+\.js$/.test(file))
    problems.push(`${CLIENT_DIR}/_astro/${file} should not be emitted in client bundles`);
  const code = readFileSync(`${CLIENT_DIR}/_astro/${file}`, "utf8");
  for (const text of HELP_SERVER_ONLY)
    if (code.includes(text)) problems.push(`${CLIENT_DIR}/_astro/${file} bundles server-only help code "${text}"`);
}

const graph = JSON.parse(readFileSync(`${CLIENT_DIR}/module-graph.json`, "utf8"));
const closure = (entry) => {
  const seen = new Set([entry]);
  for (const file of seen) for (const dep of graph[file] ?? []) seen.add(dep);
  return [...seen];
};
const helpEntries = clientChunks.filter((file) => /^(?:SearchBox|_topic_\.astro_)/.test(file));
if (!helpEntries.some((file) => file.startsWith("SearchBox.astro_")))
  problems.push(`${CLIENT_DIR}/_astro is missing the static SearchBox.astro script chunk`);
for (const entry of helpEntries) {
  for (const dep of closure(entry)) {
    if (/^(?:search|render|marked|_astro_actions)\./i.test(dep) || /svelte/i.test(dep)) {
      problems.push(`${CLIENT_DIR}/_astro/${entry} statically imports ${dep}`);
      continue;
    }
    const code = readFileSync(`${CLIENT_DIR}/_astro/${dep}`, "utf8");
    if (code.includes("svelte.dev/e/"))
      problems.push(`${CLIENT_DIR}/_astro/${entry} statically imports Svelte runtime (${dep})`);
  }
}

const routeStyles = new Map();
for (const file of readdirSync(SERVER_DIR, { recursive: true, encoding: "utf8" })) {
  if (!/\.m?js$/.test(file)) continue;
  const code = readFileSync(`${SERVER_DIR}/${file}`, "utf8");
  for (const route of ["/", "/r/[code]", "/queue"]) {
    if (routeStyles.has(route)) continue;
    const escaped = route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = code.match(new RegExp(`"styles":(\\[[^\\]]*\\]),"routeData":\\{"route":"${escaped}"`));
    if (match) {
      routeStyles.set(
        route,
        JSON.parse(match[1])
          .map((style) => style.src)
          .sort(),
      );
    }
  }
}
const homeStyles = routeStyles.get("/");
const referralStyles = routeStyles.get("/r/[code]");
const queueStyles = routeStyles.get("/queue");
if (!homeStyles || !referralStyles || !queueStyles) {
  problems.push("Could not find stylesheet manifests for /, /r/[code], and /queue");
} else {
  if (JSON.stringify(homeStyles) !== JSON.stringify(referralStyles)) {
    problems.push(
      `Home route / stylesheets (${homeStyles.join(", ")}) do not match /r/[code] (${referralStyles.join(", ")})`,
    );
  }
  if (homeStyles.length === 0) {
    problems.push("Expected landing stylesheets on /, found none");
  }
  for (const css of homeStyles) {
    if (/\/(?:App|queue)\./.test(css)) problems.push(`Landing route / unexpectedly includes queue stylesheet ${css}`);
  }
  if (queueStyles.length === 0) {
    problems.push("Expected queue stylesheets on /queue, found none");
  }
  for (const css of queueStyles) {
    if (/\/(?:Landing|PublicHeader|BagArt|Ground)\./.test(css)) {
      problems.push(`Queue route /queue unexpectedly includes landing stylesheet ${css}`);
    }
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  "The live build has no preview code, keeps help Markdown rendering on the server, and separates / and /queue stylesheets.",
);
