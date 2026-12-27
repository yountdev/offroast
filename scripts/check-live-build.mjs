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
for (const entry of clientChunks.filter((file) => /^(?:SearchBox|_topic_\.astro_)/.test(file))) {
  for (const dep of closure(entry)) {
    if (/^(?:search|render|marked)\./i.test(dep))
      problems.push(`${CLIENT_DIR}/_astro/${entry} statically imports ${dep}`);
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("The live build has no preview code and keeps help Markdown rendering on the server.");
